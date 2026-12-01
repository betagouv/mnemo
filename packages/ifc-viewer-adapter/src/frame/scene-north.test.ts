import type { MapReference } from "@mnemo/contracts/map-reference";
import { describe, expect, it } from "vitest";

import { findSceneNorth, type SceneNorth } from "./scene-north";

function reference(crs: string, rotationDegrees = 0, scale = 1): MapReference {
  const radians = (rotationDegrees * Math.PI) / 180;
  return {
    crs,
    verticalDatum: null,
    eastings: 0,
    northings: 0,
    orthogonalHeight: 0,
    xAxisAbscissa: Math.cos(radians),
    xAxisOrdinate: Math.sin(radians),
    scaleX: scale,
    scaleY: scale,
    scaleZ: scale,
  };
}

/** Clockwise angle from the scene's +Y axis, seen from above. */
const bearingDegrees = ({ x, y }: SceneNorth) =>
  (Math.atan2(x, y) * 180) / Math.PI;

// Expected bearings are PROJ meridian convergences with the opposite sign:
// `proj -V +proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80`
// gives -0.47165210° at 2.349990° E, 48.859994° N.
const paris = [652310, 6862414] as const;

describe("scene north", () => {
  it("turns towards the meridian in Lambert-93", async () => {
    const north = await findSceneNorth(reference("EPSG:2154"), paris);
    expect(north.kind).toBe("geographic");
    expect(bearingDegrees(north)).toBeCloseTo(0.47165, 4);
  });

  it("turns towards the meridian in UTM zone 31N", async () => {
    // `proj -V +proj=utm +zone=31 +ellps=GRS80` at 1° E, 48° N: -1.48656241°.
    const north = await findSceneNorth(
      reference("EPSG:32631"),
      [350812.125, 5318235.6139],
    );
    expect(bearingDegrees(north)).toBeCloseTo(1.48656, 4);
  });

  it("adds the rotation of the engineering frame to the grid", async () => {
    const north = await findSceneNorth(
      reference("EPSG:2154", 30, 0.9997),
      paris,
    );
    expect(bearingDegrees(north)).toBeCloseTo(30.47165, 4);
  });

  it("falls back to grid north when the CRS is unknown", async () => {
    const north = await findSceneNorth(reference("Local grid", -57.5), paris);
    expect(north.kind).toBe("grid");
    expect(bearingDegrees(north)).toBeCloseTo(-57.5, 9);
  });
});
