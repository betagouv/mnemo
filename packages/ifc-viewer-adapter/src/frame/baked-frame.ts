import {
  applySpatialPlacement,
  type SpatialAffineTransform,
  type SpatialFrameOffset,
} from "@ifc-lite/geometry";
import { ifcToViewerAxes } from "@ifc-lite/geometry/world-frame";

/**
 * Maps the coordinates an engine delivers to the model's authored coordinates,
 * both in renderer Y-up metres. Engines subtract a translation to keep f32
 * precision; the IFC-Lite server's `site_local` bake also removes the IfcSite
 * rotation, which this frame restores.
 */
export type BakedFrame = SpatialAffineTransform;

type Vector = readonly [number, number, number];

export const identityFrame: BakedFrame = {
  m00: 1,
  m01: 0,
  m02: 0,
  tx: 0,
  m10: 0,
  m11: 1,
  m12: 0,
  ty: 0,
  m20: 0,
  m21: 0,
  m22: 1,
  tz: 0,
};

/** A bake that only subtracted an offset, given in IFC Z-up metres. */
export function offsetFrame(offset: SpatialFrameOffset): BakedFrame {
  const { x, y, z } = ifcToViewerAxes(offset);
  return { ...identityFrame, tx: x, ty: y, tz: z };
}

/**
 * A `site_local` bake: vertices are `Rᵀ·(P − t)` for the IfcSite placement
 * `[R | t]`, given column-major in IFC Z-up metres.
 */
export function sitePlacementFrame(columnMajor: readonly number[]): BakedFrame {
  const column = (index: number): Vector =>
    zUpToYUp([
      columnMajor[index * 4]!,
      columnMajor[index * 4 + 1]!,
      columnMajor[index * 4 + 2]!,
    ]);
  // Y-up basis vectors are the Z-up X, Z and −Y axes.
  const alongX = column(0);
  const alongY = column(2);
  const alongZ = negate(column(1));
  const translation = column(3);
  return {
    m00: alongX[0],
    m01: alongY[0],
    m02: alongZ[0],
    tx: translation[0],
    m10: alongX[1],
    m11: alongY[1],
    m12: alongZ[1],
    ty: translation[1],
    m20: alongX[2],
    m21: alongY[2],
    m22: alongZ[2],
    tz: translation[2],
  };
}

/** `outer ∘ inner`: apply `inner`, then `outer`. */
export function composeFrames(
  outer: SpatialAffineTransform,
  inner: SpatialAffineTransform,
): SpatialAffineTransform {
  const turn = { ...outer, tx: 0, ty: 0, tz: 0 };
  const [m00, m10, m20] = applySpatialPlacement(
    turn,
    inner.m00,
    inner.m10,
    inner.m20,
  );
  const [m01, m11, m21] = applySpatialPlacement(
    turn,
    inner.m01,
    inner.m11,
    inner.m21,
  );
  const [m02, m12, m22] = applySpatialPlacement(
    turn,
    inner.m02,
    inner.m12,
    inner.m22,
  );
  const [tx, ty, tz] = applySpatialPlacement(
    outer,
    inner.tx,
    inner.ty,
    inner.tz,
  );
  return { m00, m01, m02, tx, m10, m11, m12, ty, m20, m21, m22, tz };
}

const zUpToYUp = ([x, y, z]: Vector): Vector => [x, z, 0 - y];
const negate = ([x, y, z]: Vector): Vector => [-x, -y, -z];
