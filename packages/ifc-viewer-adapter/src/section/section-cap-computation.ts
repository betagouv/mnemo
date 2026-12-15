import { isFeatureElementType, SectionCutter } from "@ifc-lite/drawing-2d";
import type { MeshData } from "@ifc-lite/geometry";

import {
  planeCrossesBounds,
  type SectionCutPlane,
  type Vector3,
} from "./section-cut-plane";

type Point2D = { x: number; y: number };

/** The cut of one element, in the 2D basis of its plane; `expressId` is the scene id. */
export type SectionCapPolygon = {
  polygon: { outer: Point2D[]; holes: Point2D[][] };
  ifcType: string;
  expressId: number;
  modelIndex: number;
};

export type SectionCap = {
  capKey: string | null;
  polygons: SectionCapPolygon[];
};

type MeshBounds = { min: Vector3; max: Vector3 };

/** Volumes of air: a room is drawn in the scene, but a cut through it shows no matter. */
const spaceTypes = new Set([
  "ifcspace",
  "ifcspatialzone",
  "ifcexternalspatialelement",
]);

/**
 * Cuts the meshes by each plane. Mesh origins are added in double precision.
 * Rooms and openings are left out: their cut is not a surface of matter.
 */
export function cutSectionCaps(
  meshes: readonly MeshData[],
  planes: readonly SectionCutPlane[],
): SectionCap[] {
  const solids = meshes.filter(isMatter);
  const bounds = solids.map(meshBounds);
  return planes.map((plane) => {
    const crossed = solids.filter((_, index) =>
      planeCrossesBounds(plane, bounds[index]!.min, bounds[index]!.max),
    );
    return { capKey: plane.capKey, polygons: cutByPlane(crossed, plane) };
  });
}

function cutByPlane(
  meshes: MeshData[],
  plane: SectionCutPlane,
): SectionCapPolygon[] {
  if (!meshes.length) return [];
  const cutter = new SectionCutter({
    // Read by legacy exports only: the custom plane decides the cut.
    axis: "y",
    position: 0,
    flipped: false,
    customPlane: {
      normal: point(plane.normal),
      distance: plane.distance,
      origin: point(plane.origin),
      tangent: point(plane.tangent),
      bitangent: point(plane.bitangent),
    },
  });
  // The colour of a layer is left out: the cap takes the user's own fill.
  return cutter.cutMeshes(meshes).polygons.map((cut) => ({
    polygon: cut.polygon,
    ifcType: cut.ifcType,
    expressId: cut.entityId,
    modelIndex: cut.modelIndex,
  }));
}

function isMatter(mesh: MeshData) {
  const type = mesh.ifcType;
  return (
    !type || !(isFeatureElementType(type) || spaceTypes.has(type.toLowerCase()))
  );
}

function point([x, y, z]: Vector3) {
  return { x, y, z };
}

function meshBounds(mesh: MeshData): MeshBounds {
  const min: Vector3 = [Infinity, Infinity, Infinity];
  const max: Vector3 = [-Infinity, -Infinity, -Infinity];
  const { positions } = mesh;
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[index + axis]!;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
  }
  const origin = mesh.origin ?? [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    min[axis]! += origin[axis]!;
    max[axis]! += origin[axis]!;
  }
  return { min, max };
}
