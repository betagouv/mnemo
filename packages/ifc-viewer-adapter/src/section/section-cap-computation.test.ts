import type { MeshData } from "@ifc-lite/geometry";
import { planeBasis } from "@ifc-lite/renderer";
import { describe, expect, it } from "vitest";

import { cutSectionCaps } from "./section-cap-computation";
import type { SectionBox, SectionCutPlane, Vector3 } from "./section-cut-plane";
import { boxCutPlanes, cutPlaneThrough } from "./section-cut-planes";

type Point2D = { x: number; y: number };

/** A closed box from `min` to `max`, its vertices stored relative to `origin`. */
function boxMesh(
  expressId: number,
  min: Vector3,
  max: Vector3,
  origin?: Vector3,
): MeshData {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((corner) =>
    [0, 1, 2].map(
      (axis) =>
        ((corner >> axis) & 1 ? max : min)[axis]! - (origin?.[axis] ?? 0),
    ),
  );
  return {
    expressId,
    ifcType: "IfcWall",
    modelIndex: 0,
    color: [1, 1, 1, 1],
    positions: new Float32Array(corners),
    normals: new Float32Array(0),
    // Two triangles per face, corner bits being x, y, z.
    indices: new Uint32Array([
      0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0,
      4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
    ]),
    ...(origin ? { origin } : {}),
  };
}

function plane(normal: Vector3, distance: number, anchor: Vector3 = [0, 0, 0]) {
  return cutPlaneThrough(null, normal, distance, anchor);
}

function area(ring: Point2D[]) {
  let doubled = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length]!;
    doubled += point.x * next.y - next.x * point.y;
  });
  return Math.abs(doubled) / 2;
}

/** A 2D point of a cut, back in the scene as the renderer lifts it. */
function lifted(cut: SectionCutPlane, point: Point2D): Vector3 {
  return [0, 1, 2].map(
    (axis) =>
      cut.origin[axis]! +
      cut.tangent[axis]! * point.x +
      cut.bitangent[axis]! * point.y,
  ) as Vector3;
}

describe("section cap computation", () => {
  it("cuts a box by a horizontal plane into its 2 m by 3 m footprint", () => {
    const cut = plane([0, 1, 0], 0.5);
    const [cap] = cutSectionCaps([boxMesh(7, [0, 0, 0], [2, 1, 3])], [cut]);

    expect(cap!.capKey).toBeNull();
    expect(cap!.polygons).toHaveLength(1);
    expect(cap!.polygons[0]).toMatchObject({
      expressId: 7,
      ifcType: "IfcWall",
      modelIndex: 0,
    });
    expect(area(cap!.polygons[0]!.polygon.outer)).toBeCloseTo(6, 6);
  });

  it("cuts a unit cube by an oblique plane into a 1.25 m by 1 m rectangle", () => {
    // In plan, 0.6 x + 0.8 z = 0.7 crosses the unit square from (0, 0.875) to (1, 0.125).
    const [cap] = cutSectionCaps(
      [boxMesh(1, [0, 0, 0], [1, 1, 1])],
      [plane([0.6, 0, 0.8], 0.7)],
    );

    expect(cap!.polygons).toHaveLength(1);
    expect(area(cap!.polygons[0]!.polygon.outer)).toBeCloseTo(1.25, 6);
  });

  it("places the cut of a mesh far from the scene origin to the millimetre", () => {
    const origin: Vector3 = [650_000, 120, -6_860_000];
    const cut = plane([0, 1, 0], 121, origin);
    const [cap] = cutSectionCaps(
      [
        boxMesh(
          1,
          [650_000, 120, -6_860_000],
          [650_004, 123, -6_859_998],
          origin,
        ),
      ],
      [cut],
    );

    const points = cap!.polygons[0]!.polygon.outer.map((point) =>
      lifted(cut, point),
    );
    expect(area(cap!.polygons[0]!.polygon.outer)).toBeCloseTo(8, 3);
    for (const [x, y, z] of points) {
      expect(y).toBeCloseTo(121, 6);
      expect(
        Math.min(Math.abs(x - 650_000), Math.abs(x - 650_004)),
      ).toBeLessThan(0.001);
      expect(
        Math.min(Math.abs(z + 6_860_000), Math.abs(z + 6_859_998)),
      ).toBeLessThan(0.001);
    }
  });

  it("gives one polygon per element the plane crosses and none for the others", () => {
    const [cap] = cutSectionCaps(
      [
        boxMesh(1, [0, 0, 0], [1, 1, 1]),
        boxMesh(2, [5, 0, 0], [6, 3, 1]),
        boxMesh(3, [0, 2, 0], [1, 3, 1]),
      ],
      [plane([0, 1, 0], 0.5)],
    );

    expect(cap!.polygons.map((polygon) => polygon.expressId).sort()).toEqual([
      1, 2,
    ]);
  });

  it("leaves rooms and openings hollow: their cut is not matter", () => {
    const [cap] = cutSectionCaps(
      [
        boxMesh(1, [0, 0, 0], [1, 1, 1]),
        { ...boxMesh(2, [2, 0, 0], [3, 1, 1]), ifcType: "IfcSpace" },
        { ...boxMesh(3, [4, 0, 0], [5, 1, 1]), ifcType: "IfcOpeningElement" },
        { ...boxMesh(4, [6, 0, 0], [7, 1, 1]), ifcType: undefined },
      ],
      [plane([0, 1, 0], 0.5)],
    );

    expect(cap!.polygons.map((polygon) => polygon.expressId).sort()).toEqual([
      1, 4,
    ]);
  });

  it("returns an empty cap when no mesh reaches the plane", () => {
    expect(
      cutSectionCaps([boxMesh(1, [0, 0, 0], [1, 1, 1])], [plane([0, 1, 0], 4)]),
    ).toEqual([{ capKey: null, polygons: [] }]);
    expect(cutSectionCaps([], [plane([0, 1, 0], 4)])).toEqual([
      { capKey: null, polygons: [] },
    ]);
  });

  it("cuts on a box face only the elements that reach the box", () => {
    const box: SectionBox = { min: [0, 0, 0], max: [4, 4, 4] };
    const caps = cutSectionCaps(
      [
        // Crosses the top face inside the box.
        boxMesh(1, [1, 3, 1], [2, 6, 2]),
        // Crosses the plane of the top face, beside the box.
        boxMesh(2, [10, 3, 1], [11, 6, 2]),
        // Crosses the left face.
        boxMesh(3, [-1, 1, 1], [1, 2, 2]),
      ],
      boxCutPlanes(box),
    );

    const cutIds = Object.fromEntries(
      caps.map((cap) => [
        cap.capKey,
        cap.polygons.map((polygon) => polygon.expressId),
      ]),
    );
    expect(cutIds).toEqual({
      "section-box:minX": [3],
      "section-box:maxX": [],
      "section-box:minY": [],
      "section-box:maxY": [1],
      "section-box:minZ": [],
      "section-box:maxZ": [],
    });
  });

  it("draws the cut in the basis the renderer derives from the normal", () => {
    const normal: Vector3 = [0.6, 0, 0.8];
    const cut = plane(normal, 2, [1, 5, 1]);
    const basis = planeBasis(normal);

    expect(cut.tangent).toEqual(basis.tangent);
    expect(cut.bitangent).toEqual(basis.bitangent);
    const onPlane =
      cut.origin[0] * normal[0] +
      cut.origin[1] * normal[1] +
      cut.origin[2] * normal[2];
    expect(onPlane).toBeCloseTo(2, 9);
  });
});
