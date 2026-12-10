import { expect, it } from "vitest";

import { MovementPacing } from "./large-model-rendering";

const movingRadius = (pacing: MovementPacing) =>
  pacing.renderOptions.contributionCull?.interactingPixelRadius;

it("drops more small objects while frames of a movement arrive late", () => {
  const pacing = new MovementPacing();
  expect(movingRadius(pacing)).toBe(2);
  for (let frame = 0; frame < 5; frame += 1) pacing.observeMovement(150);
  expect(movingRadius(pacing)).toBeCloseTo(2 * 1.25 ** 5, 9);
  for (let frame = 0; frame < 100; frame += 1) pacing.observeMovement(150);
  expect(movingRadius(pacing)).toBe(96);
});

it("brings small objects back when the movement is fluid again", () => {
  const pacing = new MovementPacing();
  for (let frame = 0; frame < 20; frame += 1) pacing.observeMovement(150);
  const raised = movingRadius(pacing)!;
  for (let frame = 0; frame < 400; frame += 1) pacing.observeMovement(16);
  expect(raised).toBeGreaterThan(2);
  expect(movingRadius(pacing)).toBe(2);
});

it("leaves the threshold alone between 30 and 50 images per second", () => {
  const pacing = new MovementPacing();
  for (let frame = 0; frame < 50; frame += 1) pacing.observeMovement(25);
  expect(movingRadius(pacing)).toBe(2);
});

it("ignores the pause between two gestures", () => {
  const pacing = new MovementPacing();
  pacing.observeMovement(5_000);
  pacing.observeMovement(0);
  expect(movingRadius(pacing)).toBe(2);
});

it("skips frames of a movement only while renders are slow", () => {
  const pacing = new MovementPacing();
  pacing.recordRender(1_000, 4);
  expect(pacing.skips(1_005)).toBe(false);
  expect(pacing.renderOptions.interactionFrameIntervalMs).toBeUndefined();

  // The average of recent renders climbs from 4 ms to 15.2 then 24.2 ms.
  pacing.recordRender(2_000, 60);
  pacing.recordRender(2_040, 60);
  expect(pacing.renderOptions.interactionFrameIntervalMs).toBe(25);
  expect(pacing.skips(2_050)).toBe(true);
  expect(pacing.skips(2_070)).toBe(false);
  // 31.3 ms: the cadence drops to 30 images per second.
  pacing.recordRender(2_080, 60);
  expect(pacing.renderOptions.interactionFrameIntervalMs).toBe(33);
});

it("keeps the resting threshold and the level of detail of the IFC-Lite viewer", () => {
  const { contributionCull, lod } = new MovementPacing().renderOptions;
  expect(contributionCull?.pixelRadius).toBe(0.5);
  expect(lod).toEqual({ screenPx: 48 });
});
