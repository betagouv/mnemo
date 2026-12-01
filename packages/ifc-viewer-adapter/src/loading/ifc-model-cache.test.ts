import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  createIndexedDbModelCache,
  ifcCacheQuotaHeadroomBytes,
  type IfcServerRecording,
} from "./ifc-model-cache";

function recording(bytes: number, cacheKey = "server-key"): IfcServerRecording {
  return {
    maxExpressId: 42,
    cacheKey,
    stats: { from_cache: false } as IfcServerRecording["stats"],
    metadata: { entity_count: 1 } as IfcServerRecording["metadata"],
    batches: [new Uint8Array(bytes).fill(7).buffer],
    dataModel: new Uint8Array([1, 2, 3]).buffer,
  };
}

function setup(availableBytes = Infinity) {
  let clock = 0;
  const environment = {
    indexedDB: new IDBFactory(),
    availableBytes: async () => environment.free,
    now: () => ++clock,
    free: availableBytes,
  };
  return { cache: createIndexedDbModelCache(environment), environment };
}

const entry = (
  assetId: string,
  projectId = "project-1",
  ownerId = "user-1",
) => ({
  ownerId,
  projectId,
  assetId,
});

describe("IFC model cache", () => {
  it("returns the recording the server sent, byte for byte", async () => {
    const { cache } = setup();
    await cache.write(entry("a"), recording(16));

    const read = await cache.read(entry("a"));

    expect(read?.cacheKey).toBe("server-key");
    expect(new Uint8Array(read!.batches[0]!)).toEqual(
      new Uint8Array(16).fill(7),
    );
    expect(new Uint8Array(read!.dataModel)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("keeps one copy per account", async () => {
    const { cache } = setup();
    await cache.write(entry("a"), recording(4));

    await expect(
      cache.read(entry("a", "project-1", "user-2")),
    ).resolves.toBeNull();
  });

  it("evicts the least recently used models to fit a new one", async () => {
    const { cache, environment } = setup();
    await cache.write(entry("old"), recording(100));
    await cache.write(entry("recent"), recording(100));
    await cache.read(entry("old"));
    environment.free = ifcCacheQuotaHeadroomBytes + 50;

    await cache.write(entry("new"), recording(100));

    await expect(cache.read(entry("recent"))).resolves.toBeNull();
    await expect(cache.read(entry("old"))).resolves.not.toBeNull();
    await expect(cache.read(entry("new"))).resolves.not.toBeNull();
  });

  it("skips a model that cannot fit without evicting anything", async () => {
    const { cache, environment } = setup();
    await cache.write(entry("kept"), recording(10));
    environment.free = 0;

    await cache.write(entry("large"), recording(1_000));

    await expect(cache.read(entry("large"))).resolves.toBeNull();
    await expect(cache.read(entry("kept"))).resolves.not.toBeNull();
  });

  it("prunes other accounts and the project's models no longer listed", async () => {
    const { cache } = setup();
    await cache.write(entry("listed"), recording(4));
    await cache.write(entry("deleted"), recording(4));
    await cache.write(entry("elsewhere", "project-2"), recording(4));
    await cache.write(entry("foreign", "project-1", "user-2"), recording(4));

    await cache.prune({ ownerId: "user-1", projectId: "project-1" }, [
      "listed",
    ]);

    await expect(cache.read(entry("listed"))).resolves.not.toBeNull();
    await expect(cache.read(entry("deleted"))).resolves.toBeNull();
    await expect(
      cache.read(entry("elsewhere", "project-2")),
    ).resolves.not.toBeNull();
    await expect(
      cache.read(entry("foreign", "project-1", "user-2")),
    ).resolves.toBeNull();
  });

  it("forgets every model when cleared", async () => {
    const { cache } = setup();
    await cache.write(entry("a"), recording(4));
    await cache.write(entry("b", "project-2"), recording(4));

    await cache.clear();

    await expect(cache.read(entry("a"))).resolves.toBeNull();
    await expect(cache.read(entry("b", "project-2"))).resolves.toBeNull();
  });
});
