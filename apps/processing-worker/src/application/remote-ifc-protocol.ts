import { ifcStreamFormat } from "@mnemo/contracts/ifc-stream";
import { z } from "zod";

const uuid = z.uuid();

export const remoteIfcJobSchema = z.strictObject({
  jobId: uuid,
  attempt: z.number().int().positive(),
  assetId: uuid,
  projectId: uuid,
  originalObjectKey: z.string().min(1),
  sizeBytes: z.number().int().positive().safe(),
});
export type RemoteIfcJob = z.infer<typeof remoteIfcJobSchema>;

const ifcProcessingResultSchema = z.strictObject({
  format: z.literal(ifcStreamFormat),
  processor: z.string().min(1),
  processorVersion: z.string().min(1),
  objectKey: z.string().min(1),
  sizeBytes: z.number().int().positive().safe(),
  batchCount: z.number().int().nonnegative().safe(),
  meshCount: z.number().int().nonnegative().safe(),
});
export type IfcProcessingResult = z.infer<typeof ifcProcessingResultSchema>;

export const remoteIfcOutcomeSchema = z.discriminatedUnion("status", [
  z.strictObject({
    jobId: uuid,
    attempt: z.number().int().positive(),
    status: z.literal("succeeded"),
    result: ifcProcessingResultSchema,
  }),
  z.strictObject({
    jobId: uuid,
    attempt: z.number().int().positive(),
    status: z.literal("failed"),
    error: z.string().min(1).max(2_000),
  }),
]);
export type RemoteIfcOutcome = z.infer<typeof remoteIfcOutcomeSchema>;

/** One prefix per attempt: a late one-off cannot overwrite the current lease's result. */
function remoteIfcPrefix(job: RemoteIfcJob) {
  return `projects/${job.projectId}/assets/${job.assetId}/derived/${ifcStreamFormat}/attempts/${job.jobId}-${job.attempt}`;
}

export function remoteIfcArtifactKey(job: RemoteIfcJob) {
  return `${remoteIfcPrefix(job)}/model.ifcstream`;
}

export function remoteIfcOutcomeKey(job: RemoteIfcJob) {
  return `${remoteIfcPrefix(job)}/result.json`;
}

export function remoteIfcProgressKey(job: RemoteIfcJob) {
  return `${remoteIfcPrefix(job)}/progress.json`;
}
