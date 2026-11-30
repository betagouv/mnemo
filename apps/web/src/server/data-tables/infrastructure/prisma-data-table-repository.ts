import {
  dataTableDefinitionSchema,
  type DeleteDataTableInput,
  type SavedDataTable,
  type SaveDataTableInput,
} from "@mnemo/contracts/data-tables";
import type { MnemoPrismaDatabase } from "@mnemo/database";

import {
  DataTableConflictError,
  type DataTableRepository,
} from "../application/data-table-repository";

type Row = Awaited<
  ReturnType<MnemoPrismaDatabase["project_data_tables"]["findMany"]>
>[number];

function toDataTable(row: Row): SavedDataTable {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    definition: dataTableDefinitionSchema.parse(row.definition),
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PrismaDataTableRepository implements DataTableRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  async list(projectId: string) {
    const rows = await this.database.project_data_tables.findMany({
      where: { project_id: projectId },
      orderBy: [{ updated_at: "desc" }, { id: "asc" }],
    });
    return rows.map(toDataTable);
  }

  async save({ projectId, target, name, definition }: SaveDataTableInput) {
    const data = { name, definition };
    if (!target)
      return toDataTable(
        await this.database.project_data_tables.create({
          data: { ...data, project_id: projectId },
        }),
      );
    const [row] = await this.database.project_data_tables.updateManyAndReturn({
      where: {
        id: target.id,
        project_id: projectId,
        version: target.version,
      },
      data: { ...data, version: { increment: 1 } },
    });
    if (!row) throw new DataTableConflictError();
    return toDataTable(row);
  }

  async delete({ id, projectId, version }: DeleteDataTableInput) {
    const { count } = await this.database.project_data_tables.deleteMany({
      where: { id, project_id: projectId, version },
    });
    if (!count) throw new DataTableConflictError();
  }
}
