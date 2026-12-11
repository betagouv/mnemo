import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  createIndexedDbModelCache,
  ifcCacheQuotaHeadroomBytes,
  type IfcModelCache,
  type IfcModelCacheEntry,
  type IfcModelCopy,
  type IfcServerRecording,
} from "./ifc-model-cache";

const recording: IfcServerRecording = {
  maxExpressId: 42,
  cacheKey: "server-key",
  stats: { from_cache: false } as IfcServerRecording["stats"],
  metadata: { entity_count: 1 } as IfcServerRecording["metadata"],
  dataModel: new Uint8Array([1, 2, 3]).buffer,
  site: null,
  sharedShapes: true,
};

const batchOf = (bytes: number, value = 7) =>
  new Uint8Array(bytes).fill(value).buffer;

/** Store a model of one batch, announcing its size as the server does. */
async function write(
  cache: IfcModelCache,
  entry: IfcModelCacheEntry,
  bytes: number,
) {
  const writer = await cache.begin(entry, bytes);
  await writer?.add(batchOf(bytes));
  await writer?.commit(recording);
}

async function batchesOf(copy: IfcModelCopy | null) {
  const batches: number[][] = [];
  for await (const batch of copy!.batches())
    batches.push([...new Uint8Array(batch)]);
  return batches;
}

function setup(availableBytes = Infinity) {
  let clock = 0;
  const environment = {
    indexedDB: new IDBFactory(),
    keyRange: IDBKeyRange,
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
        ["entries", "parts"],
        "readonly",
      );
      const entries = transaction.objectStore("entries").getAll();
      const payloads = transaction.objectStore("parts").getAll();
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
    await write(cache, entry("a"), 64);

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
    await write(cache, entry("a"), 16);

    await expect(
      cache.read({ ...entry("a"), secret: renewedSecret }),
    ).resolves.toBeNull();
    await expect(cache.read(entry("a"))).resolves.toBeNull();
  });

  it("returns the recording the server sent, byte for byte", async () => {
    const { cache } = setup();
    await write(cache, entry("a"), 16);

    const read = await cache.read(entry("a"));

    expect(read?.cacheKey).toBe("server-key");
    expect(await batchesOf(read)).toEqual([Array(16).fill(7)]);
    expect(new Uint8Array(read!.dataModel)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("returns the batches in the order they were stored", async () => {
    const { cache } = setup();
    const writer = await cache.begin(entry("a"));
    for (const value of [1, 2, 3]) void writer!.add(batchOf(2, value));
    await writer!.commit(recording);

    const read = await cache.read(entry("a"));

    expect(read?.batchCount).toBe(3);
    expect(await batchesOf(read)).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it("keeps a copy unreadable until it is committed", async () => {
    const { cache } = setup();
    const writer = await cache.begin(entry("a"));
    await writer!.add(batchOf(4));

    await expect(cache.read(entry("a"))).resolves.toBeNull();
  });

  it("leaves nothing of an abandoned copy", async () => {
    const { cache, environment } = setup();
    const writer = await cache.begin(entry("a"));
    await writer!.add(batchOf(4));

    await writer!.abandon();

    await expect(storedRecords(environment.indexedDB)).resolves.toEqual([]);
  });

  it("replaces the previous copy of a model", async () => {
    const { cache, environment } = setup();
    await write(cache, entry("a"), 4);

    await write(cache, entry("a"), 8);

    expect(await batchesOf(await cache.read(entry("a")))).toEqual([
      Array(8).fill(7),
    ]);
    // One entry, and the header, data model and batch of the new copy only.
    await expect(storedRecords(environment.indexedDB)).resolves.toHaveLength(4);
  });

  it("gives up a copy when the space runs out while it is written", async () => {
    const { cache, environment } = setup();
    const writer = await cache.begin(entry("a"));
    await writer!.add(batchOf(4));
    environment.free = 0;

    await writer!.add(batchOf(4));
    await writer!.commit(recording);

    await expect(cache.read(entry("a"))).resolves.toBeNull();
    await expect(storedRecords(environment.indexedDB)).resolves.toEqual([]);
  });

  it("removes what an unfinished load left, when pruning", async () => {
    const { cache, environment } = setup();
    const otherPage = createIndexedDbModelCache(environment);
    const unfinished = await otherPage.begin(entry("a"));
    await unfinished!.add(batchOf(4));
    await write(cache, entry("b"), 4);

    await cache.prune({ ownerId: "user-1", projectId: "project-1" }, [
      "a",
      "b",
    ]);
    await unfinished!.commit(recording);

    await expect(cache.read(entry("a"))).resolves.toBeNull();
    await expect(cache.read(entry("b"))).resolves.not.toBeNull();
  });

  it("does not prune the copy it is writing", async () => {
    const { cache } = setup();
    const writer = await cache.begin(entry("a"));
    await writer!.add(batchOf(4));

    await cache.prune({ ownerId: "user-1", projectId: "project-1" }, ["a"]);
    await writer!.commit(recording);

    await expect(cache.read(entry("a"))).resolves.not.toBeNull();
  });

  it("keeps one copy per account", async () => {
    const { cache } = setup();
    await write(cache, entry("a"), 4);

    await expect(
      cache.read(entry("a", "project-1", "user-2")),
    ).resolves.toBeNull();
  });

  it("evicts the least recently used models to fit a new one", async () => {
    const { cache, environment } = setup();
    await write(cache, entry("old"), 100);
    await write(cache, entry("recent"), 100);
    await cache.read(entry("old"));
    environment.free = ifcCacheQuotaHeadroomBytes + 50;

    await write(cache, entry("new"), 100);

    await expect(cache.read(entry("recent"))).resolves.toBeNull();
    await expect(cache.read(entry("old"))).resolves.not.toBeNull();
    await expect(cache.read(entry("new"))).resolves.not.toBeNull();
  });

  it("skips a model that cannot fit without evicting anything", async () => {
    const { cache, environment } = setup();
    await write(cache, entry("kept"), 10);
    environment.free = 0;

    await write(cache, entry("large"), 1_000);

    await expect(cache.read(entry("large"))).resolves.toBeNull();
    await expect(cache.read(entry("kept"))).resolves.not.toBeNull();
  });

  it("prunes other accounts and the project's models no longer listed", async () => {
    const { cache } = setup();
    await write(cache, entry("listed"), 4);
    await write(cache, entry("deleted"), 4);
    await write(cache, entry("elsewhere", "project-2"), 4);
    await write(cache, entry("foreign", "project-1", "user-2"), 4);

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
    await write(cache, entry("a"), 4);
    await write(cache, entry("b", "project-2"), 4);

    await cache.clear();

    await expect(cache.read(entry("a"))).resolves.toBeNull();
    await expect(cache.read(entry("b", "project-2"))).resolves.toBeNull();
  });
});
