import type { MeshData, SpatialAffineTransform } from "@ifc-lite/geometry";
import { expect, it } from "vitest";

import { identityFrame, offsetFrame, sitePlacementFrame } from "./baked-frame";
import { createScenePlacement, projectOrigin } from "./scene-placement";

const quarterTurn: SpatialAffineTransform = {
  m00: 0,
  m01: 0,
  m02: 1,
  tx: 652310,
  m10: 0,
  m11: 1,
  m12: 0,
  ty: 42,
  m20: -1,
  m21: 0,
  m22: 0,
  tz: -6862414,
};
const mesh = {
  expressId: 1,
  positions: new Float32Array([0.001, 0.002, 0.003]),
  normals: new Float32Array([1, 0, 0]),
  indices: new Uint32Array([0]),
  color: [1, 1, 1, 1],
  origin: [1, 2, 3],
} as unknown as MeshData;
const zero = { x: 0, y: 0, z: 0 };

it("leaves the meshes of an unmoved model untouched", () => {
  const rtc = { x: 652000, y: 6862000, z: 30 };
  const placement = createScenePlacement(
    null,
    offsetFrame(rtc),
    projectOrigin(null, offsetFrame(rtc)),
    null,
  );
  expect(placement.moves).toBe(false);
  expect(placement.place(mesh)).toBe(mesh);
});

it("keeps vertices bit-identical when only the render origin differs", () => {
  const placed = createScenePlacement(
    null,
    offsetFrame({ x: 652310, y: 6862414, z: 42 }),
    zero,
    null,
  ).place(mesh);
  expect(placed.positions).toBe(mesh.positions);
  expect(placed.origin).toEqual([652311, 44, -6862411]);
});

it("turns vertices around their own origin to keep sub-millimetre detail", () => {
  const origin = projectOrigin(quarterTurn, identityFrame);
  expect(origin).toEqual({ x: 652310, y: 6862414, z: 42 });
  const placement = createScenePlacement(
    quarterTurn,
    identityFrame,
    origin,
    null,
  );
  const placed = placement.place(mesh);
  expect(placed.origin).toEqual([3, 2, -1]);
  [0.003, 0.002, -0.001].forEach((value, axis) =>
    expect(placed.positions[axis]).toBeCloseTo(value, 9),
  );
  expect(placed.normals[2]).toBe(-1);
  expect(mesh.positions[0]).toBeCloseTo(0.001, 9);
  expect(placement.elevation(7)).toBeCloseTo(7, 9);
});

it("restores the IfcSite rotation that a site-local bake removed", () => {
  // IfcSite at (653157.42, 6870852, 0), its X axis turned 90° towards north.
  const site = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 653157.42, 6870852, 0, 1];
  const bakedFrame = sitePlacementFrame(site);
  const origin = projectOrigin(null, bakedFrame);
  expect(origin).toEqual({ x: 653157.42, y: 6870852, z: 0 });
  // A vertex 1 m along the site's X axis lies 1 m north of the site origin.
  const placed = createScenePlacement(null, bakedFrame, origin, 0).place({
    ...mesh,
    positions: new Float32Array([1, 0, 0]),
    origin: [0, 0, 0],
  });
  const north = [0, 0, -1];
  north.forEach((value, axis) =>
    expect(placed.origin![axis]! + placed.positions[axis]!).toBeCloseTo(
      value,
      9,
    ),
  );
});

it("finds a storey at the height of its geometry when the IfcSite is placed at an altitude", () => {
  // IfcSite at 50.37 m, turned in plan; the server bakes vertices in its frame.
  const site = [
    0.8, 0.6, 0, 0, -0.6, 0.8, 0, 0, 0, 0, 1, 0, 1655264.27, 8188615.43, 50.37,
    1,
  ];
  const bakedFrame = sitePlacementFrame(site);
  const placement = createScenePlacement(
    null,
    bakedFrame,
    projectOrigin(null, bakedFrame),
    50.37,
  );
  // A slab vertex of the storey at 16.27 m: Y-up, in the site's frame.
  const slab = placement.place({
    ...mesh,
    positions: new Float32Array([3, 0, 4]),
    origin: [0, 16.27, 0],
  });
  expect(placement.elevation(16.27)).toBeCloseTo(
    slab.origin![1]! + slab.positions[1]!,
    9,
  );
});
