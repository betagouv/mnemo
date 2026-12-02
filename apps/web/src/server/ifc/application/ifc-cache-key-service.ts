import { hasProjectPermission } from "@mnemo/domain/project";

import type { ProjectRepository } from "@/server/projects/application/project-repository";

export interface IfcCacheKeyRepository {
  /** The member's secret for the project, created on first use. */
  findOrCreate(projectId: string, userId: string): Promise<Uint8Array>;
  /** Forget every secret of the user, so that the next ones differ. */
  deleteForUser(userId: string): Promise<void>;
}

export class IfcCacheKeyAccessDeniedError extends Error {
  constructor() {
    super("Vous n'avez pas accès aux maquettes de ce dossier.");
  }
}

/**
 * Delivers the secret that encrypts a member's browser copies of a project's
 * IFC models. The browser never stores it: without an authorized session, the
 * copies stay unreadable.
 */
export class IfcCacheKeyService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly keys: IfcCacheKeyRepository,
  ) {}

  async find(actorId: string, projectId: string) {
    const project = await this.projects.findForActor(actorId, projectId);
    if (!project || !hasProjectPermission(project, "project:read"))
      throw new IfcCacheKeyAccessDeniedError();
    const secret = await this.keys.findOrCreate(projectId, actorId);
    return Buffer.from(secret).toString("base64");
  }

  /** After a password reset, copies made before it become unreadable. */
  rotateForUser(userId: string) {
    return this.keys.deleteForUser(userId);
  }
}
