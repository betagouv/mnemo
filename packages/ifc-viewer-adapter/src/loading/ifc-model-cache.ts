import type { ParquetStreamResult } from "@ifc-lite/server-client";

import { createCopyCipher } from "./ifc-model-cipher";
import {
  createIfcModelCopyStore,
  dataModelPart,
  firstBatchPart,
  headerPart,
  type CopyEntryRecord,
  type CopyId,
  type IfcModelCopyStore,
} from "./ifc-model-copy-store";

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

/** Bump when the recording changes shape or older recordings must be discarded. */
const ifcRecordingFormat = 6;
/** Free space kept after a write, so that the origin never runs out. */
export const ifcCacheQuotaHeadroomBytes = 128 * 1024 ** 2;

type RecordingHeader = Omit<IfcServerRecording, "dataModel">;

const entryKey = ({ ownerId, assetId }: IfcModelCacheEntry) =>
  `${ownerId}/${assetId}`;
const copyName = ({ key, copy }: CopyId) => `${key}/${copy}`;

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

/** Decrypt what opens a copy; its batches are then read one at a time. */
async function openCopy(
  store: IfcModelCopyStore,
  entry: IfcModelCacheEntry,
  record: CopyEntryRecord,
): Promise<IfcModelCopy> {
  const cipher = await createCopyCipher(
    entry.secret,
    entry.assetId,
    record.salt,
  );
  const open = async (part: number) =>
    cipher.open(part, await store.part(record, part));
  const header = JSON.parse(
    new TextDecoder().decode(await open(headerPart)),
  ) as RecordingHeader;
  const { batchCount } = record;
  return {
    ...header,
    dataModel: await open(dataModelPart),
    batchCount,
    async *batches() {
      for (let index = 0; index < batchCount; index += 1)
        yield await open(firstBatchPart + index);
    },
  };
}

/**
 * Write a copy part by part, in order. `release` is called once the copy is
 * committed or given up.
 */
function createCopyWriter(
  store: IfcModelCopyStore,
  entry: IfcModelCacheEntry,
  cipher: Awaited<ReturnType<typeof createCopyCipher>>,
  id: CopyId,
  { availableBytes, now }: Pick<CacheEnvironment, "availableBytes" | "now">,
  release: () => void,
): IfcModelCopyWriter {
  let batchCount = 0;
  let bytes = 0;
  let givenUp = false;
  /** Parts are stored in order, one at a time. */
  let stored = Promise.resolve();

  async function giveUp() {
    givenUp = true;
    release();
    await store.removeCopy(id).catch(() => undefined);
  }

  async function sealed(part: number, plain: BufferSource) {
    const data = await cipher.seal(part, plain);
    bytes += data.byteLength;
    return { ...id, part, data };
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
          await store.putParts([await sealed(part, batch)]);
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
        const lastParts = [
          await sealed(
            headerPart,
            new TextEncoder().encode(JSON.stringify(header)),
          ),
          await sealed(dataModelPart, dataModel),
        ];
        const { ownerId, projectId, assetId } = entry;
        await store.commit(
          {
            ownerId,
            projectId,
            assetId,
            ...id,
            salt: cipher.salt,
            batchCount,
            format: ifcRecordingFormat,
            bytes,
            lastUsedAt: now(),
          },
          lastParts,
          firstBatchPart + batchCount,
        );
        release();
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
}

/** Keep the server's answers in IndexedDB so a model reopens without network. */
export function createIndexedDbModelCache({
  indexedDB,
  keyRange,
  availableBytes,
  now,
}: CacheEnvironment): IfcModelCache {
  const store = createIfcModelCopyStore(indexedDB, keyRange);
  /** Copies this page is writing, which a prune must leave alone. */
  const writing = new Set<string>();

  /** Parts left by a load that never finished, in this page or another. */
  async function removeUnfinishedCopies() {
    const committed = new Set((await store.entries()).map(copyName));
    for (const copy of await store.copies()) {
      const name = copyName(copy);
      if (!committed.has(name) && !writing.has(name))
        await store.removeCopy(copy);
    }
  }

  /** Evict the least recently used entries, or nothing if that cannot free enough. */
  async function evict(bytes: number, keep: string) {
    const victims: string[] = [];
    let freed = 0;
    const byUse = (await store.entries()).toSorted(
      (a, b) => a.lastUsedAt - b.lastUsedAt,
    );
    for (const entry of byUse) {
      if (freed >= bytes) break;
      if (entry.key === keep) continue;
      victims.push(entry.key);
      freed += entry.bytes;
    }
    if (freed < bytes) return false;
    await store.removeModels(victims);
    return true;
  }

  return {
    async read(entry) {
      const record = await store.entry(entryKey(entry));
      if (!record) return null;
      const copy =
        record.format === ifcRecordingFormat
          ? // A renewed or revoked secret leaves the copy unreadable.
            await openCopy(store, entry, record).catch(() => null)
          : null;
      if (!copy) {
        await store.removeModels([record.key]);
        return null;
      }
      void store
        .putEntry({ ...record, lastUsedAt: now() })
        .catch(() => undefined);
      return copy;
    },

    async begin(entry, expectedBytes) {
      const key = entryKey(entry);
      if (expectedBytes !== undefined) {
        const missing =
          expectedBytes + ifcCacheQuotaHeadroomBytes - (await availableBytes());
        if (missing > 0 && !(await evict(missing, key))) return null;
      }
      const cipher = await createCopyCipher(entry.secret, entry.assetId);
      const id = { key, copy: crypto.randomUUID() };
      writing.add(copyName(id));
      return createCopyWriter(
        store,
        entry,
        cipher,
        id,
        { availableBytes, now },
        () => writing.delete(copyName(id)),
      );
    },

    remove: (entry) => store.removeModels([entryKey(entry)]),

    async prune({ ownerId, projectId }, keepAssetIds) {
      const keep = new Set(keepAssetIds);
      await store.removeModels(
        (await store.entries())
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

    clear: () => store.clear(),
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
