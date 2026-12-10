import {
  decodeDataModel,
  type DataModel,
  type MeshData,
} from "@ifc-lite/server-client";
import {
  ifcStreamBatchBases,
  ifcStreamFrameHeader,
  ifcStreamHeader,
  type IfcStreamFrameKind,
} from "@mnemo/contracts/ifc-stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  IfcModelCache,
  IfcModelCacheEntry,
  IfcServerRecording,
} from "./ifc-model-cache";
import { createIfcServerGeometryClient } from "./server-geometry";

vi.mock("@ifc-lite/server-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ifc-lite/server-client")>()),
  decodeDataModel: vi.fn(async () => ({}) as DataModel),
  // Each test batch holds the express IDs of its meshes.
  decodeParquetGeometry: vi.fn(async (bytes: ArrayBuffer) => meshesOf(bytes)),
  decodeCrossBatchShapes: vi.fn(async (bytes: ArrayBuffer) => ({
    meshes: meshesOf(bytes),
    shapes: [],
  })),
}));

const meshesOf = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map(
    (expressId) => ({ express_id: expressId }) as MeshData,
  );

/** A batch of the stored processing: where its rows start, then its Parquet bytes. */
const storedBatch = (
  ...expressIds: number[]
): [IfcStreamFrameKind, Uint8Array] => [
  "batch",
  new Uint8Array([
    ...ifcStreamBatchBases({ vertexBase: 0, indexBase: 0 }),
    ...expressIds,
  ]),
];

const streamBody = [
  'data: {"type":"start","cache_key":"test-cache"}',
  'data: {"type":"complete","stats":{},"metadata":{}}',
  "",
].join("\n\n");

function geometryResponse() {
  return new Response(streamBody, {
    headers: { "x-mnemo-max-express-id": "200000000" },
  });
}

/** A server that keeps no processing of the model: it only parses it live. */
function stubLiveServer(
  live: (...request: Parameters<typeof fetch>) => unknown,
) {
  vi.stubGlobal("fetch", async (...request: Parameters<typeof fetch>) =>
    String(request[0]).endsWith("/artifact")
      ? new Response(null, { status: 404 })
      : live(...request),
  );
}

/** The processing the server keeps, as its artifact route answers a slice. */
function artifactRoute(
  frames: Array<[IfcStreamFrameKind, Uint8Array]>,
  version = '"v1"',
) {
  const parts: Uint8Array[] = [ifcStreamHeader()];
  for (const [kind, payload] of frames)
    parts.push(ifcStreamFrameHeader(kind, payload.byteLength), payload);
  const artifact = new Blob(parts as BlobPart[]);
  return (init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if ((headers.get("if-match") ?? version) !== version)
      return new Response(null, { status: 412 });
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(headers.get("range")!)!;
    const last = Math.min(Number(end), artifact.size - 1);
    return new Response(artifact.slice(Number(start), last + 1), {
      status: 206,
      headers: {
        "content-range": `bytes ${start}-${last}/${artifact.size}`,
        etag: version,
      },
    });
  };
}

const sitePlacement = [
  0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 653157.42, 6870852, 0, 1,
];
const summaryFrame = (batchCount: number): [IfcStreamFrameKind, Uint8Array] => [
  "summary",
  new TextEncoder().encode(
    JSON.stringify({
      maxExpressId: 200_000_000,
      cacheKey: "stored-key",
      batchCount,
      stats: { total_meshes: 3 },
      metadata: { entity_count: 3 },
      meshCoordinateSpace: "site_local",
      siteTransform: sitePlacement,
      buildingTransform: null,
    }),
  ),
];

/** Answers by route, recording the routes asked. */
function stubServer(routes: Record<string, (init?: RequestInit) => Response>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const route = url.slice(url.lastIndexOf("/") + 1);
    asked.push(route);
    return routes[route]?.(init) ?? new Response(null, { status: 404 });
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(decodeDataModel).mockClear();
});

/** A model as the fake cache holds it: whole, which the real one never does. */
type StoredModel = IfcServerRecording & { batches: ArrayBuffer[] };

