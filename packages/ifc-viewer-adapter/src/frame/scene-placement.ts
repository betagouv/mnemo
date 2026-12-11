import {
  applySpatialPlacement,
  type MeshData,
  type SpatialAffineTransform,
  type SpatialFrameOffset,
} from "@ifc-lite/geometry";
import { ifcToViewerAxes } from "@ifc-lite/geometry/world-frame";

import { composeFrames, identityFrame, type BakedFrame } from "./baked-frame";

export type ScenePlacement = {
  moves: boolean;
  place: (mesh: MeshData) => MeshData;
  /** Convert an authored elevation to the scene's vertical axis. */
  elevation: (authored: number) => number;
};

function transformVectors(
  source: Float32Array,
  linear: SpatialAffineTransform,
  normalize: boolean,
) {
  const result = new Float32Array(source.length);
  for (let index = 0; index < source.length; index += 3) {
    const [x, y, z] = applySpatialPlacement(
      linear,
      source[index]!,
      source[index + 1]!,
      source[index + 2]!,
    );
    const length = normalize ? Math.hypot(x, y, z) || 1 : 1;
    result[index] = x / length;
    result[index + 1] = y / length;
    result[index + 2] = z / length;
  }
  return result;
}

/**
 * Place streamed meshes in the scene. `bakedFrame` maps the engine's output to the
 * model's authored coordinates; `renderOrigin` is the Z-up offset removed from
 * project coordinates. `siteHeight` is the height of the IfcSite placement, in
 * metres: a storey elevation is counted from it, like the storey's own geometry. Translation stays in each mesh's f64 origin, so that
 * vertices keep their f32 precision at map coordinates.
 */
export function createScenePlacement(
  alignment: SpatialAffineTransform | null,
  bakedFrame: BakedFrame,
  renderOrigin: SpatialFrameOffset,
  siteHeight: number | null,
): ScenePlacement {
  const authoredToProject = alignment ?? identityFrame;
  const transform = composeFrames(authoredToProject, bakedFrame);
  const target = ifcToViewerAxes(renderOrigin);
  const toScene = (
    frame: SpatialAffineTransform,
    x: number,
    y: number,
    z: number,
  ) => {
    const project = applySpatialPlacement(frame, x, y, z);
    return [
      project[0] - target.x,
      project[1] - target.y,
      project[2] - target.z,
    ] as [number, number, number];
  };
  const linear = { ...transform, tx: 0, ty: 0, tz: 0 };
  const turns = (Object.keys(identityFrame) as (keyof BakedFrame)[]).some(
    (key) => Math.abs(linear[key] - identityFrame[key]) > 1e-12,
  );
  const moves =
    turns || toScene(transform, 0, 0, 0).some((value) => value !== 0);
  return {
    moves,
    elevation: (authored) =>
      toScene(
        authoredToProject,
        bakedFrame.tx,
        (siteHeight ?? 0) + authored,
        bakedFrame.tz,
      )[1],
    place: (mesh) =>
      moves
        ? {
            ...mesh,
            origin: toScene(transform, ...(mesh.origin ?? [0, 0, 0])),
            ...(turns
              ? {
                  positions: transformVectors(mesh.positions, linear, false),
                  normals: transformVectors(mesh.normals, linear, true),
                }
              : {}),
            // These describe the authored placement; consumers recompute them.
            geometryHash: undefined,
            geometryAabb: undefined,
            localToWorld: undefined,
          }
        : mesh,
  };
}

/** Project coordinates (Z up) that bring this model next to the scene origin. */
export function projectOrigin(
  alignment: SpatialAffineTransform | null,
  bakedFrame: BakedFrame,
): SpatialFrameOffset {
  const project = applySpatialPlacement(
    alignment ?? identityFrame,
    bakedFrame.tx,
    bakedFrame.ty,
    bakedFrame.tz,
  );
  return { x: project[0], y: 0 - project[2], z: project[1] };
}
