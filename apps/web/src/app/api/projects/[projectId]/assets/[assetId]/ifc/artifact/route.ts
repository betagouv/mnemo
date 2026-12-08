import { assetIdSchema } from "@mnemo/contracts/assets";
import { projectIdSchema } from "@mnemo/contracts/projects";

import { AssetAccessDeniedError } from "@/server/assets/application/asset-errors";
import { getCurrentActor } from "@/server/auth/resolve-actor";
import { getIfcArtifactService } from "@/server/ifc/ifc-artifact-service-factory";

export const runtime = "nodejs";

const notFound = () =>
  Response.json({ error: "IFC artifact not found" }, { status: 404 });

/** One `bytes=start-end` range; anything else asks for the whole artifact. */
function requestedRange(request: Request) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "");
  if (!match) return undefined;
  const [start, end] = [Number(match[1]), Number(match[2])];
  return Number.isSafeInteger(start) && Number.isSafeInteger(end)
    ? { start, end }
    : undefined;
}

export async function GET(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/assets/[assetId]/ifc/artifact">,
) {
  const params = await context.params;
  const projectId = projectIdSchema.safeParse(params.projectId);
  const assetId = assetIdSchema.safeParse(params.assetId);
  if (!projectId.success || !assetId.success) return notFound();
  const actor = await getCurrentActor();
  if (!actor)
    return Response.json({ error: "Authentication required" }, { status: 401 });
  try {
    return (
      (await getIfcArtifactService().open(
        actor.id,
        projectId.data,
        assetId.data,
        {
          range: requestedRange(request),
          version: request.headers.get("if-match") ?? undefined,
        },
      )) ?? notFound()
    );
  } catch (error) {
    if (error instanceof AssetAccessDeniedError) return notFound();
    console.error("IFC artifact read failed", error);
    return Response.json(
      { error: "IFC artifact unavailable" },
      { status: 502 },
    );
  }
}