function memoryCache() {
  const recordings = new Map<string, StoredModel>();
  const cache: IfcModelCache = {
    read: async ({ assetId }) => {
      const stored = recordings.get(assetId);
      if (!stored) return null;
      const { batches, ...recording } = stored;
      return {
        ...recording,
        batchCount: batches.length,
        async *batches() {
          yield* batches;
        },
      };
    },
    begin: async ({ assetId }) => {
      const batches: ArrayBuffer[] = [];
      return {
        add: async (batch) => void batches.push(batch),
        commit: async (recording) =>
          void recordings.set(assetId, { ...recording, batches }),
        abandon: async () => undefined,
      };
    },
    remove: async ({ assetId }) => {
      recordings.delete(assetId);
    },
    prune: async () => undefined,
    clear: async () => recordings.clear(),
  };
  return { cache, recordings };
}

const cacheEntry: IfcModelCacheEntry = {
  secret: "c2VjcmV0",
  ownerId: "user-1",
  projectId: "project-1",
  assetId: "asset-1",
};

function batchResponse() {
  const batch = btoa(String.fromCharCode(11, 12));
  return new Response(
    [
      'data: {"type":"start","cache_key":"server-key"}',
      'data: {"type":"progress","processed":0,"total":4}',
      `data: {"type":"batch","batch_number":0,"data":"${batch}"}`,
      'data: {"type":"progress","processed":4,"total":4}',
      'data: {"type":"complete","stats":{"from_cache":false},"metadata":{"entity_count":2}}',
      "",
    ].join("\n\n"),
    { headers: { "x-mnemo-max-express-id": "200000000" } },
  );
}

