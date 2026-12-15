export type Vector3 = [number, number, number];
export type SectionBox = { min: Vector3; max: Vector3 };

/**
 * A plane that cuts the models, `dot(point, normal) = distance` in the scene
 * frame (Y up, metres), with the basis its cut is drawn in: the renderer lifts
 * a 2D point back as `origin + tangent * x + bitangent * y`.
 */
export type SectionCutPlane = {
  /** Null for the section plane, the renderer's key of the face for a box. */
  capKey: string | null;
  normal: Vector3;
  distance: number;
  origin: Vector3;
  tangent: Vector3;
  bitangent: Vector3;
  /** A box face only cuts what reaches the box. */
  within: SectionBox | null;
};

/** Geometry this close to a plane or a box is still cut, in metres. */
const reachTolerance = 0.001;

/** Whether the plane can cut something that fills this axis-aligned box. */
export function planeCrossesBounds(
  plane: SectionCutPlane,
  min: Vector3,
  max: Vector3,
) {
  const { normal, distance, within } = plane;
  let nearest = 0;
  let farthest = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const low = min[axis]! * normal[axis]!;
    const high = max[axis]! * normal[axis]!;
    nearest += Math.min(low, high);
    farthest += Math.max(low, high);
  }
  // Also false for the NaN bounds of an empty or malformed mesh.
  const crossed =
    nearest <= distance + reachTolerance &&
    farthest >= distance - reachTolerance;
  if (!crossed || !within) return crossed;
  return [0, 1, 2].every(
    (axis) =>
      max[axis]! >= within.min[axis]! - reachTolerance &&
      min[axis]! <= within.max[axis]! + reachTolerance,
  );
}
