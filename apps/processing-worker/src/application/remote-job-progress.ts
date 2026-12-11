import {
  processingProgressSchema,
  type ProcessingProgress,
} from "@mnemo/contracts/assets";
import type { ObjectStorage } from "@mnemo/storage";
import { z } from "zod";

export type ReportProcessingProgress = (
  progress: Pick<ProcessingProgress, "phase" | "percent">,
) => void;

/** One attempt of a job that runs as a one-off. */
export type RemoteJobAttempt = { jobId: string; attempt: number };

/** What a one-off writes to object storage for the web worker to relay. */
const snapshotSchema = z.strictObject({
  jobId: z.uuid(),
  attempt: z.number().int().positive(),
  sequence: z.number().int().positive().safe(),
  progress: processingProgressSchema,
});
const maximumSnapshotBytes = 4_096;
const publicationIntervalMs = 3_000;

/** Coalesce frequent progress events into one bounded, serial S3 write stream. */
export class RemoteJobProgress {
  private sequence = 0;
  private latest: ProcessingProgress | null = null;
  private dirty = false;
  private inFlight: Promise<void> | null = null;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly storage: ObjectStorage,
    private readonly attempt: RemoteJobAttempt,
    private readonly objectKey: string,
  ) {
    this.timer = setInterval(() => {
      void this.flush();
    }, publicationIntervalMs);
    this.timer.unref();
  }

  report: ReportProcessingProgress = (progress) => {
    if (
      this.latest?.phase === progress.phase &&
      this.latest.percent === progress.percent
    )
      return;
    this.sequence += 1;
    this.latest = { ...progress, updatedAt: new Date().toISOString() };
    this.dirty = true;
  };

  async flush() {
    if (this.inFlight) await this.inFlight;
    if (!this.dirty || !this.latest) return;
    this.dirty = false;
    const { jobId, attempt } = this.attempt;
    const snapshot: z.infer<typeof snapshotSchema> = {
      jobId,
      attempt,
      sequence: this.sequence,
      progress: this.latest,
    };
    this.inFlight = this.storage
      .writeObject({
        objectKey: this.objectKey,
        contentType: "application/json",
        body: new TextEncoder().encode(JSON.stringify(snapshot)),
      })
      .catch(() => {
        // Progress delivery is best effort and must not invalidate the job.
        this.dirty = true;
        console.warn("Processing progress publication failed", { jobId });
      })
      .finally(() => {
        this.inFlight = null;
      });
    await this.inFlight;
  }

  async close() {
    clearInterval(this.timer);
    await this.flush();
  }
}

/** Hands the snapshots of one attempt to whoever records them, each once. */
export class RemoteJobProgressRelay {
  private lastSequence = 0;

  constructor(
    private readonly storage: ObjectStorage,
    private readonly attempt: RemoteJobAttempt,
    private readonly objectKey: string,
    private readonly save: (progress: ProcessingProgress) => Promise<unknown>,
  ) {}

  /** Record the snapshot when it is new; an unreadable one is skipped. */
  async relay() {
    try {
      const stored = await this.storage.statObject(this.objectKey);
      if (!stored || stored.contentLength > maximumSnapshotBytes) return;
      const snapshot = snapshotSchema.safeParse(
        JSON.parse(
          new TextDecoder().decode(
            await this.storage.readObject(this.objectKey),
          ),
        ),
      );
      if (
        !snapshot.success ||
        snapshot.data.jobId !== this.attempt.jobId ||
        snapshot.data.attempt !== this.attempt.attempt ||
        snapshot.data.sequence <= this.lastSequence
      )
        return;
      await this.save(snapshot.data.progress);
      this.lastSequence = snapshot.data.sequence;
    } catch {
      console.warn("Processing progress could not be read", {
        jobId: this.attempt.jobId,
      });
    }
  }

  /** Remove the snapshot once the attempt has ended. */
  async clear() {
    await this.storage.deleteObject(this.objectKey).catch(() => undefined);
  }
}
