import { randomUUID } from "node:crypto";
import type { SaveDataTableInput } from "@mnemo/contracts/data-tables";
import { createPrismaDatabase } from "@mnemo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaProjectRepository } from "@/server/projects/infrastructure/prisma-project-repository";

import { DataTableConflictError } from "../application/data-table-repository";
import {
  DataTableAccessDeniedError,
  DataTableService,
} from "../application/data-table-service";
import { PrismaDataTableRepository } from "./prisma-data-table-repository";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");
const database = createPrismaDatabase({
  connectionString: process.env.DATABASE_URL,
  maxConnections: 3,
});
const db = database.db;
const owner = randomUUID();
const reader = randomUUID();
const outsider = randomUUID();
const projectId = randomUUID();
const otherProjectId = randomUUID();
const service = new DataTableService(
  new PrismaProjectRepository(db),
  new PrismaDataTableRepository(db),
);
const storeyColumn = {
  id: randomUUID(),
  field: { source: "location" as const, set: "", name: "Storey" },
  label: "Niveau",
};
const input: SaveDataTableInput = {
  projectId,
  name: "Portes par niveau",
  definition: {
    ifcClasses: ["IfcDoor"],
    assetIds: null,
    columns: [storeyColumn],
    filters: [],
    groupBy: [storeyColumn.id],
    showElements: true,
    sort: null,
    totals: [],
  },
};

describe("project data tables", () => {
  beforeAll(async () => {
    for (const id of [owner, reader, outsider])
      await db.users.create({
        data: {
          id,
          email: `${id}@test.mnemo.local`,
          display_name: "Table actor",
        },
      });
    for (const id of [projectId, otherProjectId])
      await db.projects.create({
        data: {
          id,
          title: "Tableaux",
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

  it("shares a saved table with every project member", async () => {
    const table = await service.save(owner, input);
    expect(table).toMatchObject({ ...input, version: 1 });
    expect(await service.list(reader, projectId)).toEqual([table]);
    expect(await service.list(owner, otherProjectId)).toEqual([]);
  });

  it("rejects outsiders and read-only members", async () => {
    await expect(service.list(outsider, projectId)).rejects.toBeInstanceOf(
      DataTableAccessDeniedError,
    );
    await expect(service.save(reader, input)).rejects.toBeInstanceOf(
      DataTableAccessDeniedError,
    );
  });

  it("rejects a grouping on a column that the table does not have", async () => {
    await expect(
      service.save(owner, {
        ...input,
        definition: { ...input.definition, groupBy: [randomUUID()] },
      }),
    ).rejects.toThrow("colonne absente");
  });

  it("protects concurrent edits and deletions with versions", async () => {
    const table = await service.save(owner, { ...input, name: "Version" });
    const target = { id: table.id, version: table.version };
    const renamed = await service.save(owner, {
      ...input,
      target,
      name: "Renommé",
    });
    expect(renamed).toMatchObject({ name: "Renommé", version: 2 });
    await expect(
      service.save(owner, { ...input, target }),
    ).rejects.toBeInstanceOf(DataTableConflictError);
    await expect(
      service.save(owner, {
        ...input,
        projectId: otherProjectId,
        target: { id: table.id, version: 2 },
      }),
    ).rejects.toBeInstanceOf(DataTableConflictError);
    await expect(
      service.delete(owner, { projectId, ...target }),
    ).rejects.toBeInstanceOf(DataTableConflictError);
    await service.delete(owner, { projectId, id: table.id, version: 2 });
    expect(await service.list(owner, projectId)).not.toContainEqual(renamed);
  });
});
