import type { MnemoPrismaDatabase } from "@mnemo/database";

import type { IfcArtifactRepository } from "../application/ifc-artifact-service";

export class PrismaIfcArtifactRepository implements IfcArtifactRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  async find(assetId: string) {
    const row = await this.database.ifc_processing_results.findUnique({
      where: { asset_id: assetId },
      select: {
        format: true,
        object_key: true,
        size_bytes: true,
        batch_count: true,
      },
    });
    return row
      ? {
          format: row.format,
          objectKey: row.object_key,
          sizeBytes: Number(row.size_bytes),
          batchCount: row.batch_count,
        }
      : null;
  }
}