describe("IFC server geometry client with a stored processing", () => {
  const frames: Array<[IfcStreamFrameKind, Uint8Array]> = [
    summaryFrame(2),
    storedBatch(11, 12),
    storedBatch(13),
    ["dataModel", new Uint8Array([9])],
  ];
  const stored = artifactRoute(frames);

  it("reads the stored processing without asking for a live parse", async () => {
    const asked = stubServer({ artifact: stored });
    const meshes: number[] = [];
    const progress: number[] = [];

    const loaded = await createIfcServerGeometryClient("/api/ifc").stream(
      (batch) => meshes.push(...batch.meshes.map((mesh) => mesh.express_id)),
      undefined,
      (fraction) => progress.push(fraction),
    );

    expect(asked).toEqual(["artifact"]);
    expect(meshes).toEqual([11, 12, 13]);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual(progress.toSorted((a, b) => a - b));
    expect(loaded.maxExpressId).toBe(200_000_000);
    expect(loaded.result).toMatchObject({
      cache_key: "stored-key",
      total_meshes: 3,
      metadata: { entity_count: 3 },
    });
    expect(loaded.site).toEqual({
      placement: sitePlacement,
      verticesInSiteFrame: true,
    });
    expect(
      new Uint8Array(vi.mocked(decodeDataModel).mock.calls[0]![0]),
    ).toEqual(new Uint8Array([9]));
  });

  it("tells the frame of the model before its geometry, from the server and the copy", async () => {
    stubServer({ artifact: stored });
    const { cache } = memoryCache();
    const client = createIfcServerGeometryClient("/api/ifc", {
      cache,
      entry: cacheEntry,
    });
    const read = async () => {
      const order: string[] = [];
      await client.stream(
        () => order.push("batch"),
        undefined,
        undefined,
        ({ site }) =>
          order.push(site?.verticesInSiteFrame ? "site frame" : "other"),
      );
      return order;
    };

    expect((await read())[0]).toBe("site frame");
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    expect((await read())[0]).toBe("site frame");
  });

  it("reads the artifact in slices, whatever they cut through", async () => {
    const asked = stubServer({ artifact: stored });
    const meshes: number[] = [];

    await createIfcServerGeometryClient("/api/ifc", undefined, {
      artifactSliceBytes: 7,
    }).stream((batch) =>
      meshes.push(...batch.meshes.map((mesh) => mesh.express_id)),
    );

    expect(meshes).toEqual([11, 12, 13]);
    expect(asked.length).toBeGreaterThan(3);
    expect(new Set(asked)).toEqual(new Set(["artifact"]));
  });

  it("asks again for a slice that the network dropped", async () => {
    let dropped = false;
    stubServer({
      artifact: (init) => {
        const first = new Headers(init?.headers).get("range") === "bytes=0-6";
        if (first || dropped) return stored(init);
        dropped = true;
        throw new TypeError("network error");
      },
    });
    const meshes: number[] = [];

    await createIfcServerGeometryClient("/api/ifc", undefined, {
      artifactSliceBytes: 7,
    }).stream((batch) =>
      meshes.push(...batch.meshes.map((mesh) => mesh.express_id)),
    );

    expect(dropped).toBe(true);
    expect(meshes).toEqual([11, 12, 13]);
  });

  it("stops when the artifact is replaced while it is read", async () => {
    const replaced = artifactRoute(frames, '"v2"');
    stubServer({
      artifact: (init) =>
        new Headers(init?.headers).has("if-match")
          ? replaced(init)
          : stored(init),
    });

    await expect(
      createIfcServerGeometryClient("/api/ifc", undefined, {
        artifactSliceBytes: 7,
      }).stream(() => undefined),
    ).rejects.toThrow("a changé");
  });

  it("keeps a browser copy of it, replayed without the server", async () => {
    const { cache, recordings } = memoryCache();
    const asked = stubServer({ artifact: stored });
    const target = { cache, entry: cacheEntry };

    await createIfcServerGeometryClient("/api/ifc", target).stream(
      () => undefined,
    );
    await vi.waitFor(() => expect(recordings.has("asset-1")).toBe(true));
    const replayed: number[] = [];
    const reopened = await createIfcServerGeometryClient(
      "/api/ifc",
      target,
    ).stream((batch) =>
      replayed.push(...batch.meshes.map((mesh) => mesh.express_id)),
    );

    expect(asked).toEqual(["artifact"]);
    expect(replayed).toEqual([11, 12, 13]);
    expect(reopened.site?.verticesInSiteFrame).toBe(true);
  });

  it("asks for a live parse when the stored processing cannot be served", async () => {
    const asked = stubServer({
      artifact: () => new Response(null, { status: 502 }),
      stream: batchResponse,
      "data-model": () => new Response(new Uint8Array([9])),
    });

    const loaded = await createIfcServerGeometryClient("/api/ifc").stream(
      () => undefined,
    );

    expect(asked).toEqual(["artifact", "stream", "data-model"]);
    expect(loaded.result.cache_key).toBe("server-key");
  });

  it("fails on a stored processing without its end", async () => {
    stubServer({
      artifact: artifactRoute([storedBatch(11)]),
    });

    await expect(
      createIfcServerGeometryClient("/api/ifc").stream(() => undefined),
    ).rejects.toThrow("incomplet");
  });
});

