import type { ParquetStreamResult } from "@ifc-lite/server-client";

import { createCopyCipher } from "./ifc-model-cipher";

export type ServerSite = {
  /** IfcSite ObjectPlacement, column-major, Z up, metres. */
  placement: number[];
  /** The server baked vertices in the site frame, its rotation removed. */
  verticesInSiteFrame: boolean;
};

/** What the IFC server sent for one model, beside its geometry batches. */
export type IfcServerRecording = {
  maxExpressId: number;
  cacheKey: string;
  stats: ParquetStreamResult["stats"];
  metadata: ParquetStreamResult["metadata"];
  /** The IfcSite placement the server reported, if any. */
  site: ServerSite | null;
  /**
   * Whether the batches share shapes, as the stored processing writes them:
   * each then starts with where its rows begin and is read after the others.
   */
  sharedShapes: boolean;
  dataModel: ArrayBuffer;
};

/** A stored model, kept encoded to replay it offline. */
export type IfcModelCopy = IfcServerRecording & {
  batchCount: number;
  /** Parquet geometry batches in arrival order, read one at a time. */
  batches(): AsyncIterable<ArrayBuffer>;
};

/**
 * A copy written while the model loads, one batch at a time, so that the
 * model is never held whole in memory. It becomes readable once committed.
 */
export type IfcModelCopyWriter = {
  /** Never rejects: a batch that cannot be stored only gives up the copy. */
  add(batch: ArrayBuffer): Promise<void>;
  commit(recording: IfcServerRecording): Promise<void>;
  abandon(): Promise<void>;
};

/** Whose copies a cache entry belongs to. */
export type IfcModelCacheScope = { ownerId: string; projectId: string };
/**
 * A scope with the member's secret, delivered by the server for the project.
 * Copies are encrypted with it, and it is never stored in the browser.
 */
export type IfcModelCacheAccess = IfcModelCacheScope & { secret: string };
export type IfcModelCacheEntry = IfcModelCacheAccess & { assetId: string };

export type IfcModelCache = {
  read(entry: IfcModelCacheEntry): Promise<IfcModelCopy | null>;
  /**
   * Start a copy, or null when the model cannot fit. `expectedBytes` is the
   * size of the model when the server announces it.
   */
  begin(
    entry: IfcModelCacheEntry,
    expectedBytes?: number,
  ): Promise<IfcModelCopyWriter | null>;
  remove(entry: IfcModelCacheEntry): Promise<void>;
  /** Drop other accounts' entries, and this project's models no longer listed. */
  prune(
    scope: IfcModelCacheScope,
    keepAssetIds: Iterable<string>,
  ): Promise<void>;
  clear(): Promise<void>;
};

const databaseName = "mnemo-ifc-models";
const databaseVersion = 2;
const entryStore = "entries";
const partStore = "parts";
/** Bump when the recording changes shape or older recordings must be discarded. */
const ifcRecordingFormat = 6;
/** Free space kept after a write, so that the origin never runs out. */
export const ifcCacheQuotaHeadroomBytes = 128 * 1024 ** 2;

const headerPart = 0;
const dataModelPart = 1;
const firstBatchPart = 2;

/** Stored beside each copy, in clear: identifiers only, never the secret. */
type EntryRecord = IfcModelCacheScope & {
  assetId: string;
  key: string;
  /** Names the parts of this copy; a rewrite of the model gets another. */
  copy: string;
  salt: ArrayBuffer;
  batchCount: number;
  format: number;
  bytes: number;
  lastUsedAt: number;
};
type PartRecord = {
  key: string;
  copy: string;
  part: number;
  data: ArrayBuffer;
};
type RecordingHeader = Omit<IfcServerRecording, "dataModel">;

const entryKey = ({ ownerId, assetId }: IfcModelCacheEntry) =>
  `${ownerId}/${assetId}`;

