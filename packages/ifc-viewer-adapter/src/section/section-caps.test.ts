import type { MeshData } from "@ifc-lite/geometry";
import type { Renderer } from "@ifc-lite/renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SectionCap } from "./section-cap-computation";
import { maxCutTriangles, SectionCaps } from "./section-caps";
import type { SectionCutPlane } from "./section-cut-plane";
import { boxCutPlanes, cutPlaneThrough } from "./section-cut-planes";

const everythingShown = { hiddenIds: new Set<number>(), isolatedIds: null };

function mesh(expressId: number, triangles = 1): MeshData {
  return {
    expressId,
    color: [1, 1, 1, 1],
    positions: new Float32Array(9),
    normals: new Float32Array(0),
    indices: new Uint32Array(triangles * 3),
  };
}

function polygon(expressId: number) {
  return {
    polygon: { outer: [], holes: [] },
    ifcType: "IfcWall",
    expressId,
    modelIndex: 0,
  };
}

function horizontalPlane(height: number) {
  return cutPlaneThrough(null, [0, 1, 0], height, [0, 0, 0]);
}

/** Elements 1 and 2 stand from 0 to 3 m; element 3 from 10 to 13 m. */
function createHarness(
  meshes = new Map([1, 2, 3].map((id) => [id, [mesh(id)]])),
) {
  const uploads: { key: string | undefined; ids: number[] }[] = [];
  const renderer = {
    getScene: () => ({
      getEntityBoundingBox: (id: number) => ({
        min: { x: 0, y: id === 3 ? 10 : 0, z: 0 },
        max: { x: 1, y: id === 3 ? 13 : 3, z: 1 },
      }),
      getInstancedEntityBounds: () => null,
      getMeshDataPieces: (id: number) => meshes.get(id),
      getInstancedMeshDataPieces: () => undefined,
    }),
    uploadSection2DOverlay: vi.fn(
      (polygons: { expressId: number }[], ...rest: unknown[]) => {
        uploads.push({
          key: rest[6] as string | undefined,
          ids: polygons.map((cut) => cut.expressId),
        });
      },
    ),
    clearSection2DOverlay: vi.fn(),
    clearSection2DExtraOverlays: vi.fn(),
    requestRender: vi.fn(),
  };
  const requests: {
    meshes: readonly MeshData[];
    planes: readonly SectionCutPlane[];
    signal: AbortSignal;
    answer: (caps: SectionCap[]) => void;
    fail: () => void;
  }[] = [];
  const worker = {
    compute: vi.fn(
      (
        cutMeshes: readonly MeshData[],
        planes: readonly SectionCutPlane[],
        signal: AbortSignal,
      ) =>
        new Promise<SectionCap[]>((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
          requests.push({
            meshes: cutMeshes,
            planes,
            signal,
            answer: resolve,
            fail: () => reject(new Error("worker lost")),
          });
        }),
    ),
    dispose: vi.fn(),
  };
  const notices: (string | null)[] = [];
  const filled: number[] = [];
  const caps = new SectionCaps(
    {
      renderer: renderer as unknown as Renderer,
      models: new Map([
        ["model", { meshIds: new Set([1, 2, 3]), modelIndex: 0 }],
      ]),
    },
    {
      onNotice: (notice) => notices.push(notice),
      onFilled: (polygons) => filled.push(polygons),
    },
    worker,
  );
  return { caps, filled, notices, renderer, requests, uploads, worker };
}

