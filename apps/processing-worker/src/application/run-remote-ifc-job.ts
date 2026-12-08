import type { ObjectStorage } from "@mnemo/storage";

import {
  remoteIfcJobSchema,
  remoteIfcOutcomeKey,
  type IfcProcessingResult,
  type RemoteIfcJob,
  type RemoteIfcOutcome,
} from "./remote-ifc-protocol";

export interface IfcStreamArtifactBuilder {
  /** Process the original and store its artifact at the job's key. */
  build(job: RemoteIfcJob): Promise<IfcProcessingResult>;
}

/** Run one attempt and publish its outcome where the web worker reads it. */
export async function runRemoteIfcJob(input: {
  job: RemoteIfcJob;
  storage: ObjectStorage;
  artifacts: IfcStreamArtifactBuilder;
}) {
  const job = remoteIfcJobSchema.parse(input.job);
  const outcomeKey = remoteIfcOutcomeKey(job);
  if (await input.storage.statObject(outcomeKey)) return;

  const attempt = { jobId: job.jobId, attempt: job.attempt };
  try {
    const original = await input.storage.statObject(job.originalObjectKey);
    if (!original || original.contentLength !== job.sizeBytes)
      throw new Error("IFC original is missing or incomplete");
    const result = await input.artifacts.build(job);
    await writeOutcome(input.storage, outcomeKey, {
      ...attempt,
      status: "succeeded",
      result,
    });
  } catch (error) {
    await writeOutcome(input.storage, outcomeKey, {
      ...attempt,
      status: "failed",
      error:
        (error instanceof Error ? error.message : String(error)).slice(
          0,
          2_000,
        ) || "Unknown IFC processing error",
    });
    throw error;
  }
}

async function writeOutcome(
  storage: ObjectStorage,
  key: string,
  outcome: RemoteIfcOutcome,
) {
  await storage.writeObject({
    objectKey: key,
    contentType: "application/json",
    body: new TextEncoder().encode(JSON.stringify(outcome)),
  });
}
