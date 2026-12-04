import type { ParquetStreamResult } from "@ifc-lite/server-client";

import {
  openRecording,
  sealRecording,
  type SealedRecording,
} from "./ifc-model-cipher";

/** What the IFC server sent for one model, kept encoded to replay it offline. */
export type ServerSite = {
  /** IfcSite ObjectPlacement, column-major, Z up, metres. */
  placement: number[];
  /** The server baked vertices in the site frame, its rotation removed. */
  verticesInSiteFrame: boolean;
};

export type IfcServerRecording = {
  maxExpressId: number;
  cacheKey: string;
  stats: ParquetStreamResult["stats"];
  metadata: ParquetStreamResult["metadata"];
  /** The IfcSite placement the server reported, if any. */
  site: ServerSite | null;
  /** Parquet geometry batches, in arrival order. */
  batches: ArrayBuffer[];
  dataModel: ArrayBuffer;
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
  read(entry: IfcModelCacheEntry): Promise<IfcServerRecording | null>;
  write(
    entry: IfcModelCacheEntry,
    recording: IfcServerRecording,
  ): Promise<void>;
  remove(entry: IfcModelCacheEntry): Promise<void>;
  /** Drop other accounts' entries, and this project's models no longer listed. */
  prune(
    scope: IfcModelCacheScope,
    keepAssetIds: Iterable<string>,
  ): Promise<void>;
  clear(): Promise<void>;
};

const databaseName = "mnemo-ifc-models";
const databaseVersion = 1;
const entryStore = "entries";
const payloadStore = "payloads";
/** Bump when the recording changes shape or older recordings must be discarded. */
const ifcRecordingFormat = 4;
/** One model never takes the whole origin quota. */
const entryMaxBytes = 1.5 * 1024 ** 3;
/** Free space kept after a write, so that the origin never runs out. */
export const ifcCacheQuotaHeadroomBytes = 128 * 1024 ** 2;

/** Stored beside each copy, in clear: identifiers only, never the secret. */
type EntryRecord = IfcModelCacheScope & {
  assetId: string;
  key: string;
  format: number;
  bytes: number;
  lastUsedAt: number;
};
type PayloadRecord = { key: string; sealed: SealedRecording };

const entryKey = ({ ownerId, assetId }: IfcModelCacheEntry) =>
  `${ownerId}/${assetId}`;

function sealedBytes({ salt, header, dataModel, batches }: SealedRecording) {
  return batches.reduce(
    (total, batch) => total + batch.byteLength,
    salt.byteLength + header.byteLength + dataModel.byteLength,
  );
}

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
  availableBytes,
  now,
}: CacheEnvironment): IfcModelCache {
  let database: Promise<IDBDatabase> | null = null;

  function open() {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore(entryStore, { keyPath: "key" });
        db.createObjectStore(payloadStore, { keyPath: "key" });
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
      [entryStore, payloadStore],
      "readwrite",
    );
    for (const key of keys) {
      transaction.objectStore(entryStore).delete(key);
      transaction.objectStore(payloadStore).delete(key);
    }
    await completion(transaction);
  }

  async function entries() {
    const transaction = (await open()).transaction(entryStore, "readonly");
    return result(
      transaction.objectStore(entryStore).getAll() as IDBRequest<EntryRecord[]>,
    );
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

  return {
    async read(entry) {
      const key = entryKey(entry);
      const transaction = (await open()).transaction(
        [entryStore, payloadStore],
        "readonly",
      );
      const [record, payload] = await Promise.all([
        result(
          transaction.objectStore(entryStore).get(key) as IDBRequest<
            EntryRecord | undefined
          >,
        ),
        result(
          transaction.objectStore(payloadStore).get(key) as IDBRequest<
            PayloadRecord | undefined
          >,
        ),
      ]);
      if (!record && !payload) return null;
      const recording =
        record && payload && record.format === ifcRecordingFormat
          ? await openRecording(entry.secret, entry.assetId, payload.sealed)
              // A renewed or revoked secret leaves the copy unreadable.
              .catch(() => null)
          : null;
      if (!recording) {
        await remove([key]);
        return null;
      }
      const touched = (await open()).transaction(entryStore, "readwrite");
      touched.objectStore(entryStore).put({ ...record, lastUsedAt: now() });
      void completion(touched).catch(() => undefined);
      return recording;
    },

    async write(entry, recording) {
      const key = entryKey(entry);
      const sealed = await sealRecording(
        entry.secret,
        entry.assetId,
        recording,
      );
      const bytes = sealedBytes(sealed);
      if (bytes > entryMaxBytes) return;
      const missing =
        bytes + ifcCacheQuotaHeadroomBytes - (await availableBytes());
      if (missing > 0 && !(await evict(missing, key))) return;
      const transaction = (await open()).transaction(
        [entryStore, payloadStore],
        "readwrite",
      );
      const { ownerId, projectId, assetId } = entry;
      transaction.objectStore(entryStore).put({
        ownerId,
        projectId,
        assetId,
        key,
        format: ifcRecordingFormat,
        bytes,
        lastUsedAt: now(),
      } satisfies EntryRecord);
      transaction
        .objectStore(payloadStore)
        .put({ key, sealed } satisfies PayloadRecord);
      await completion(transaction);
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
    },

    async clear() {
      const transaction = (await open()).transaction(
        [entryStore, payloadStore],
        "readwrite",
      );
      transaction.objectStore(entryStore).clear();
      transaction.objectStore(payloadStore).clear();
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
