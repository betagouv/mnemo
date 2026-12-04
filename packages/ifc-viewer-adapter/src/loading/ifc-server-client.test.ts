import {
  decodeDataModel,
  type DataModel,
  type MeshData,
} from "@ifc-lite/server-client";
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
  decodeParquetGeometry: vi.fn(async (bytes: ArrayBuffer) =>
    [...new Uint8Array(bytes)].map(
      (expressId) => ({ express_id: expressId }) as MeshData,
    ),
  ),
}));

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(decodeDataModel).mockClear();
});

function memoryCache() {
  const recordings = new Map<string, IfcServerRecording>();
  const cache: IfcModelCache = {
    read: async ({ assetId }) => recordings.get(assetId) ?? null,
    write: async ({ assetId }, recording) => {
      recordings.set(assetId, recording);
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
    vi.stubGlobal("fetch", fetch);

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
    vi.stubGlobal("fetch", fetch);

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
    vi.stubGlobal("fetch", fetch);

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
    vi.stubGlobal("fetch", fetch);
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
    vi.stubGlobal("fetch", vi.fn());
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
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responses.shift()!),
    );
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
      maxExpressId: 1,
      cacheKey: "server-key",
      stats: {} as IfcServerRecording["stats"],
      metadata: {} as IfcServerRecording["metadata"],
      batches: [],
      dataModel: new ArrayBuffer(0),
      site: null,
    });
    vi.mocked(decodeDataModel).mockRejectedValueOnce(new Error("corrupt"));
    vi.stubGlobal("fetch", vi.fn());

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
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responses.shift()!),
    );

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
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responses.shift()!),
    );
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
    vi.stubGlobal(
      "fetch",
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
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => geometryResponse()),
    );
    const { site } = await createIfcServerGeometryClient("/api/ifc").stream(
      () => undefined,
    );
    expect(site).toBeNull();
  });

  it("refuses a site-local bake without its site placement", async () => {
    vi.stubGlobal(
      "fetch",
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
