import { describe, expect, it } from "vitest";

import { groundAnchor } from "./navigation-anchor";

const sceneBounds = {
  min: { x: -10, y: -3, z: -10 },
  max: { x: 10, y: 12, z: 10 },
};
const eye = { x: 0, y: 20, z: 40 };

describe("groundAnchor", () => {
  it("meets the ground at the project's zero height", () => {
    const anchor = groundAnchor(
      { origin: eye, direction: { x: 0, y: -1, z: -1 } },
      0,
      sceneBounds,
    );
    expect(anchor?.x).toBeCloseTo(0);
    expect(anchor?.y).toBeCloseTo(0);
    expect(anchor?.z).toBeCloseTo(20);
  });

  it("meets the ground from below", () => {
    const anchor = groundAnchor(
      { origin: { x: 0, y: -2, z: 0 }, direction: { x: 1, y: 1, z: 0 } },
      0,
      sceneBounds,
    );
    expect(anchor?.x).toBeCloseTo(2);
    expect(anchor?.y).toBeCloseTo(0);
  });

  it.each([
    { zero: -300, ground: -3 },
    { zero: 300, ground: 12 },
  ])(
    "uses the nearest height of the scene when the zero lies outside it ($zero m)",
    ({ zero, ground }) => {
      const anchor = groundAnchor(
        { origin: eye, direction: { x: 0, y: -1, z: 0 } },
        zero,
        sceneBounds,
      );
      expect(anchor?.y).toBeCloseTo(ground);
    },
  );

  it("stops a grazing ray at the far side of the scene", () => {
    const anchor = groundAnchor(
      { origin: eye, direction: { x: 0, y: -0.001, z: -1 } },
      0,
      sceneBounds,
    );
    const centerDistance = Math.hypot(0, 4.5 - 20, 40);
    const radius = Math.hypot(20, 15, 20) / 2;
    expect(
      Math.hypot(anchor!.x - eye.x, anchor!.y - eye.y, anchor!.z - eye.z),
    ).toBeCloseTo(centerDistance + radius);
  });

  it.each([
    { x: 0, y: 1, z: -1 },
    { x: 0, y: 0, z: -1 },
    { x: 0, y: 0, z: 0 },
  ])(
    "has no anchor for a ray that never meets the ground (%o)",
    (direction) => {
      expect(
        groundAnchor({ origin: eye, direction }, 0, sceneBounds),
      ).toBeNull();
    },
  );
});
