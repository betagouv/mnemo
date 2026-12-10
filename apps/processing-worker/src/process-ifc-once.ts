import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { S3ObjectStorage } from "@mnemo/storage";

import { runRemoteIfcJob } from "./application/run-remote-ifc-job";
import { LocalIfcLiteServer } from "./infrastructure/local-ifc-lite-server";
import { SpooledIfcStreamArtifactBuilder } from "./infrastructure/spooled-ifc-stream-artifact-builder";
import { getIfcOneOffConfig } from "./runtime-config";

async function main() {
  const config = getIfcOneOffConfig();
  const storage = new S3ObjectStorage({
    ...config.storage,
    publicEndpoint: config.storage.endpoint,
    multipartPartSizeBytes: 128 * 1024 * 1024,
    multipartQueueSize: 2,
    requestTimeoutMs: 5 * 60_000,
  });
  console.info("IFC one-off started", { jobId: config.job.jobId });
  const workDirectory = await mkdtemp(join(tmpdir(), "mnemo-ifc-"));
  try {
    await runRemoteIfcJob({
      job: config.job,
      storage,
      artifacts: {
        // Started inside the attempt, so that a server that cannot start is
        // reported as its outcome instead of leaving the job waiting.
        async build(job, reportProgress) {
          const server = await LocalIfcLiteServer.start({
            binaryPath: config.serverBinaryPath,
            cacheDirectory: join(workDirectory, "cache"),
            workerThreads: config.workerThreads,
            maxFileSizeMb: config.maxFileSizeMb,
          });
          try {
            return await new SpooledIfcStreamArtifactBuilder(
              storage,
              server,
              workDirectory,
            ).build(job, reportProgress);
          } finally {
            await server.stop();
          }
        },
      },
    });
    console.info("IFC one-off completed", { jobId: config.job.jobId });
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error("IFC one-off failed", { error });
  process.exitCode = 1;
});
