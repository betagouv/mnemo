import { z } from "zod";
import {
  deleteDataTableSchema,
  saveDataTableSchema,
  type DeleteDataTableInput,
  type SaveDataTableInput,
} from "@mnemo/contracts/data-tables";
import {
  hasProjectPermission,
  type ProjectPermission,
} from "@mnemo/domain/project";
import type { ProjectRepository } from "@/server/projects/application/project-repository";
import type { DataTableRepository } from "./data-table-repository";

export class DataTableAccessDeniedError extends Error {
  constructor() {
    super(
      "Vous n'avez pas les droits nécessaires sur les tableaux du dossier.",
    );
  }
}

export class DataTableService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly tables: DataTableRepository,
  ) {}

  async list(actorId: string, projectId: string) {
    z.uuid().parse(projectId);
    await this.authorize(actorId, projectId, "project:read");
    return this.tables.list(projectId);
  }

  async save(actorId: string, input: SaveDataTableInput) {
    const parsed = saveDataTableSchema.parse(input);
    await this.authorize(actorId, parsed.projectId, "project:update");
    return this.tables.save(parsed);
  }

  async delete(actorId: string, input: DeleteDataTableInput) {
    const parsed = deleteDataTableSchema.parse(input);
    await this.authorize(actorId, parsed.projectId, "project:update");
    return this.tables.delete(parsed);
  }

  private async authorize(
    actorId: string,
    projectId: string,
    permission: ProjectPermission,
  ) {
    const project = await this.projects.findForActor(actorId, projectId);
    if (!project || !hasProjectPermission(project, permission))
      throw new DataTableAccessDeniedError();
  }
}
