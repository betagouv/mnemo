/**
 * The IndexedDB layout of the browser copies of server-processed models: one
 * entry per model, and its copy cut into parts so that neither a write nor a
 * read holds the model whole.
 */
const databaseName = "mnemo-ifc-models";
const databaseVersion = 2;
const entryStore = "entries";
const partStore = "parts";

export const headerPart = 0;
export const dataModelPart = 1;
export const firstBatchPart = 2;

/** Stored beside each copy, in clear: identifiers only, never the secret. */
export type CopyEntryRecord = {
  ownerId: string;
  projectId: string;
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

export type CopyPartRecord = {
  key: string;
  copy: string;
  part: number;
  data: ArrayBuffer;
};

/** A copy by the model it belongs to and its own name. */
export type CopyId = { key: string; copy: string };

export type IfcModelCopyStore = ReturnType<typeof createIfcModelCopyStore>;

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

export function createIfcModelCopyStore(
  indexedDB: IDBFactory,
  keyRange: typeof IDBKeyRange,
) {
  let database: Promise<IDBDatabase> | null = null;
  // Arrays sort after strings and numbers: `[]` closes every key under a prefix.
  const partsOfModel = (key: string) => keyRange.bound([key], [key, []]);
  const partsOfCopy = ({ key, copy }: CopyId) =>
    keyRange.bound([key, copy], [key, copy, []]);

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

  const writeBoth = async () =>
    (await open()).transaction([entryStore, partStore], "readwrite");

  return {
    async entries() {
      const transaction = (await open()).transaction(entryStore, "readonly");
      return result(
        transaction.objectStore(entryStore).getAll() as IDBRequest<
          CopyEntryRecord[]
        >,
      );
    },

    async entry(key: string) {
      const transaction = (await open()).transaction(entryStore, "readonly");
      return result(
        transaction.objectStore(entryStore).get(key) as IDBRequest<
          CopyEntryRecord | undefined
        >,
      );
    },

    async putEntry(record: CopyEntryRecord) {
      const transaction = (await open()).transaction(entryStore, "readwrite");
      transaction.objectStore(entryStore).put(record);
      await completion(transaction);
    },

    async part({ key, copy }: CopyId, part: number) {
      const store = (await open())
        .transaction(partStore, "readonly")
        .objectStore(partStore);
      const record = await result(
        store.get([key, copy, part]) as IDBRequest<CopyPartRecord | undefined>,
      );
      if (!record) throw new Error("Copie locale du modèle IFC incomplète.");
      return record.data;
    },

    async putParts(parts: readonly CopyPartRecord[]) {
      const transaction = (await open()).transaction(partStore, "readwrite");
      for (const part of parts) transaction.objectStore(partStore).put(part);
      await completion(transaction);
    },

    /**
     * Write the last parts of a copy and make it the copy of its model, in one
     * transaction. Rejects when the copy does not hold `partCount` parts by
     * then: another page pruned it while it was being written.
     */
    async commit(
      entry: CopyEntryRecord,
      lastParts: readonly CopyPartRecord[],
      partCount: number,
    ) {
      const { key, copy } = entry;
      const transaction = await writeBoth();
      const parts = transaction.objectStore(partStore);
      for (const part of lastParts) parts.put(part);
      const counted = parts.count(partsOfCopy(entry));
      counted.onsuccess = () => {
        if (counted.result !== partCount) return transaction.abort();
        transaction.objectStore(entryStore).put(entry);
        // The copy this one replaces, if any.
        parts.delete(keyRange.bound([key], [key, copy], false, true));
        parts.delete(keyRange.bound([key, copy, []], [key, []], true));
      };
      await completion(transaction);
    },

    /** Remove models with every copy of them. */
    async removeModels(keys: readonly string[]) {
      if (!keys.length) return;
      const transaction = await writeBoth();
      for (const key of keys) {
        transaction.objectStore(entryStore).delete(key);
        transaction.objectStore(partStore).delete(partsOfModel(key));
      }
      await completion(transaction);
    },

    async removeCopy(id: CopyId) {
      const transaction = (await open()).transaction(partStore, "readwrite");
      transaction.objectStore(partStore).delete(partsOfCopy(id));
      await completion(transaction);
    },

    /** Every copy that has parts, committed or not. */
    async copies() {
      const store = (await open())
        .transaction(partStore, "readonly")
        .objectStore(partStore);
      const copies: CopyId[] = [];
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
    },

    async clear() {
      const transaction = await writeBoth();
      transaction.objectStore(entryStore).clear();
      transaction.objectStore(partStore).clear();
      await completion(transaction);
    },
  };
}