describe("IFC server geometry client", () => {
  it("waits for a pending data model instead of decoding the 202 response", async () => {
    const responses = [
      geometryResponse(),
      new Response(null, { status: 202 }),
      new Response(new Uint8Array([1, 2, 3])),
    ];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      responses.shift()!,
    );
    stubLiveServer(fetch);

    const loaded = await createIfcServerGeometryClient("/api/ifc").stream(
      () => undefined,
    );

    expect(loaded.result.cache_key).toBe("test-cache");
    expect(fetch.mock.calls).toHaveLength(3);
    expect(fetch.mock.calls[1]?.[0]).toBe("/api/ifc/data-model");
    expect(fetch.mock.calls[2]?.[0]).toBe("/api/ifc/data-model");
  });

  it("reports a missing data model instead of retrying forever", async () => {
    const responses = [geometryResponse(), new Response(null, { status: 404 })];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      responses.shift()!,
    );
    stubLiveServer(fetch);

    await expect(
      createIfcServerGeometryClient("/api/ifc").stream(() => undefined),
    ).rejects.toThrow("HTTP 404");
    expect(fetch.mock.calls).toHaveLength(2);
  });

  it("stops waiting when the model load is cancelled", async () => {
    const controller = new AbortController();
    const responses = [geometryResponse(), new Response(null, { status: 202 })];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      responses.shift()!,
    );
    stubLiveServer(fetch);

    const loading = createIfcServerGeometryClient("/api/ifc").stream(
      () => undefined,
      controller.signal,
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    controller.abort();

    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch.mock.calls).toHaveLength(2);
  });

  it("reopens a model from the browser copy without contacting the server", async () => {
    const { cache, recordings } = memoryCache();
    const responses = [batchResponse(), new Response(new Uint8Array([9]))];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      responses.shift()!,
    );
    stubLiveServer(fetch);
    const target = { cache, entry: cacheEntry };

    const first: number[] = [];
    await createIfcServerGeometryClient("/api/ifc", target).stream((batch) =>
      first.push(...batch.meshes.map((mesh) => mesh.express_id)),
    );
    await vi.waitFor(() => expect(recordings.has("asset-1")).toBe(true));
    const second: number[] = [];
    const reopened = await createIfcServerGeometryClient(
      "/api/ifc",
      target,
    ).stream((batch) =>
      second.push(...batch.meshes.map((mesh) => mesh.express_id)),
    );

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(second).toEqual(first);
    expect(second).toEqual([11, 12]);
    expect(reopened.maxExpressId).toBe(200_000_000);
    expect(reopened.result).toMatchObject({
      cache_key: "server-key",
      total_meshes: 2,
      metadata: { entity_count: 2 },
    });
    expect(
      new Uint8Array(vi.mocked(decodeDataModel).mock.calls[1]![0]),
    ).toEqual(new Uint8Array([9]));
  });

  it("hands the small recorded batches to the scene in groups", async () => {
    const { cache, recordings } = memoryCache();
    recordings.set("asset-1", {
      sharedShapes: false,
      maxExpressId: 200,
      cacheKey: "server-key",
      stats: {} as IfcServerRecording["stats"],
      metadata: {} as IfcServerRecording["metadata"],
      batches: Array.from(
        { length: 100 },
        (_, index) => new Uint8Array([index + 1]).buffer,
      ),
      dataModel: new ArrayBuffer(0),
      site: null,
    });
    stubLiveServer(vi.fn());
    const groups: number[][] = [];

    const loaded = await createIfcServerGeometryClient("/api/ifc", {
      cache,
      entry: cacheEntry,
    }).stream((batch) =>
      groups.push(batch.meshes.map((mesh) => mesh.express_id)),
    );

    expect(groups.length).toBeLessThan(100);
    expect(groups.flat()).toEqual(
      Array.from({ length: 100 }, (_, index) => index + 1),
    );
    expect(loaded.result.total_meshes).toBe(100);
  });

  it("reports the geometry received from the server and from the browser copy", async () => {
    const { cache, recordings } = memoryCache();
    const responses = [batchResponse(), new Response(new Uint8Array([9]))];
    stubLiveServer(vi.fn(async () => responses.shift()!));
    const target = { cache, entry: cacheEntry };
    const streamed: number[] = [];
    await createIfcServerGeometryClient("/api/ifc", target).stream(
      () => undefined,
      undefined,
      (fraction) => streamed.push(fraction),
    );
    await vi.waitFor(() => expect(recordings.has("asset-1")).toBe(true));
    const replayed: number[] = [];
    await createIfcServerGeometryClient("/api/ifc", target).stream(
      () => undefined,
      undefined,
      (fraction) => replayed.push(fraction),
    );

    expect(streamed).toEqual([0, 1]);
    expect(replayed.at(-1)).toBe(1);
  });

  it("drops an unreadable copy so that a retry asks the server", async () => {
    const { cache, recordings } = memoryCache();
    recordings.set("asset-1", {
      sharedShapes: false,
      maxExpressId: 1,
      cacheKey: "server-key",
      stats: {} as IfcServerRecording["stats"],
      metadata: {} as IfcServerRecording["metadata"],
      batches: [],
      dataModel: new ArrayBuffer(0),
      site: null,
    });
    vi.mocked(decodeDataModel).mockRejectedValueOnce(new Error("corrupt"));
    stubLiveServer(vi.fn());

    await expect(
      createIfcServerGeometryClient("/api/ifc", {
        cache,
        entry: cacheEntry,
      }).stream(() => undefined),
    ).rejects.toThrow("corrupt");
    expect(recordings.has("asset-1")).toBe(false);
  });

  it("loads from the server when the browser copy cannot be read", async () => {
    const { cache } = memoryCache();
    cache.read = async () => {
      throw new Error("IndexedDB unavailable");
    };
    const responses = [batchResponse(), new Response(new Uint8Array([9]))];
    stubLiveServer(vi.fn(async () => responses.shift()!));

    const loaded = await createIfcServerGeometryClient("/api/ifc", {
      cache,
      entry: cacheEntry,
    }).stream(() => undefined);

    expect(loaded.result.total_meshes).toBe(2);
  });

  it("keeps the site placement of a site-local bake, from the server and the copy", async () => {
    const site = [
      0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 653157.42, 6870852, 0, 1,
    ];
    const { cache, recordings } = memoryCache();
    const responses = [
      new Response(
        [
          'data: {"type":"start","cache_key":"server-key"}',
          `data: {"type":"complete","stats":{},"metadata":{},"mesh_coordinate_space":"site_local","site_transform":${JSON.stringify(site)}}`,
          "",
        ].join("\n\n"),
        { headers: { "x-mnemo-max-express-id": "200000000" } },
      ),
      new Response(new Uint8Array([9])),
    ];
    stubLiveServer(vi.fn(async () => responses.shift()!));
    const target = { cache, entry: cacheEntry };

    const streamed = await createIfcServerGeometryClient(
      "/api/ifc",
      target,
    ).stream(() => undefined);
    await vi.waitFor(() => expect(recordings.has("asset-1")).toBe(true));
    const replayed = await createIfcServerGeometryClient(
      "/api/ifc",
      target,
    ).stream(() => undefined);

    const expected = { placement: site, verticesInSiteFrame: true };
    expect(streamed.site).toEqual(expected);
    expect(replayed.site).toEqual(expected);
  });

  it("reports the site placement of a bake that keeps the world rotation", async () => {
    const site = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 33.5, 1];
    stubLiveServer(
      vi.fn(
        async () =>
          new Response(
            [
              'data: {"type":"start","cache_key":"server-key"}',
              `data: {"type":"complete","stats":{},"metadata":{},"mesh_coordinate_space":"model_rtc","site_transform":${JSON.stringify(site)}}`,
              "",
            ].join("\n\n"),
            { headers: { "x-mnemo-max-express-id": "200000000" } },
          ),
      ),
    );
    const { site: reported } = await createIfcServerGeometryClient(
      "/api/ifc",
    ).stream(() => undefined);
    expect(reported).toEqual({ placement: site, verticesInSiteFrame: false });
  });

  it("reports no site when an older server omits it", async () => {
    stubLiveServer(vi.fn(async () => geometryResponse()));
    const { site } = await createIfcServerGeometryClient("/api/ifc").stream(
      () => undefined,
    );
    expect(site).toBeNull();
  });

  it("refuses a site-local bake without its site placement", async () => {
    stubLiveServer(
      vi.fn(
        async () =>
          new Response(
            [
              'data: {"type":"start","cache_key":"server-key"}',
              'data: {"type":"complete","stats":{},"metadata":{},"mesh_coordinate_space":"site_local"}',
              "",
            ].join("\n\n"),
            { headers: { "x-mnemo-max-express-id": "200000000" } },
          ),
      ),
    );
    await expect(
      createIfcServerGeometryClient("/api/ifc").stream(() => undefined),
    ).rejects.toThrow("placement du site");
  });
});
