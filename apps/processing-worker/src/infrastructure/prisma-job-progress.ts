import type { ProcessingProgress } from "@mnemo/contracts/assets";
import type { MnemoPrismaDatabase } from "@mnemo/database";

/**
 * Record the progress of a running job, guarded by its lease: a late report of
 * a reclaimed attempt, or of an asset being deleted, changes nothing.
 */
export async function saveJobProgress(
  database: MnemoPrismaDatabase,
  progress: ProcessingProgress,
  lease: { jobId: string; attempt: number; workerId: string },
) {
  const updated = await database.processing_jobs.updateMany({
    where: {
      id: lease.jobId,
      attempts: lease.attempt,
      locked_by: lease.workerId,
      status: "running",
      assets: { status: { not: "deleting" } },
    },
    data: { progress },
  });
  return updated.count === 1;
}
