import { randomBytes } from "node:crypto";

import type { MnemoPrismaDatabase } from "@mnemo/database";

import type { IfcCacheKeyRepository } from "../application/ifc-cache-key-service";

/** 256-bit secrets from the operating system's cryptographic generator. */
const secretBytes = 32;

export class PrismaIfcCacheKeyRepository implements IfcCacheKeyRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  async findOrCreate(projectId: string, userId: string) {
    // Concurrent first openings keep the same secret.
    await this.database.ifc_cache_keys.createMany({
      data: {
        project_id: projectId,
        user_id: userId,
        secret: randomBytes(secretBytes),
      },
      skipDuplicates: true,
    });
    const row = await this.database.ifc_cache_keys.findUniqueOrThrow({
      where: { project_id_user_id: { project_id: projectId, user_id: userId } },
      select: { secret: true },
    });
    return new Uint8Array(row.secret);
  }

  async deleteForUser(userId: string) {
    await this.database.ifc_cache_keys.deleteMany({
      where: { user_id: userId },
    });
  }
}
