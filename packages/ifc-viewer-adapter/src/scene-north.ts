import type { MapReference } from "@mnemo/contracts/map-reference";

/**
 * Horizontal direction of north in scene coordinates (IFC axes, Z up).
 * `geographic` follows the meridian, `grid` the map's northing axis when the
 * CRS cannot be projected, and `project` the scene's +Y when no model is
 * georeferenced.
 */
export type SceneNorth = {
  kind: "geographic" | "grid" | "project";
  x: number;
  y: number;
};

export type MapPosition = readonly [easting: number, northing: number];

export const projectNorth: SceneNorth = { kind: "project", x: 0, y: 1 };

/** About 11 m along a meridian: far below the curvature of any projection. */
const meridianStepDegrees = 1e-4;

/** North at a map position of the project frame, expressed in the scene axes. */
export async function findSceneNorth(
  reference: MapReference,
  position: MapPosition,
): Promise<SceneNorth> {
  const meridian = await findMeridianDirection(reference.crs, position);
  const mapNorth = meridian ?? { x: 0, y: 1 };
  return {
    kind: meridian ? "geographic" : "grid",
    ...mapToSceneDirection(reference, mapNorth),
  };
}

/** Grid direction of the meridian through a position, or null when unknown. */
async function findMeridianDirection(
  crsName: string,
  [easting, northing]: MapPosition,
) {
  const { resolveProjectedCrs } = await import("./coordinate-systems");
  const crs = await resolveProjectedCrs(crsName);
  const geographic = crs?.toWgs84([easting, northing]);
  if (!crs || !geographic) return null;
  const [longitude, latitude] = geographic;
  const northward = crs.fromWgs84([longitude, latitude + meridianStepDegrees]);
  if (!northward) return null;
  return normalize({ x: northward[0] - easting, y: northward[1] - northing });
}

/**
 * Invert the map conversion's linear part: map = rotation(X axis) · scale · scene.
 */
function mapToSceneDirection(
  reference: MapReference,
  { x, y }: { x: number; y: number },
) {
  const xAxis = normalize({
    x: reference.xAxisAbscissa,
    y: reference.xAxisOrdinate,
  });
  const alongSceneX = x * xAxis.x + y * xAxis.y;
  const alongSceneY = -x * xAxis.y + y * xAxis.x;
  return normalize({
    x: alongSceneX / reference.scaleX,
    y: alongSceneY / reference.scaleY,
  });
}

function normalize({ x, y }: { x: number; y: number }) {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}
