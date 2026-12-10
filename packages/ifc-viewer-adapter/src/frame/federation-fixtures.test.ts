import { readFile } from "node:fs/promises";
import {
  applySpatialPlacement,
  GeometryProcessor,
  type CoordinateInfo,
  type MeshData,
} from "@ifc-lite/geometry";
import { renderFrameWorldOffset } from "@ifc-lite/geometry/world-frame";
import { extractGeoreferencingOnDemand, IfcParser } from "@ifc-lite/parser";
import type { ProjectMapReference } from "@mnemo/contracts/map-reference";
import { expect, it } from "vitest";

import { readSiteHeight } from "../loading/site-height";
import { offsetFrame, sitePlacementFrame } from "./baked-frame";
import { ProjectFrame } from "./project-frame";
import { createScenePlacement, projectOrigin } from "./scene-placement";

const fixtures = new URL(
  "../../../../apps/web/tests/fixtures/federation/",
  import.meta.url,
);
// Five descriptions of the same 8 m × 0.2 m × 2 m wall, returning at right angles
// from the end of the reference wall.
const returns = [
  "02-lambert93",
  "03-lambert93-rotated",
  "04-rgf93-cc49",
  "05-utm31n",
  "06-absolute-coordinates",
];

async function read(name: string, edit = (source: string) => source) {
  const text = edit(await readFile(new URL(`${name}.ifc`, fixtures), "utf8"));
  const source = new TextEncoder().encode(text);
  const store = await new IfcParser().parseColumnar(source.buffer);
  const geometry = new GeometryProcessor();
  const meshes: MeshData[] = [];
  let coordinateInfo: CoordinateInfo | undefined;
  try {
    await geometry.init();
    for await (const event of geometry.processAdaptive(source)) {
      if (event.type === "batch") meshes.push(...event.meshes);
      if (event.type === "complete") coordinateInfo = event.coordinateInfo;
    }
  } finally {
    geometry.dispose();
  }
  return {
    assetId: name,
    georeference: extractGeoreferencingOnDemand(store),
    lengthUnitScale: store.lengthUnitScale,
    bakedFrame: offsetFrame(renderFrameWorldOffset(coordinateInfo)),
    siteHeight: readSiteHeight(store),
    meshes,
  };
}

/** Bounds in project coordinates, and the largest vertex kept in f32. */
async function position(
  frame: ProjectFrame,
  model: Awaited<ReturnType<typeof read>>,
) {
  const { transform, issues } = await frame.position(model);
  const origin = projectOrigin(transform, model.bakedFrame);
  const placement = createScenePlacement(
    transform,
    model.bakedFrame,
    origin,
    model.siteHeight,
  );
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of model.meshes.map(placement.place))
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = [0, 1, 2].map(
        (axis) => mesh.positions[i + axis]! + (mesh.origin?.[axis] ?? 0),
      );
      const project = [x! + origin.x, origin.y - z!, y! + origin.z];
      project.forEach((value, axis) => {
        min[axis] = Math.min(min[axis]!, value);
        max[axis] = Math.max(max[axis]!, value);
      });
    }
  return { min, max, issues, placement, origin };
}

function expectClose(actual: number[], expected: number[]) {
  actual.forEach((value, axis) =>
    expect(Math.abs(value - expected[axis]!)).toBeLessThan(0.0005),
  );
}

it("superimposes Lambert-93, CC49, UTM and absolute models within half a millimetre", async () => {
  const frame = new ProjectFrame();
  const reference = await position(frame, await read("01-reference-lambert93"));
  expectClose(reference.min, [0, 0, 0]);
  expectClose(reference.max, [12, 0.2, 3]);
  for (const name of returns) {
    const wall = await position(frame, await read(name));
    expect(wall.issues, name).toEqual([]);
    expectClose(wall.min, [11.8, 0, 0]);
    expectClose(wall.max, [12, 8, 2]);
  }
}, 60_000);

it("keeps project coordinates when models load in another order", async () => {
  let pinned: ProjectMapReference | null = null;
  const pin = async (candidate: ProjectMapReference) => (pinned ??= candidate);
  await position(
    new ProjectFrame({ pin }),
    await read("01-reference-lambert93"),
  );
  for (const name of returns) {
    // A new session in which the reference has not loaded, or failed to.
    const wall = await position(
      new ProjectFrame({ reference: pinned, pin }),
      await read(name),
    );
    expectClose(wall.min, [11.8, 0, 0]);
    expectClose(wall.max, [12, 8, 2]);
  }
}, 60_000);

it("converts storey elevations with the model", async () => {
  const frame = new ProjectFrame();
  await position(frame, await read("01-reference-lambert93"));
  const model = await read("03-lambert93-rotated");
  const { transform } = await frame.position(model);
  const { elevation } = createScenePlacement(
    transform,
    model.bakedFrame,
    { x: 0, y: 0, z: 0 },
    model.siteHeight,
  );
  // The authored storey is at 7 m above a conversion that is 7 m lower.
  expect(elevation(7)).toBeCloseTo(0, 6);
}, 60_000);

