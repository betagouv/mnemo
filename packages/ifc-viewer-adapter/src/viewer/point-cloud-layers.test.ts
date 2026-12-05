import type { Renderer } from "@ifc-lite/renderer";
import type {
  PointCloudCopcStreamOptions,
  PointCloudGeoreference,
} from "@mnemo/point-cloud-viewer-adapter";
import { describe, expect, it, vi } from "vitest";

import {
  PointCloudLayers,
  type PointCloudPlacement,
} from "./point-cloud-layers";
import type { LoadPointCloudInput } from "./viewer-types";

const lambert93: PointCloudGeoreference = {
  crs: "EPSG:2154",
  verticalDatum: null,
  origin: [652_300, 6_862_400, 40],
  center: [652_306, 6_862_404, 45],
};

/** Moves every point 10 m east, as a placement in the project frame would. */
const tenMetresEast = new Float64Array([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1,
]);

const input: LoadPointCloudInput = {
  assetId: "scan",
  fileName: "maison.copc.laz",
  maxPointsInMemory: 1_000_000,
  transform: {
    position: [0, 0, 0],
    rotationDegrees: [-90, 0, 0],
    scale: [1, 1, 1],
  },
  source: {
    mode: "copc",
    access: { copcUrl: "https://storage.test/scan", expiresAt: "2099-01-01" },
    refreshAccess: async () => {
      throw new Error("unexpected refresh");
    },
  },
};

function setup(
  georeference: PointCloudGeoreference,
  placements: PointCloudPlacement[],
) {
  const events: string[] = [];
  const transforms: Float64Array[] = [];
  const snapshots: Array<Record<string, unknown>> = [];
  const renderer = {
    beginPointCloudStream: () => ({ id: 1 }),
    setPointCloudTransform: (_handle: unknown, matrix: Float64Array) => {
      events.push("transform");
      transforms.push(matrix);
    },
    appendPointCloudChunk: () => events.push("points"),
    endPointCloudStream: () => undefined,
    removePointCloudAsset: () => undefined,
    requestRender: () => undefined,
    getCamera: () => ({
      getViewProjMatrix: () => ({ m: new Float32Array(16) }),
      getPosition: () => ({ x: 0, y: 0, z: 10 }),
      getProjectionMode: () => "perspective",
      getFOV: () => 1,
      getOrthoSize: () => 1,
    }),
  } as unknown as Renderer;
  const placePointCloud = vi.fn(async () => {
    events.push("placed");
    return placements.shift() ?? { matrix: null, issues: [] };
  });
  const layers = new PointCloudLayers({
    renderer,
    canvas: { width: 100, height: 100 } as HTMLCanvasElement,
    runtime: {
      fetch: vi.fn(),
      createPointCloudStream: vi.fn(),
      createPointCloudCopcStream: (options: PointCloudCopcStreamOptions) => {
        const ready = (async () => {
          await options.onOpen?.({ totalPointCount: 1, georeference });
          options.onSwap({
            add: [
              {
                nodeId: "root",
                chunk: {
                  positions: new Float32Array([1, 0, 0]),
                  pointCount: 1,
                  bbox: { min: [1, 0, 0], max: [1, 0, 0] },
                },
              },
            ],
            remove: [],
            pointCount: 1,
            nodeCount: 1,
            complete: true,
          });
        })();
        return { ready, update: () => undefined, cancel: () => undefined };
      },
    },
    initialize: async () => undefined,
    isDisposed: () => false,
    onSnapshot: (_assetId, update) => snapshots.push(update),
    onRemove: () => undefined,
    placePointCloud,
  });
  return { layers, events, transforms, snapshots, placePointCloud };
}

/** Where the GPU draws a decoded point (Y up, scene metres). */
function drawn(matrix: Float64Array, [x, y, z]: [number, number, number]) {
  return [0, 1, 2]
    .map(
      (row) =>
        matrix[row]! * x +
        matrix[4 + row]! * y +
        matrix[8 + row]! * z +
        matrix[12 + row]!,
    )
    .map((value) => Math.round(value * 1e6) / 1e6 + 0); // + 0 turns -0 into 0
}

describe("point-cloud layers", () => {
  it("places a georeferenced cloud before its first points appear", async () => {
    const { layers, events, transforms } = setup(lambert93, [
      { matrix: tenMetresEast, issues: [] },
    ]);

    await layers.load(input);

    expect(events.slice(0, 3)).toEqual(["placed", "transform", "points"]);
    expect(drawn(transforms[0]!, [1, 0, 2])).toEqual([11, 2, 0]);
  });

  it("keeps the saved transform as a correction after the placement", async () => {
    const { layers, transforms } = setup(lambert93, [
      { matrix: tenMetresEast, issues: [] },
    ]);
    await layers.load(input);

    layers.setTransform("scan", { ...input.transform, position: [0, 0.5, 0] });

    expect(drawn(transforms.at(-1)!, [1, 0, 2])).toEqual([11, 2.5, 0]);
  });

  it("places the cloud again once a model fixes the scene origin", async () => {
    const { layers, transforms } = setup(lambert93, [
      { matrix: null, issues: [] },
      { matrix: tenMetresEast, issues: [] },
    ]);
    await layers.load(input);
    expect(drawn(transforms.at(-1)!, [1, 0, 2])).toEqual([1, 2, 0]);

    await layers.refreshPlacements();

    expect(drawn(transforms.at(-1)!, [1, 0, 2])).toEqual([11, 2, 0]);
  });

  it("reports a cloud without CRS and keeps its own coordinates", async () => {
    const { layers, transforms, snapshots } = setup(
      { ...lambert93, crs: null },
      [{ matrix: null, issues: ["no-georeference"] }],
    );

    await layers.load(input);

    expect(snapshots).toContainEqual({
      positioningIssues: ["no-georeference"],
    });
    expect(drawn(transforms.at(-1)!, [1, 0, 2])).toEqual([1, 2, 0]);
  });
});
