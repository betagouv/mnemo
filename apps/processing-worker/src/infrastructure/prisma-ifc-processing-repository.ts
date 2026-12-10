import type { ProcessingProgress } from "@mnemo/contracts/assets";
import { Prisma, type MnemoPrismaDatabase } from "@mnemo/database";

import type {
  IfcJobLease,
  IfcProcessingRepository,
} from "../application/process-remote-ifc-asset";
import type { IfcProcessingResult } from "../application/remote-ifc-protocol";
import { saveJobProgress } from "./prisma-job-progress";

export class PrismaIfcProcessingRepository implements IfcProcessingRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  async findIfcAsset(assetId: string) {
    const asset = await this.database.assets.findFirst({
      where: { id: assetId, kind: "ifc", status: { not: "deleting" } },
      select: {
        id: true,
        project_id: true,
        original_object_key: true,
        size_bytes: true,
      },
    });
    return asset
      ? {
          id: asset.id,
          projectId: asset.project_id,
          originalObjectKey: asset.original_object_key,
          sizeBytes: Number(asset.size_bytes),
        }
      : null;
  }

  saveProgress(progress: ProcessingProgress, lease: IfcJobLease) {
    return saveJobProgress(this.database, progress, lease);
  }

  async saveResult(
    assetId: string,
    result: IfcProcessingResult,
    processedAt: Date,
    lease: IfcJobLease,
  ) {
    // One statement keeps the write atomic with asset deletion and with the
    // lease: Prisma's upsert cannot express the INSERT ... SELECT guard.
    const rows = await this.database.$queryRaw<
      Array<{ replacedObjectKey: string | null }>
    >(Prisma.sql`
      WITH previous AS (
        SELECT object_key FROM ifc_processing_results
        WHERE asset_id = ${assetId}::uuid
      ), saved AS (
        INSERT INTO ifc_processing_results (
          asset_id, format, processor, processor_version, object_key,
          size_bytes, batch_count, mesh_count, processed_at, created_at, updated_at
        )
        SELECT
          ${assetId}::uuid, ${result.format}, ${result.processor},
          ${result.processorVersion}, ${result.objectKey}, ${result.sizeBytes},
          ${result.batchCount}, ${result.meshCount}, ${processedAt},
          ${processedAt}, ${processedAt}
        FROM assets
        WHERE assets.id = ${assetId}::uuid AND assets.status <> 'deleting'
          AND EXISTS (
            SELECT 1 FROM processing_jobs AS job
            WHERE job.id = ${lease.jobId}::uuid
              AND job.asset_id = assets.id
              AND job.type = 'process_ifc'
              AND job.status = 'running'
              AND job.attempts = ${lease.attempt}
              AND job.locked_by = ${lease.workerId}
          )
        ON CONFLICT (asset_id) DO UPDATE SET
          format = EXCLUDED.format,
          processor = EXCLUDED.processor,
          processor_version = EXCLUDED.processor_version,
          object_key = EXCLUDED.object_key,
          size_bytes = EXCLUDED.size_bytes,
          batch_count = EXCLUDED.batch_count,
          mesh_count = EXCLUDED.mesh_count,
          processed_at = EXCLUDED.processed_at,
          updated_at = EXCLUDED.updated_at
        RETURNING asset_id
      )
      SELECT (SELECT object_key FROM previous) AS "replacedObjectKey" FROM saved
    `);
    return rows[0] ?? null;
  }
}
