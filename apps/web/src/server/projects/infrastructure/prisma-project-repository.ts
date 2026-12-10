import type { CreateProjectInput } from "@mnemo/contracts/projects";
import type { MnemoPrismaDatabase } from "@mnemo/database";

import type {
  ProjectForActor,
  ProjectRepository,
} from "../application/project-repository";
import { membershipAccessInclude, toProjectAccess } from "./project-access";

export class PrismaProjectRepository implements ProjectRepository {
  constructor(private readonly database: MnemoPrismaDatabase) {}

  private async assetStatsForProjects(projectIds: string[]) {
    const stats = new Map<string, NonNullable<ProjectForActor["assetStats"]>>();
    if (projectIds.length === 0) return stats;

    const groups = await this.database.assets.groupBy({
      by: ["project_id", "kind", "status"],
      where: { project_id: { in: projectIds }, status: { not: "deleting" } },
      _count: { _all: true },
      _sum: { size_bytes: true },
    });
    for (const group of groups) {
      const current = stats.get(group.project_id) ?? {
        assetCount: 0,
        ifcCount: 0,
        pointCloudCount: 0,
        processingCount: 0,
        failedCount: 0,
        totalSizeBytes: 0n,
      };
      const count = group._count._all;
      current.assetCount += count;
      if (group.kind === "ifc") current.ifcCount += count;
      if (group.kind === "point_cloud") current.pointCloudCount += count;
      if (
        group.status === "upload_pending" ||
        group.status === "uploaded" ||
        group.status === "processing"
      ) {
        current.processingCount += count;
      }
      if (group.status === "failed") current.failedCount += count;
      current.totalSizeBytes += group._sum.size_bytes ?? 0n;
      stats.set(group.project_id, current);
    }
    return stats;
  }

  async listForActor(actorId: string): Promise<ProjectForActor[]> {
    const memberships = await this.database.project_members.findMany({
      where: { user_id: actorId, projects: { archived_at: null } },
      include: { projects: true, ...membershipAccessInclude },
      orderBy: { projects: { updated_at: "desc" } },
    });
    const stats = await this.assetStatsForProjects(
      memberships.map((membership) => membership.project_id),
    );

    return memberships.map((membership) => {
      const project = membership.projects;
      return {
        id: project.id,
        title: project.title,
        address: project.address,
        description: project.description,
        ...toProjectAccess(membership),
        createdAt: project.created_at,
        updatedAt: project.updated_at,
        assetStats: stats.get(project.id),
      };
    });
  }

  async findForActor(
    actorId: string,
    projectId: string,
  ): Promise<ProjectForActor | undefined> {
    const membership = await this.database.project_members.findUnique({
      where: {
        project_id_user_id: { project_id: projectId, user_id: actorId },
      },
      include: { projects: true, ...membershipAccessInclude },
    });

    if (!membership || membership.projects.archived_at) return undefined;
    const stats = await this.assetStatsForProjects([projectId]);
    return {
      id: membership.projects.id,
      title: membership.projects.title,
      address: membership.projects.address,
      description: membership.projects.description,
      ...toProjectAccess(membership),
      createdAt: membership.projects.created_at,
      updatedAt: membership.projects.updated_at,
      assetStats: stats.get(projectId),
    };
  }

  async createForActor(
    actorId: string,
    input: CreateProjectInput,
  ): Promise<ProjectForActor> {
    const project = await this.database.projects.create({
      data: {
        title: input.title,
        address: input.address || null,
        description: input.description || null,
        created_by: actorId,
        project_members: { create: { user_id: actorId, role: "owner" } },
      },
    });

    return {
      id: project.id,
      title: project.title,
      address: project.address,
      description: project.description,
      role: "owner",
      permissions: [],
      createdAt: project.created_at,
      updatedAt: project.updated_at,
    };
  }

  async updateForActor(
    actorId: string,
    projectId: string,
    input: CreateProjectInput,
    updatedAt: Date,
  ): Promise<ProjectForActor | undefined> {
    const result = await this.database.projects.updateMany({
      where: {
        id: projectId,
        archived_at: null,
        project_members: {
          some: {
            user_id: actorId,
            OR: [
              { role: { in: ["owner", "editor"] } },
              { permissions: { some: { permission: "project:update" } } },
              {
                custom_roles: {
                  some: {
                    role: {
                      permissions: { some: { permission: "project:update" } },
                    },
                  },
                },
              },
            ],
          },
        },
      },
      data: {
        title: input.title,
        address: input.address || null,
        description: input.description || null,
        updated_at: updatedAt,
      },
    });
    if (result.count === 0) return undefined;
    return this.findForActor(actorId, projectId);
  }

  async requestDeletion(projectId: string, requestedAt: Date) {
    return this.database.$transaction(async (transaction) => {
      const result = await transaction.projects.updateMany({
        where: { id: projectId },
        data: { archived_at: requestedAt, updated_at: requestedAt },
      });
      if (result.count === 0) return [];

      const [assets, viewpoints, artifacts, ifcArtifacts] = await Promise.all([
        transaction.assets.findMany({
          where: { project_id: projectId },
          select: { id: true, original_object_key: true },
        }),
        transaction.bcf_viewpoints.findMany({
          where: { bcf_topics: { project_id: projectId } },
          select: { snapshot_object_key: true },
        }),
        transaction.point_cloud_processing_results.findMany({
          where: { assets: { project_id: projectId } },
          select: { copc_object_key: true },
        }),
        transaction.ifc_processing_results.findMany({
          where: { assets: { project_id: projectId } },
          select: { object_key: true },
        }),
      ]);

      await transaction.assets.updateMany({
        where: { project_id: projectId },
        data: { status: "deleting", updated_at: requestedAt },
      });
      await transaction.deletion_jobs.createMany({
        data: [
          {
            resource_id: projectId,
            type: "delete_project",
            object_keys: [
              ...assets.map((asset) => asset.original_object_key),
              ...viewpoints.flatMap((viewpoint) =>
                viewpoint.snapshot_object_key
                  ? [viewpoint.snapshot_object_key]
                  : [],
              ),
              ...artifacts.map((artifact) => artifact.copc_object_key),
              ...ifcArtifacts.map((artifact) => artifact.object_key),
            ],
            available_at: requestedAt,
          },
        ],
        skipDuplicates: true,
      });

      return assets.map((asset) => asset.id);
    });
  }
}
