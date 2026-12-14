import {
  planeBasis,
  SECTION_BOX_CAP_FACES,
  sectionBoxCapKey,
} from "@ifc-lite/renderer";

import type { SectionBox, SectionCutPlane, Vector3 } from "./section-cut-plane";

/** The cut plane through `anchor`, which keeps the 2D coordinates of its cut small. */
export function cutPlaneThrough(
  capKey: string | null,
  normal: Vector3,
  distance: number,
  anchor: Vector3,
  within: SectionBox | null = null,
): SectionCutPlane {
  const offset =
    distance -
    (anchor[0] * normal[0] + anchor[1] * normal[1] + anchor[2] * normal[2]);
  return {
    capKey,
    normal,
    distance,
    origin: [
      anchor[0] + normal[0] * offset,
      anchor[1] + normal[1] * offset,
      anchor[2] + normal[2] * offset,
    ],
    ...planeBasis(normal),
    within,
  };
}

/** The six faces of a section box, each under the key the renderer draws its cap with. */
export function boxCutPlanes(box: SectionBox): SectionCutPlane[] {
  const center: Vector3 = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  return SECTION_BOX_CAP_FACES.map((face) => {
    const axis = face.endsWith("X") ? 0 : face.endsWith("Y") ? 1 : 2;
    const normal: Vector3 = [0, 0, 0];
    normal[axis] = 1;
    const side = face.startsWith("max") ? box.max : box.min;
    return cutPlaneThrough(
      sectionBoxCapKey(face),
      normal,
      side[axis],
      center,
      box,
    );
  });
}
