import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

import type { MnemoPrismaDatabase } from "@mnemo/database";
import type { ObjectStorage } from "@mnemo/storage";

import {
  createDeleteResourceHandler,
  deletionJobTypes,
  type DeletionJobLease,
  type DeletionJobType,
} from "./application/delete-resource";
import type { OneOffLauncher } from "./application/one-off";
import { createProcessRemoteIfcAssetHandler } from "./application/process-remote-ifc-asset";
import { createProcessRemotePointCloudAssetHandler } from "./application/process-remote-point-cloud-asset";
import type { ProcessingJobHandlers } from "./application/processing-job";
import {
  BackgroundWorker,
  ProcessingWorker,
} from "./application/processing-worker";
import { LocalOneOffLauncher } from "./infrastructure/local-one-off-launcher";
import { LocalIfcMcpCacheCleaner } from "./infrastructure/local-ifc-mcp-cache-cleaner";
import { PrismaDeletedResourceRepository } from "./infrastructure/prisma-deleted-resource-repository";
import { PrismaDeletionJobQueue } from "./infrastructure/prisma-deletion-job-queue";
import { PrismaIfcProcessingRepository } from "./infrastructure/prisma-ifc-processing-repository";
import { PrismaPointCloudProcessingRepository } from "./infrastructure/prisma-point-cloud-processing-repository";
import { PrismaProcessingJobQueue } from "./infrastructure/prisma-processing-job-queue";
import { ScalingoOneOffLauncher } from "./infrastructure/scalingo-one-off-launcher";

const pointCloudResultTimeoutMs = 4 * 60 * 60_000;
// A one-off killed for memory publishes nothing: a long wait would hold the
// following IFC jobs. A 1.2 GB model is processed in under two minutes.
const ifcResultTimeoutMs = 60 * 60_000;

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required to launch one-off jobs`);
  return value;
}

/** Durable DB queues run inside mnemo-web; COPC and IFC processing run as one-offs. */
export function startWebBackgroundJobs(
  database: MnemoPrismaDatabase,
  storage: ObjectStorage,
  signal: AbortSignal,
) {
  const workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const mode = process.env.POINT_CLOUD_PROCESSING_MODE ?? "local";
  const launcher: OneOffLauncher =
    mode === "scalingo"
      ? new ScalingoOneOffLauncher({
          apiToken: required("SCALINGO_API_TOKEN"),
          app: required("SCALINGO_APP"),
          region: required("SCALINGO_REGION") as "osc-fr1" | "osc-secnum-fr1",
          size: process.env.SCALINGO_ONE_OFF_SIZE ?? "M",
        })
      : new LocalOneOffLauncher();
  if (mode !== "local" && mode !== "scalingo")
    throw new Error("POINT_CLOUD_PROCESSING_MODE must be local or scalingo");
  const options = {
    workerId,
    pollIntervalMs: 3_000,
    leaseTimeoutMs: 15 * 60_000,
    retryBaseDelayMs: 5_000,
  };
  const pointCloud = new ProcessingWorker(
    new PrismaProcessingJobQueue(database),
    {
      process_point_cloud: createProcessRemotePointCloudAssetHandler({
        repository: new PrismaPointCloudProcessingRepository(database),
        storage,
        launcher: {
          launch: (job) =>
            launcher.launch({
              script: "process-point-cloud-once.js",
              jobVariable: "MNEMO_POINT_CLOUD_JOB",
              job,
            }),
        },
        pollIntervalMs: 5_000,
        resultTimeoutMs: pointCloudResultTimeoutMs,
        workerId,
      }),
    } satisfies ProcessingJobHandlers,
    options,
  );
  // Its own worker: a long conversion of one kind does not hold the other.
  const ifcWorkerId = `${workerId}:ifc`;
  const ifc = new ProcessingWorker(
    new PrismaProcessingJobQueue(database),
    {
      process_ifc: createProcessRemoteIfcAssetHandler({
        repository: new PrismaIfcProcessingRepository(database),
        storage,
        launcher: {
          launch: (job) =>
            launcher.launch({
              script: "process-ifc-once.js",
              jobVariable: "MNEMO_IFC_JOB",
              job,
            }),
        },
        pollIntervalMs: 5_000,
        resultTimeoutMs: ifcResultTimeoutMs,
        workerId: ifcWorkerId,
      }),
    } satisfies ProcessingJobHandlers,
    { ...options, workerId: ifcWorkerId },
  );
  const deletionHandler = createDeleteResourceHandler({
    resources: new PrismaDeletedResourceRepository(database),
    storage,
    ...(process.env.IFC_MCP_CACHE_DIR
      ? {
          workingCopies: new LocalIfcMcpCacheCleaner(
            process.env.IFC_MCP_CACHE_DIR,
          ),
        }
      : {}),
  });
  const deletion = new BackgroundWorker<DeletionJobType, DeletionJobLease>(
    new PrismaDeletionJobQueue(database),
    Object.fromEntries(
      deletionJobTypes.map((type) => [type, deletionHandler]),
    ) as Record<DeletionJobType, typeof deletionHandler>,
    { ...options, workerId: `${workerId}:deletion` },
  );
  return Promise.all([
    pointCloud.run(signal),
    ifc.run(signal),
    deletion.run(signal),
  ]);
}
