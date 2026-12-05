import {
  applySpatialPlacement,
  type SpatialAffineTransform,
  type SpatialFrameOffset,
} from "@ifc-lite/geometry";
import type { MapReference } from "@mnemo/contracts/map-reference";
import type { PointCloudGeoreference } from "@mnemo/point-cloud-viewer-adapter";

import { identityFrame } from "./baked-frame";
import {
  alignModel,
  findMapPositionIssue,
  type IfcPositioningIssue,
  type Point,
} from "./model-alignment";

export type PointCloudAlignment =
  | {
      placed: true;
      /** Cloud coordinates, origin removed, to project coordinates; both Y-up metres. */
      transform: SpatialAffineTransform;
      issues: IfcPositioningIssue[];
    }
  | { placed: false; issues: IfcPositioningIssue[] };

/** Issues after which the cloud cannot be placed in the project frame. */
const unplaceable = new Set<IfcPositioningIssue>([
  "unknown-crs",
  "out-of-area",
  "missing-grid",
  "invalid-conversion",
]);

/**
 * Align a point cloud with the project frame from its declared CRS and absolute
 * coordinates. The cloud is read as a model whose map conversion is a plain
 * translation to its origin, so that it follows the same reprojection as IFC.
 */
export async function alignPointCloud(
  cloud: PointCloudGeoreference,
  project: MapReference | null,
): Promise<PointCloudAlignment> {
  if (!cloud.crs) return { placed: false, issues: ["no-georeference"] };
  // Without a georeferenced model there is nothing to align with.
  if (!project) return { placed: false, issues: [] };
  const reference = cloudMapReference(cloud.crs, cloud);
  const center = zUpToYUp([
    cloud.center[0] - cloud.origin[0],
    cloud.center[1] - cloud.origin[1],
    cloud.center[2] - cloud.origin[2],
  ]);
  const issue = await findMapPositionIssue(reference, project, center);
  if (issue) return { placed: false, issues: [issue] };
  const { transform, issues } = await alignModel(reference, project, center);
  if (issues.some((item) => unplaceable.has(item)))
    return { placed: false, issues };
  return { placed: true, transform: transform ?? identityFrame, issues };
}

/**
 * Column-major matrix from decoded cloud points (Z up, origin removed) to
 * Z-up metres relative to the scene origin, ready for the layer transform.
 */
export function pointCloudSceneMatrix(
  transform: SpatialAffineTransform,
  renderOrigin: SpatialFrameOffset,
): Float64Array {
  const toScene = (x: number, y: number, z: number) => {
    const project = yUpToZUp(
      applySpatialPlacement(transform, ...zUpToYUp([x, y, z])),
    );
    return [
      project[0] - renderOrigin.x,
      project[1] - renderOrigin.y,
      project[2] - renderOrigin.z,
    ];
  };
  const translation = toScene(0, 0, 0);
  const column = (x: number, y: number, z: number) =>
    toScene(x, y, z).map((value, axis) => value - translation[axis]!);
  return new Float64Array([
    ...column(1, 0, 0),
    0,
    ...column(0, 1, 0),
    0,
    ...column(0, 0, 1),
    0,
    ...translation,
    1,
  ]);
}

function cloudMapReference(
  crs: string,
  { verticalDatum, origin }: PointCloudGeoreference,
): MapReference {
  return {
    crs,
    verticalDatum,
    eastings: origin[0],
    northings: origin[1],
    orthogonalHeight: origin[2],
    xAxisAbscissa: 1,
    xAxisOrdinate: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };
}

const zUpToYUp = ([x, y, z]: Point): Point => [x, z, 0 - y];
const yUpToZUp = ([x, y, z]: Point): Point => [x, 0 - z, y];
