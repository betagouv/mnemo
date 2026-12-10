import type { ProcessingProgress } from "@mnemo/contracts/assets";
import type { ObjectStorage } from "@mnemo/storage";

import type { ProcessingJobHandler } from "./processing-job";
import { RemoteJobProgressRelay } from "./remote-job-progress";
import {
  remoteIfcArtifactKey,
  remoteIfcJobSchema,
  remoteIfcOutcomeKey,
  remoteIfcOutcomeSchema,
  remoteIfcProgressKey,
  type IfcProcessingResult,
  type RemoteIfcJob,
  type RemoteIfcOutcome,
} from "./remote-ifc-protocol";

export type IfcAssetForProcessing = {
  id: string;
  projectId: string;
  originalObjectKey: string;
  sizeBytes: number;
};

export type IfcJobLease = { jobId: string; attempt: number; workerId: string };

export interface IfcProcessingRepository {
  findIfcAsset(assetId: string): Promise<IfcAssetForProcessing | null>;
  /** Record how far the running lease has got; false when it is no longer current. */
  saveProgress(
    progress: ProcessingProgress,
    lease: IfcJobLease,
  ): Promise<boolean>;
  /**
   * Record the artifact of the running lease. Null when the asset is being
   * deleted or the lease is no longer the current one.
   */
  saveResult(
    assetId: string,
    result: IfcProcessingResult,
    processedAt: Date,
    lease: IfcJobLease,
  ): Promise<{ replacedObjectKey: string | null } | null>;
}

export interface RemoteIfcLauncher {
  launch(job: RemoteIfcJob): Promise<void>;
}

const maximumOutcomeBytes = 16_384;

/** Launch the one-off of an IFC job, then record the artifact it published. */
export function createProcessRemoteIfcAssetHandler(input: {
  repository: IfcProcessingRepository;
  storage: ObjectStorage;
  launcher: RemoteIfcLauncher;
  pollIntervalMs: number;
  resultTimeoutMs: number;
  workerId: string;
  now?: () => Date;
}): ProcessingJobHandler {
  const now = input.now ?? (() => new Date());
  const { storage } = input;
  const discard = (objectKey: string) =>
    storage.deleteObject(objectKey).catch(() => undefined);

  /**
   * Relay the progress the one-off publishes until its outcome is there. A
   * local launch lasts as long as the one-off, a remote one only starts it:
   * the wait runs beside the launch, and ends with it if it fails.
   */
  async function waitForOutcome(
    job: RemoteIfcJob,
    lease: IfcJobLease,
    launched: Promise<void>,
  ) {
    const launch: { failure: { error: unknown } | null } = { failure: null };
    launched.catch((error: unknown) => (launch.failure = { error }));
    const outcomeKey = remoteIfcOutcomeKey(job);
    const progress = new RemoteJobProgressRelay(
      storage,
      job,
      remoteIfcProgressKey(job),
      (latest) => input.repository.saveProgress(latest, lease),
    );
    const deadline = now().getTime() + input.resultTimeoutMs;
    try {
      while (now().getTime() < deadline) {
        if (launch.failure) throw launch.failure.error;
        const outcome = await readOutcome(storage, outcomeKey);
        if (outcome) {
          await discard(outcomeKey);
          return outcome;
        }
        await progress.relay();
        await new Promise((resolve) =>
          setTimeout(resolve, input.pollIntervalMs),
        );
      }
      throw new Error("IFC one-off timed out before publishing a result");
    } finally {
      await progress.clear();
    }
  }

  return async (lease) => {
    const asset = await input.repository.findIfcAsset(lease.assetId);
    if (!asset) throw new Error(`IFC asset ${lease.assetId} does not exist`);
    const job = remoteIfcJobSchema.parse({
      jobId: lease.id,
      attempt: lease.attempt,
      assetId: asset.id,
      projectId: asset.projectId,
      originalObjectKey: asset.originalObjectKey,
      sizeBytes: asset.sizeBytes,
    });

    const jobLease = {
      jobId: lease.id,
      attempt: lease.attempt,
      workerId: input.workerId,
    };
    const outcome = await waitForOutcome(
      job,
      jobLease,
      input.launcher.launch(job),
    );
    if (outcome.jobId !== job.jobId || outcome.attempt !== job.attempt)
      throw new Error("IFC result does not match its job attempt");
    if (outcome.status === "failed") throw new Error(outcome.error);

    const { result } = outcome;
    if (result.objectKey !== remoteIfcArtifactKey(job))
      throw new Error("IFC result references an unexpected object");
    const stored = await storage.statObject(result.objectKey);
    if (stored?.contentLength !== result.sizeBytes)
      throw new Error("IFC artifact is missing or incomplete");

    const saved = await input.repository.saveResult(
      asset.id,
      result,
      now(),
      jobLease,
    );
    if (!saved) {
      await discard(result.objectKey);
      throw new Error("IFC asset was deleted or its job lease was lost");
    }
    if (saved.replacedObjectKey && saved.replacedObjectKey !== result.objectKey)
      await discard(saved.replacedObjectKey);
  };
}

async function readOutcome(
  storage: ObjectStorage,
  outcomeKey: string,
): Promise<RemoteIfcOutcome | null> {
  const stored = await storage.statObject(outcomeKey);
  if (!stored) return null;
  if (stored.contentLength > maximumOutcomeBytes)
    throw new Error("IFC result exceeds the maximum size");
  return remoteIfcOutcomeSchema.parse(
    JSON.parse(
      new TextDecoder().decode(await storage.readObject(outcomeKey)),
    ) as unknown,
  );
}
