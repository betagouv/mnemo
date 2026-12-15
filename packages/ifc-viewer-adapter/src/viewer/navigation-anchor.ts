import type { Camera, Vec3 } from "@ifc-lite/renderer";

type Ray = { origin: Vec3; direction: Vec3 };
type Bounds = { min: Vec3; max: Vec3 };

/**
 * IFC-Lite moves a pan by this share of the target distance per unit of delta
 * (`CAMERA_CONSTANTS.PAN_SPEED_MULTIPLIER`, which the package does not export).
 */
const panShareOfDistancePerDelta = 0.001;
/** IFC-Lite stops a zoom this far from a surface: a target cannot sit closer. */
const nearestTargetDepthMetres = 0.02;

/**
 * Where a cursor ray that misses the geometry meets the ground: the horizontal
 * plane at the project's zero height, brought back within the height of the
 * scene when the zero lies outside it (a model drawn at its altitude). A ray
 * that grazes the ground stops at the far side of the scene, and one that
 * leaves the ground behind has no anchor.
 */
export function groundAnchor(
  ray: Ray,
  projectZeroSceneY: number,
  sceneBounds: Bounds,
): Vec3 | null {
  const { origin } = ray;
  const length = Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z);
  if (!(length > 0)) return null;
  const direction = {
    x: ray.direction.x / length,
    y: ray.direction.y / length,
    z: ray.direction.z / length,
  };
  const groundY = Math.min(
    sceneBounds.max.y,
    Math.max(sceneBounds.min.y, projectZeroSceneY),
  );
  const groundDistance = (groundY - origin.y) / direction.y;
  if (!(groundDistance > 0)) return null;
  const distance = Math.min(
    groundDistance,
    farSideDistance(origin, sceneBounds),
  );
  if (!Number.isFinite(distance)) return null;
  return {
    x: origin.x + direction.x * distance,
    y: origin.y + direction.y * distance,
    z: origin.z + direction.z * distance,
  };
}

function farSideDistance(from: Vec3, { min, max }: Bounds) {
  const toCenter = Math.hypot(
    (min.x + max.x) / 2 - from.x,
    (min.y + max.y) / 2 - from.y,
    (min.z + max.z) / 2 - from.z,
  );
  const radius = Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2;
  return toCenter + radius;
}

/**
 * Moves the camera target along the view axis to the depth of `anchor`, without
 * moving the image. IFC-Lite sizes its zoom and pan steps by the target
 * distance: seated there, they follow the distance to what the cursor points at.
 */
export function seatTargetAtDepthOf(camera: Camera, anchor: Vec3) {
  const position = camera.getPosition();
  const target = camera.getTarget();
  const distance = camera.getDistance();
  if (!(distance > 0) || !Number.isFinite(distance)) return;
  const forward = {
    x: (target.x - position.x) / distance,
    y: (target.y - position.y) / distance,
    z: (target.z - position.z) / distance,
  };
  const depth =
    (anchor.x - position.x) * forward.x +
    (anchor.y - position.y) * forward.y +
    (anchor.z - position.z) * forward.z;
  if (!(depth >= nearestTargetDepthMetres) || !Number.isFinite(depth)) return;
  camera.setTarget(
    position.x + forward.x * depth,
    position.y + forward.y * depth,
    position.z + forward.z * depth,
  );
}

/**
 * Factor for the pixels handed to `Camera.pan`, so that what sits at the
 * target's depth moves by exactly those pixels on a viewport this high.
 */
export function panDeltaPerPixel(camera: Camera, viewportHeightPx: number) {
  const distance = camera.getDistance();
  const visibleHalfHeight =
    camera.getProjectionMode() === "orthographic"
      ? camera.getOrthoSize()
      : distance * Math.tan(camera.getFOV() / 2);
  const scale =
    (2 * visibleHalfHeight) /
    (viewportHeightPx * distance * panShareOfDistancePerDelta);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}
