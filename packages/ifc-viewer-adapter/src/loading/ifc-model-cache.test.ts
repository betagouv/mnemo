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
    site: null,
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

/** 256-bit secrets, as the server delivers them. */
const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(1)));
const renewedSecret = btoa(String.fromCharCode(...new Uint8Array(32).fill(2)));

const entry = (
  assetId: string,
  projectId = "project-1",
  ownerId = "user-1",
) => ({
  ownerId,
  projectId,
  assetId,
  secret,
});

/** Every record the cache keeps, as stored. */
function storedRecords(indexedDB: IDBFactory) {
  return new Promise<unknown[]>((resolve) => {
    const open = indexedDB.open("mnemo-ifc-models");
    open.onsuccess = () => {
      const transaction = open.result.transaction(
        ["entries", "payloads"],
        "readonly",
      );
      const entries = transaction.objectStore("entries").getAll();
      const payloads = transaction.objectStore("payloads").getAll();
      transaction.oncomplete = () =>
        resolve([...entries.result, ...payloads.result]);
    };
  });
}

const bytesOf = (value: unknown): number[] =>
  value instanceof ArrayBuffer
    ? [...new Uint8Array(value)]
    : Array.isArray(value)
      ? value.flatMap(bytesOf)
      : value && typeof value === "object"
        ? Object.values(value).flatMap(bytesOf)
        : [];

describe("IFC model cache", () => {
  it("stores copies encrypted, and never the secret", async () => {
    const { cache, environment } = setup();
    await cache.write(entry("a"), recording(64));

    const stored = await storedRecords(environment.indexedDB);
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(JSON.stringify(stored)).not.toContain("server-key");
    // The batch was 64 bytes of 7: no stored buffer keeps that run.
    expect(bytesOf(stored).join(",")).not.toContain(
      Array.from({ length: 16 }, () => 7).join(","),
    );
  });

  it("drops a copy that a renewed secret cannot open", async () => {
    const { cache } = setup();
    await cache.write(entry("a"), recording(16));

    await expect(
      cache.read({ ...entry("a"), secret: renewedSecret }),
    ).resolves.toBeNull();
    await expect(cache.read(entry("a"))).resolves.toBeNull();
  });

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