describe("SectionCaps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("cuts the elements the plane crosses and uploads their polygons as the plane's cap", async () => {
    const { caps, notices, renderer, requests, uploads } = createHarness();
    const plane = horizontalPlane(1);
    caps.sync([plane], everythingShown);
    await vi.waitUntil(() => requests.length === 1);

    expect(requests[0]!.meshes.map((cut) => cut.expressId)).toEqual([1, 2]);
    requests[0]!.answer([{ capKey: null, polygons: [polygon(1), polygon(2)] }]);
    await caps.settled();

    expect(uploads).toEqual([{ key: undefined, ids: [1, 2] }]);
    expect(renderer.uploadSection2DOverlay.mock.calls[0]![6]).toEqual({
      origin: plane.origin,
      tangent: plane.tangent,
      bitangent: plane.bitangent,
    });
    expect(notices).toEqual([null]);
    expect(renderer.requestRender).toHaveBeenCalled();
  });

  it("does not cut again while the planes and the geometry are unchanged", async () => {
    const { caps, requests, worker } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.answer([{ capKey: null, polygons: [polygon(1)] }]);
    await caps.settled();

    caps.sync([horizontalPlane(1)], everythingShown);
    expect(worker.compute).toHaveBeenCalledOnce();

    caps.geometryChanged();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 2);
  });

  it("abandons the cut in progress when the plane moves and shows the last one only", async () => {
    const { caps, requests, uploads } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    caps.sync([horizontalPlane(2)], everythingShown);
    await vi.waitUntil(() => requests.length === 2);

    expect(requests[0]!.signal.aborted).toBe(true);
    requests[1]!.answer([{ capKey: null, polygons: [polygon(2)] }]);
    await caps.settled();
    expect(uploads).toEqual([{ key: undefined, ids: [2] }]);
  });

  it("keeps the previous caps for a moment, then removes them while the next cut is computed", async () => {
    const { caps, renderer, requests } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.answer([{ capKey: null, polygons: [polygon(1)] }]);
    await caps.settled();
    renderer.clearSection2DOverlay.mockClear();

    caps.sync([horizontalPlane(2)], everythingShown);
    caps.sync([horizontalPlane(2.5)], everythingShown);
    expect(renderer.clearSection2DOverlay).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(renderer.clearSection2DOverlay).toHaveBeenCalledOnce();
  });

  it("uploads each face of a box under its own key and drops the plane's cap", async () => {
    const { caps, renderer, requests, uploads } = createHarness();
    const planes = boxCutPlanes({ min: [0, 1, 0], max: [1, 2, 1] });
    caps.sync(planes, everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.answer(
      planes.map((plane) => ({
        capKey: plane.capKey,
        polygons: plane.capKey === "section-box:maxY" ? [polygon(1)] : [],
      })),
    );
    await caps.settled();

    expect(uploads).toEqual([{ key: "section-box:maxY", ids: [1] }]);
    expect(renderer.clearSection2DOverlay).toHaveBeenCalledOnce();
    expect(renderer.clearSection2DExtraOverlays).toHaveBeenLastCalledWith([
      "section-box:maxY",
    ]);
  });

  it("removes every cap and abandons the cut when the section is turned off", async () => {
    const { caps, renderer, requests, uploads } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    caps.sync([], everythingShown);

    expect(requests[0]!.signal.aborted).toBe(true);
    expect(renderer.clearSection2DOverlay).toHaveBeenCalledOnce();
    expect(renderer.clearSection2DExtraOverlays).toHaveBeenLastCalledWith([]);
    await caps.settled();
    expect(uploads).toEqual([]);
  });

  it("uploads the cap again without the hidden or non-isolated elements, without cutting again", async () => {
    const { caps, filled, requests, uploads, worker } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.answer([{ capKey: null, polygons: [polygon(1), polygon(2)] }]);
    await caps.settled();

    caps.sync([horizontalPlane(1)], {
      hiddenIds: new Set([1]),
      isolatedIds: null,
    });
    caps.sync([horizontalPlane(1)], {
      hiddenIds: new Set(),
      isolatedIds: new Set([1]),
    });

    expect(uploads.map((upload) => upload.ids)).toEqual([[1, 2], [2], [1]]);
    expect(filled).toEqual([2, 1, 1]);
    expect(worker.compute).toHaveBeenCalledOnce();
  });

  it("leaves the cut hollow with a notice above the triangle budget", async () => {
    const { caps, notices, uploads, worker } = createHarness(
      new Map([[1, [mesh(1, maxCutTriangles + 1)]]]),
    );
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => notices.length === 1);

    expect(notices[0]).toContain("trop de géométrie");
    expect(worker.compute).not.toHaveBeenCalled();
    expect(uploads).toEqual([]);
  });

  it("fills what it can and reports the crossed elements whose geometry was released", async () => {
    const { caps, notices, requests, uploads } = createHarness(
      new Map([[1, [mesh(1)]]]),
    );
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.answer([{ capKey: null, polygons: [polygon(1)] }]);
    await caps.settled();

    expect(uploads).toEqual([{ key: undefined, ids: [1] }]);
    expect(notices).toEqual([
      "La surface coupée d’un élément n’est pas remplie : sa géométrie n’est plus en mémoire.",
    ]);
  });

  it("reports a failed computation instead of keeping stale caps", async () => {
    const { caps, notices, renderer, requests } = createHarness();
    caps.sync([horizontalPlane(1)], everythingShown);
    await vi.waitUntil(() => requests.length === 1);
    requests[0]!.fail();
    await caps.settled();

    expect(notices).toEqual([
      "Les surfaces coupées n’ont pas pu être calculées.",
    ]);
    expect(renderer.clearSection2DOverlay).toHaveBeenCalledOnce();
  });
});
