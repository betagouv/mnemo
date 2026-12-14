import { getMeasurementService } from "@/server/measurements/measurement-service-factory";
import { getFloorPlanService } from "@/server/floor-plans/floor-plan-service-factory";
import { getBimFilterService } from "@/server/bim-filters/bim-filter-service-factory";
import { projectIdSchema } from "@mnemo/contracts/projects";
import { hasProjectPermission } from "@mnemo/domain/project";
import { notFound } from "next/navigation";

import { getAssetService } from "@/server/assets/asset-service-factory";
import { getAssistantThreadService } from "@/server/assistant/assistant-thread-service-factory";
import { resolvePageActor } from "@/server/auth/resolve-actor";
import { getBcfTopicService } from "@/server/bcf/bcf-topic-service-factory";
import { getDataTableService } from "@/server/data-tables/data-table-service-factory";
import { getIfcCacheKeyService } from "@/server/ifc/ifc-cache-key-service-factory";
import { getMapReferenceService } from "@/server/ifc/map-reference-service-factory";
import { getPointCloudSettingsService } from "@/server/point-clouds/point-cloud-settings-service-factory";
import { getPointCloudSourceService } from "@/server/point-clouds/point-cloud-source-service-factory";
import { getProjectService } from "@/server/projects/project-service-factory";
import { getUserSettingsService } from "@/server/user-settings/user-settings-service-factory";
import { isAssistantConfigured } from "@/shared/config/assistant/server-only";
import { selectIfcProcessing } from "@/shared/config/ifc-processing/server-only";
import { isIfcMcpConfigured } from "@/shared/config/ifc-mcp/server-only";
import { ProjectViewer } from "@/widgets/ifc-viewer";
import { SiteHeader } from "@/widgets/site-shell";

export async function ProjectViewerScreen({
  projectId,
}: {
  projectId: string;
}) {
  const parsed = projectIdSchema.safeParse(projectId);
  if (!parsed.success) notFound();

  const actorId = (await resolvePageActor()).id;
  const project = await getProjectService().find(actorId, parsed.data);
  if (!project) notFound();

  const canReadBcf = hasProjectPermission(project, "bcf:read");
  const [
    assets,
    floorPlans,
    measurements,
    bimFilters,
    mapReference,
    dataTables,
    bcfTopics,
    ifcCacheSecret,
    userSettings,
  ] = await Promise.all([
    getAssetService().list(actorId, project.id),
    getFloorPlanService().list(actorId, project.id),
    getMeasurementService().list(actorId, project.id),
    getBimFilterService().get(actorId, project.id),
    getMapReferenceService().find(actorId, project.id),
    getDataTableService().list(actorId, project.id),
    canReadBcf
      ? getBcfTopicService().summaries(actorId, project.id)
      : Promise.resolve([]),
    getIfcCacheKeyService().find(actorId, project.id),
    getUserSettingsService().get(actorId),
  ]);
  // The oldest model loads first, so that it defines the project's frame.
  const ifcSources = assets
    .filter((asset) => asset.kind === "ifc" && asset.status === "ready")
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((asset) => ({
      assetId: asset.id,
      fileName: asset.originalFileName,
      processing: (() => {
        const selection = selectIfcProcessing(asset.sizeBytes);
        return selection.engine === "rust"
          ? {
              ...selection,
              serverBaseUrl: `/api/projects/${project.id}/assets/${asset.id}/ifc`,
            }
          : selection;
      })(),
    }));
  const assistantSessions = Object.fromEntries(
    await Promise.all(
      ifcSources.map(async ({ assetId }) => {
        const threads = await getAssistantThreadService().list(actorId, {
          projectId: project.id,
          assetId,
        });
        const history = threads[0]
          ? await getAssistantThreadService().history(actorId, {
              projectId: project.id,
              assetId,
              threadId: threads[0].id,
            })
          : null;
        return [assetId, { threads, history }] as const;
      }),
    ),
  );
  const pointCloudResults = await Promise.all(
    assets
      .filter(
        (asset) => asset.kind === "point_cloud" && asset.status === "ready",
      )
      .map(async (asset) => {
        try {
          const [source, settings] = await Promise.all([
            getPointCloudSourceService().open(actorId, {
              projectId: project.id,
              assetId: asset.id,
            }),
            getPointCloudSettingsService().get(actorId, {
              projectId: project.id,
              assetId: asset.id,
            }),
          ]);
          return {
            assetId: asset.id,
            fileName: asset.originalFileName,
            source,
            settings,
          };
        } catch (error) {
          return {
            assetId: asset.id,
            fileName: asset.originalFileName,
            error:
              error instanceof Error
                ? error.message
                : "Source du nuage indisponible.",
          };
        }
      }),
  );
  const pointCloudSources = pointCloudResults.flatMap((result) =>
    result.source && result.settings
      ? [
          {
            assetId: result.assetId,
            fileName: result.fileName,
            source: result.source,
            settings: result.settings,
          },
        ]
      : [],
  );
  const pointCloudFailures = pointCloudResults.flatMap((result) =>
    result.error
      ? [
          {
            assetId: result.assetId,
            fileName: result.fileName,
            error: result.error,
          },
        ]
      : [],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-none">
        <SiteHeader
          authenticated
          compact
          projectHref={`/projets/${project.id}`}
          projectTitle={project.title}
        />
      </div>
      <div className="min-h-0 flex-1">
        <h1 className="sr-only">Scène du projet {project.title}</h1>
        <ProjectViewer
          assistantConfigured={isAssistantConfigured()}
          assistantMcpConfigured={isIfcMcpConfigured()}
          ifcCache={{ ownerId: actorId, secret: ifcCacheSecret }}
          ifcSources={ifcSources}
          assistantSessions={assistantSessions}
          initialBcfTopics={bcfTopics}
          initialFloorPlans={floorPlans}
          initialBimFilters={bimFilters}
          initialMeasurements={measurements}
          initialDataTables={dataTables}
          initialUserSettings={userSettings}
          mapReference={mapReference}
          canManageFloorPlans={hasProjectPermission(project, "project:update")}
          canManageDataTables={hasProjectPermission(project, "project:update")}
          canManageBimFilters={hasProjectPermission(project, "project:update")}
          bcfPermissions={{
            read: canReadBcf,
            createTopic: hasProjectPermission(project, "bcf:topic:create"),
            updateTopic: hasProjectPermission(project, "bcf:topic:update"),
            createComment: hasProjectPermission(project, "bcf:comment:create"),
            createViewpoint: hasProjectPermission(
              project,
              "bcf:viewpoint:create",
            ),
          }}
          key={project.id}
          pointCloudFailures={pointCloudFailures}
          pointCloudSources={pointCloudSources}
          projectId={project.id}
          projectName={project.title}
        />
      </div>
    </div>
  );
}
