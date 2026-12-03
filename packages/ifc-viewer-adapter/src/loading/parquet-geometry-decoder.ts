import {
  decodeParquetGeometry,
  type MeshData as ServerMeshData,
} from "@ifc-lite/server-client";

/** Decodes Parquet geometry batches, in the order they were requested. */
export type ParquetGeometryDecoder = {
  decode(bytes: ArrayBuffer): Promise<ServerMeshData[]>;
  dispose(): void;
};

/** Without meshes, the worker could not decode the batch. */
type WorkerReply = { id: number; meshes?: ServerMeshData[] };
type Request = {
  bytes: ArrayBuffer;
  resolve: (meshes: ServerMeshData[]) => void;
  reject: (error: unknown) => void;
};

/**
 * One worker for one model: decoding runs beside the scene uploads. As soon as
 * the worker fails (to start, to load its WASM or to decode a batch), the
 * batches it held and all later ones are decoded on the main thread instead,
 * which alone decides whether a batch is unreadable.
 */
function createWorkerDecoder(
  createWorker: () => Worker,
): ParquetGeometryDecoder {
  const pending = new Map<number, Request>();
  let nextId = 0;
  let disposed = false;
  let worker: Worker | null = null;

  const decodeInline = ({ bytes, resolve, reject }: Request) =>
    void decodeParquetGeometry(bytes).then(resolve, reject);
  const fallBack = () => {
    worker?.terminate();
    worker = null;
    const requests = [...pending.values()];
    pending.clear();
    for (const request of requests) decodeInline(request);
  };

  try {
    worker = createWorker();
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      const request = pending.get(data.id);
      if (!request) return;
      if (!data.meshes) {
        fallBack();
        return;
      }
      pending.delete(data.id);
      request.resolve(data.meshes);
    };
    worker.onerror = fallBack;
    worker.onmessageerror = fallBack;
  } catch {
    worker = null;
  }

  return {
    decode(bytes) {
      return new Promise((resolve, reject) => {
        if (disposed) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        const request = { bytes, resolve, reject };
        if (!worker) {
          decodeInline(request);
          return;
        }
        const id = nextId++;
        pending.set(id, request);
        // A copy, not a transfer: the bytes stay available for the fallback
        // and for the browser cache.
        worker.postMessage({ id, bytes });
      });
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      worker = null;
      for (const { reject } of pending.values())
        reject(new DOMException("Aborted", "AbortError"));
      pending.clear();
    },
  };
}

/** A worker where the platform has one, the main thread otherwise. */
export function createParquetGeometryDecoder(
  createWorker: () => Worker = () =>
    new Worker(new URL("./parquet-geometry-worker.ts", import.meta.url)),
): ParquetGeometryDecoder {
  return createWorkerDecoder(
    typeof Worker === "undefined"
      ? () => {
          throw new Error("Web Workers indisponibles.");
        }
      : createWorker,
  );
}
