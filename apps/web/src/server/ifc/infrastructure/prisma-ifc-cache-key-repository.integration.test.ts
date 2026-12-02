import { randomUUID } from "node:crypto";
import { createPrismaDatabase } from "@mnemo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaProjectRepository } from "@/server/projects/infrastructure/prisma-project-repository";
import {
  IfcCacheKeyAccessDeniedError,
  IfcCacheKeyService,
} from "../application/ifc-cache-key-service";
import { PrismaIfcCacheKeyRepository } from "./prisma-ifc-cache-key-repository";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
const database = createPrismaDatabase({
  connectionString: process.env.DATABASE_URL,
  maxConnections: 3,
});
const { db } = database;
const owner = randomUUID();
const reader = randomUUID();
const outsider = randomUUID();
const projectId = randomUUID();
const otherProjectId = randomUUID();
const service = new IfcCacheKeyService(
  new PrismaProjectRepository(db),
  new PrismaIfcCacheKeyRepository(db),
);

describe("IFC cache keys", () => {
  beforeAll(async () => {
    for (const id of [owner, reader, outsider])
      await db.users.create({
        data: {
          id,
          email: `${id}@test.mnemo.local`,
          display_name: "Cache key actor",
        },
      });
    for (const id of [projectId, otherProjectId])
      await db.projects.create({
        data: {
          id,
          title: "Cache",
          created_by: owner,
          project_members: {
            create: [
              { user_id: owner, role: "owner" },
              { user_id: reader, role: "viewer" },
            ],
          },
        },
      });
  });
  afterAll(async () => {
    await db.projects.deleteMany({
      where: { id: { in: [projectId, otherProjectId] } },
    });
    await db.users.deleteMany({
      where: { id: { in: [owner, reader, outsider] } },
    });
    await database.close();
  });

  it("gives each member a stable 256-bit secret per project", async () => {
    const [first, again] = await Promise.all([
      service.find(reader, projectId),
      service.find(reader, projectId),
    ]);
    expect(again).toBe(first);
    expect(Buffer.from(first, "base64")).toHaveLength(32);
    expect(await service.find(owner, projectId)).not.toBe(first);
    expect(await service.find(reader, otherProjectId)).not.toBe(first);
  });

  it("refuses the secret to non-members", async () => {
    await expect(service.find(outsider, projectId)).rejects.toBeInstanceOf(
      IfcCacheKeyAccessDeniedError,
    );
  });

  it("forgets the secret when the member loses access", async () => {
    const before = await service.find(reader, otherProjectId);
    await db.project_members.delete({
      where: {
        project_id_user_id: { project_id: otherProjectId, user_id: reader },
      },
    });
    expect(
      await db.ifc_cache_keys.count({
        where: { project_id: otherProjectId, user_id: reader },
      }),
    ).toBe(0);
    await db.project_members.create({
      data: { project_id: otherProjectId, user_id: reader, role: "viewer" },
    });
    expect(await service.find(reader, otherProjectId)).not.toBe(before);
  });

  it("renews every secret of a user after a password reset", async () => {
    const before = await service.find(owner, projectId);
    await service.rotateForUser(owner);
    expect(await service.find(owner, projectId)).not.toBe(before);
  });
});