function completion(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

type CacheEnvironment = {
  indexedDB: IDBFactory;
  keyRange: typeof IDBKeyRange;
  /** Free bytes left in the origin quota; Infinity when unknown. */
  availableBytes: () => Promise<number>;
  now: () => number;
};

async function availableQuotaBytes() {
  try {
    const { quota, usage } = (await navigator.storage?.estimate?.()) ?? {};
    if (typeof quota === "number" && typeof usage === "number")
      return Math.max(0, quota - usage);
  } catch {
    // The quota guard is best effort; the write itself still fails cleanly.
  }
  return Infinity;
}

/** Keep the server's answers in IndexedDB so a model reopens without network. */
export function createIndexedDbModelCache({
  indexedDB,
  keyRange,
  availableBytes,
  now,
}: CacheEnvironment): IfcModelCache {
  let database: Promise<IDBDatabase> | null = null;
  // Arrays sort after strings and numbers: `[]` closes every key under a prefix.
  const partsOfModel = (key: string) => keyRange.bound([key], [key, []]);
  const partsOfCopy = (key: string, copy: string) =>
    keyRange.bound([key, copy], [key, copy, []]);
  /** Copies this page is writing, which a prune must leave alone. */
  const writing = new Set<string>();

  function open() {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        // Copies are a cache: an older layout is discarded, not migrated.
        for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
        db.createObjectStore(entryStore, { keyPath: "key" });
        db.createObjectStore(partStore, { keyPath: ["key", "copy", "part"] });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      database = null;
      throw error;
    });
    return database;
  }

  async function remove(keys: readonly string[]) {
    if (!keys.length) return;
    const transaction = (await open()).transaction(
      [entryStore, partStore],
      "readwrite",
    );
    for (const key of keys) {
      transaction.objectStore(entryStore).delete(key);
      transaction.objectStore(partStore).delete(partsOfModel(key));
    }
    await completion(transaction);
  }

  async function removeCopy(key: string, copy: string) {
    const transaction = (await open()).transaction(partStore, "readwrite");
    transaction.objectStore(partStore).delete(partsOfCopy(key, copy));
    await completion(transaction);
  }

  async function entries() {
    const transaction = (await open()).transaction(entryStore, "readonly");
    return result(
      transaction.objectStore(entryStore).getAll() as IDBRequest<EntryRecord[]>,
    );
  }

  /** Every copy that has parts, committed or not. */
  async function storedCopies() {
    const store = (await open())
      .transaction(partStore, "readonly")
      .objectStore(partStore);
    const copies: { key: string; copy: string }[] = [];
    const everyPart = keyRange.lowerBound(-Infinity);
    let range: IDBKeyRange | null = null;
    for (;;) {
      const first = await result(store.getKey(range ?? everyPart));
      if (first === undefined) return copies;
      const [key, copy] = first as [string, string, number];
      copies.push({ key, copy });
      // Jump over the other parts of this copy.
      range = keyRange.lowerBound([key, copy, []], true);
    }
  }

  /** Parts left by a load that never finished, in this page or another. */
  async function removeUnfinishedCopies() {
    const committed = new Set(
      (await entries()).map(({ key, copy }) => `${key}/${copy}`),
    );
    for (const { key, copy } of await storedCopies()) {
      const id = `${key}/${copy}`;
      if (!committed.has(id) && !writing.has(id)) await removeCopy(key, copy);
    }
  }

  /** Evict the least recently used entries, or nothing if that cannot free enough. */
  async function evict(bytes: number, keep: string) {
    const victims: string[] = [];
    let freed = 0;
    const byUse = (await entries()).toSorted(
      (a, b) => a.lastUsedAt - b.lastUsedAt,
    );
    for (const entry of byUse) {
      if (freed >= bytes) break;
      if (entry.key === keep) continue;
      victims.push(entry.key);
      freed += entry.bytes;
    }
    if (freed < bytes) return false;
    await remove(victims);
    return true;
  }

  async function readPart(key: string, copy: string, part: number) {
    const store = (await open())
      .transaction(partStore, "readonly")
      .objectStore(partStore);
    const record = await result(
      store.get([key, copy, part]) as IDBRequest<PartRecord | undefined>,
    );
    if (!record) throw new Error("Copie locale du modèle IFC incomplète.");
    return record.data;
  }

  return {
    async read(entry) {
      const key = entryKey(entry);
      const record = await result(
        (await open())
          .transaction(entryStore, "readonly")
          .objectStore(entryStore)
          .get(key) as IDBRequest<EntryRecord | undefined>,
      );
      if (!record) return null;
      const { copy, batchCount } = record;
      const opened =
        record.format === ifcRecordingFormat
          ? await (async () => {
              const cipher = await createCopyCipher(
                entry.secret,
                entry.assetId,
                record.salt,
              );
              const header = JSON.parse(
                new TextDecoder().decode(
                  await cipher.open(
                    headerPart,
                    await readPart(key, copy, headerPart),
                  ),
                ),
              ) as RecordingHeader;
              const dataModel = await cipher.open(
                dataModelPart,
                await readPart(key, copy, dataModelPart),
              );
              return { cipher, header, dataModel };
            })()
              // A renewed or revoked secret leaves the copy unreadable.
              .catch(() => null)
          : null;
      if (!opened) {
        await remove([key]);
        return null;
      }
      const touched = (await open()).transaction(entryStore, "readwrite");
      touched.objectStore(entryStore).put({ ...record, lastUsedAt: now() });
      void completion(touched).catch(() => undefined);
      const { cipher, header, dataModel } = opened;
      return {
        ...header,
        dataModel,
        batchCount,
        async *batches() {
          for (let index = 0; index < batchCount; index += 1) {
            const part = firstBatchPart + index;
            yield await cipher.open(part, await readPart(key, copy, part));
          }
        },
      };
    },

    async begin(entry, expectedBytes) {
      const key = entryKey(entry);
      if (expectedBytes !== undefined) {
        const missing =
          expectedBytes + ifcCacheQuotaHeadroomBytes - (await availableBytes());
        if (missing > 0 && !(await evict(missing, key))) return null;
      }
      const cipher = await createCopyCipher(entry.secret, entry.assetId);
      const copy = crypto.randomUUID();
      const id = `${key}/${copy}`;
      writing.add(id);
      let batchCount = 0;
      let bytes = 0;
      let givenUp = false;
      /** Parts are stored in order, one at a time. */
      let stored = Promise.resolve();

      async function giveUp() {
        givenUp = true;
        writing.delete(id);
        await removeCopy(key, copy).catch(() => undefined);
      }

      async function putParts(
        parts: { part: number; plain: BufferSource }[],
        finish?: (transaction: IDBTransaction) => void,
      ) {
        const sealed = await Promise.all(
          parts.map(async ({ part, plain }) => ({
            key,
            copy,
            part,
            data: await cipher.seal(part, plain),
          })),
        );
        const transaction = (await open()).transaction(
          [entryStore, partStore],
          "readwrite",
        );
        for (const record of sealed) {
          transaction.objectStore(partStore).put(record satisfies PartRecord);
          bytes += record.data.byteLength;
        }
        finish?.(transaction);
        await completion(transaction);
      }

      return {
        add(batch) {
          const part = firstBatchPart + batchCount;
          batchCount += 1;
          stored = stored.then(async () => {
            if (givenUp) return;
            try {
              // The size of a live parse is unknown until its last batch.
              if ((await availableBytes()) < ifcCacheQuotaHeadroomBytes)
                return await giveUp();
              await putParts([{ part, plain: batch }]);
            } catch {
              await giveUp();
            }
          });
          return stored;
        },

        async commit({ dataModel, ...header }) {
          await stored;
          if (givenUp) return;
          try {
            await putParts(
              [
                {
                  part: headerPart,
                  plain: new TextEncoder().encode(JSON.stringify(header)),
                },
                { part: dataModelPart, plain: dataModel },
              ],
              (transaction) => {
                const parts = transaction.objectStore(partStore);
                const counted = parts.count(partsOfCopy(key, copy));
                counted.onsuccess = () => {
                  // Another page pruned this copy while it was being written.
                  if (counted.result !== firstBatchPart + batchCount)
                    return transaction.abort();
                  const { ownerId, projectId, assetId } = entry;
                  transaction.objectStore(entryStore).put({
                    ownerId,
                    projectId,
                    assetId,
                    key,
                    copy,
                    salt: cipher.salt,
                    batchCount,
                    format: ifcRecordingFormat,
                    bytes,
                    lastUsedAt: now(),
                  } satisfies EntryRecord);
                  // The copy this one replaces, if any.
                  parts.delete(keyRange.bound([key], [key, copy], false, true));
                  parts.delete(
                    keyRange.bound([key, copy, []], [key, []], true),
                  );
                };
              },
            );
            writing.delete(id);
          } catch {
            await giveUp();
          }
        },

        async abandon() {
          givenUp = true;
          await stored;
          await giveUp();
        },
      };
    },

    remove: (entry) => remove([entryKey(entry)]),

    async prune({ ownerId, projectId }, keepAssetIds) {
      const keep = new Set(keepAssetIds);
      await remove(
        (await entries())
          .filter(
            (entry) =>
              entry.ownerId !== ownerId ||
              entry.format !== ifcRecordingFormat ||
              (entry.projectId === projectId && !keep.has(entry.assetId)),
          )
          .map((entry) => entry.key),
      );
      await removeUnfinishedCopies();
    },

    async clear() {
      const transaction = (await open()).transaction(
        [entryStore, partStore],
        "readwrite",
      );
      transaction.objectStore(entryStore).clear();
      transaction.objectStore(partStore).clear();
      await completion(transaction);
    },
  };
}

let browserCache: IfcModelCache | null | undefined;

/** The page's model cache, or null where IndexedDB is unavailable. */
export function browserIfcModelCache() {
  if (browserCache === undefined)
    browserCache =
      typeof indexedDB === "undefined"
        ? null
        : createIndexedDbModelCache({
            indexedDB,
            keyRange: IDBKeyRange,
            availableBytes: availableQuotaBytes,
            now: Date.now,
          });
  return browserCache;
}

/** Remove every cached model, for example when the user signs out. */
export async function clearIfcModelCache() {
  await browserIfcModelCache()
    ?.clear()
    .catch(() => undefined);
}

/** Keep only the models this account can still open in this project. */
export async function pruneIfcModelCache(
  scope: IfcModelCacheScope,
  keepAssetIds: Iterable<string>,
) {
  await browserIfcModelCache()
    ?.prune(scope, keepAssetIds)
    .catch(() => undefined);
}