it("warns about models that cannot be positioned and leaves them as authored", async () => {
  const frame = new ProjectFrame();
  await position(frame, await read("01-reference-lambert93"));
  const local = await position(
    frame,
    await read("02-lambert93", (ifc) =>
      ifc.replace(/#3[67]=IFC(PROJECTEDCRS|MAPCONVERSION).*;/g, ""),
    ),
  );
  expect(local.issues).toEqual(["no-georeference"]);
  expect(local.placement.moves).toBe(false);
  const unknown = await position(
    frame,
    await read("02-lambert93", (ifc) =>
      ifc.replace("'EPSG:2154'", "'Repère du chantier'"),
    ),
  );
  expect(unknown.issues).toEqual(["unknown-crs"]);
}, 60_000);

it("recognises a model authored at map coordinates without a conversion", async () => {
  const frame = new ProjectFrame();
  await position(frame, await read("01-reference-lambert93"));
  const absolute = await position(
    frame,
    await read("06-absolute-coordinates", (ifc) =>
      ifc.replace(/#3[67]=IFC(PROJECTEDCRS|MAPCONVERSION).*;/g, ""),
    ),
  );
  expect(absolute.issues).toEqual(["map-coordinates-without-crs"]);
  expectClose(absolute.min, [11.8, 0, 0]);
}, 60_000);

it("counts the site elevation once, whether or not the site placement carries it", async () => {
  // IFC 2x3 style: absolute plan placement, no conversion, a site latitude and
  // longitude. RefElevation is the height of the site origin.
  const variant =
    ({ refElevation, siteZ }: { refElevation: string; siteZ: string }) =>
    (ifc: string) =>
      ifc
        .replace(/#3[67]=IFC(PROJECTEDCRS|MAPCONVERSION).*;/g, "")
        .replace(
          "#12=IFCCARTESIANPOINT((0.,0.,0.));",
          `#12=IFCCARTESIANPOINT((0.,0.,${siteZ}));`,
        )
        .replace(
          /(IFCSITE\((?:[^,]*,){9})[^,]*,[^,]*,[^,]*,/,
          `$1(48,51,0,0),(2,20,0,0),${refElevation},`,
        );
  const cases = {
    authored: { refElevation: "$", siteZ: "0." },
    refElevationOnly: { refElevation: "32.5", siteZ: "0." },
    placementOnly: { refElevation: "$", siteZ: "32.5" },
    placementAndRefElevation: { refElevation: "32.5", siteZ: "32.5" },
  };
  for (const referenceFirst of [true, false]) {
    const heights: Record<string, number> = {};
    for (const [name, values] of Object.entries(cases)) {
      const frame = new ProjectFrame();
      const reference = await read("01-reference-lambert93");
      const absolute = await read("06-absolute-coordinates", variant(values));
      expect(absolute.siteHeight).toBeCloseTo(
        Number.parseFloat(values.siteZ),
        9,
      );
      if (referenceFirst) await position(frame, reference);
      const placed = await position(frame, absolute);
      if (!referenceFirst) await position(frame, reference);
      expect(placed.issues).toEqual(["map-coordinates-without-crs"]);
      heights[name] = placed.min[2]!;
      // The wall stands on its storey, authored at 42 m above the site origin.
      expect(
        placed.placement.elevation(42) + placed.origin.z,
        name,
      ).toBeCloseTo(placed.min[2]!, 6);
    }
    for (const raised of [
      "refElevationOnly",
      "placementOnly",
      "placementAndRefElevation",
    ])
      expect(heights[raised]! - heights.authored!).toBeCloseTo(32.5, 6);
  }
}, 60_000);

it("places a site-local server bake where the browser engine puts it", async () => {
  // A site turned 30° and placed at map coordinates, like Revit IFC 2x3 exports.
  const angle = Math.PI / 6;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const translation = [652310.5, 6862414.25, 32.5] as const;
  const browser = await read("02-lambert93", (ifc) =>
    ifc
      .replace(/#3[67]=IFC(PROJECTEDCRS|MAPCONVERSION).*;/g, "")
      .replace(
        "#12=IFCCARTESIANPOINT((0.,0.,0.));",
        `#12=IFCCARTESIANPOINT((${translation.join(",")}));`,
      )
      .replace(
        "#14=IFCDIRECTION((1.,0.,0.));",
        `#14=IFCDIRECTION((${cos},${sin},0.));`,
      ),
  );
  // IFC-Lite's site-local bake: vertices are Rᵀ·(P − t), in IFC Z-up metres.
  const site = [cos, sin, 0, 0, -sin, cos, 0, 0, 0, 0, 1, 0, ...translation, 1];
  const bake = ([x, y, z]: number[]) => {
    const [dx, dy, dz] = [
      x! - translation[0],
      y! - translation[1],
      z! - translation[2],
    ];
    return [cos * dx + sin * dy, -sin * dx + cos * dy, dz];
  };
  const server = {
    ...browser,
    bakedFrame: sitePlacementFrame(site),
    meshes: browser.meshes.map((mesh) => {
      const positions = new Float32Array(mesh.positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        // Browser output, Y-up, back to authored IFC Z-up coordinates.
        const [x, y, z] = applySpatialPlacement(
          browser.bakedFrame,
          mesh.positions[i]! + (mesh.origin?.[0] ?? 0),
          mesh.positions[i + 1]! + (mesh.origin?.[1] ?? 0),
          mesh.positions[i + 2]! + (mesh.origin?.[2] ?? 0),
        );
        const [bx, by, bz] = bake([x, 0 - z, y]);
        positions.set([bx!, bz!, 0 - by!], i);
      }
      return { ...mesh, positions, origin: undefined };
    }),
  };

  const placed = [];
  for (const model of [browser, server]) {
    const frame = new ProjectFrame();
    await position(frame, await read("01-reference-lambert93"));
    placed.push(await position(frame, model));
  }
  expect(placed[1]!.issues).toEqual(placed[0]!.issues);
  expectClose(placed[1]!.min, placed[0]!.min);
  expectClose(placed[1]!.max, placed[0]!.max);
}, 60_000);
