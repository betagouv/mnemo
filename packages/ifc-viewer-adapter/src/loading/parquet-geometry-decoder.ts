import {
  decodeParquetGeometry,
  type MeshData as ServerMeshData,
} from "@ifc-lite/server-client";

import {
  SharedShapeBatchDecoder,
  type DecodedSharedBatch,
  type SharedShapeBatch,
} from "./shared-shape-batches";

/** Decodes Parquet geometry batches, in the order they were requested. */
export type ParquetGeometryDecoder = {
  decode(bytes: ArrayBuffer): Promise<ServerMeshData[]>;
  /**
   * Decode the next batch of a stream whose shapes are shared across batches.
   * Every batch of the model goes through here, in stream order.
   */
  decodeShared(batch: SharedShapeBatch): Promise<DecodedSharedBatch>;
  dispose(): void;
};

/** Without a result, the worker could not decode the batch. */
type WorkerReply = {
  id: number;
  meshes?: ServerMeshData[];
  batch?: DecodedSharedBatch;
};
type Request = { reject: (error: unknown) => void } & (
  | { bytes: ArrayBuffer; resolve: (meshes: ServerMeshData[]) => void }
  | { shared: SharedShapeBatch; resolve: (batch: DecodedSharedBatch) => void }
);

/**
 * One worker for one model: decoding runs beside the scene uploads. As soon as
 * the worker fails (to start, to load its WASM or to decode a batch), the
 * batches it held and all later ones are decoded on the main thread instead,
 * which alone decides whether a batch is unreadable.
 *
 * Batches that share shapes build on the ones before them: the main thread can
 * take over only while the worker has answered none of them.
 */
function createWorkerDecoder(
  createWorker: () => Worker,
): ParquetGeometryDecoder {
  const pending = new Map<number, Request>();
  let nextId = 0;
  let disposed = false;
  let worker: Worker | null = null;
  let sharedAnswered = false;
  let inlineShared: SharedShapeBatchDecoder | null = null;
  let inlineSharedQueue: Promise<unknown> = Promise.resolve();

  const decodeInline = (request: Request) => {
    if ("bytes" in request) {
      void decodeParquetGeometry(request.bytes).then(
        request.resolve,
        request.reject,
      );
      return;
    }
    if (sharedAnswered) {
      request.reject(
        new Error(
          "Le décodage de la géométrie IFC s'est interrompu. Réessayez le chargement.",
        ),
      );
      return;
    }
    // Inside the chain: a decoder that cannot be built fails the batch too.
    inlineSharedQueue = inlineSharedQueue
      .then(() =>
        (inlineShared ??= new SharedShapeBatchDecoder()).decode(request.shared),
      )
      .then(request.resolve, request.reject);
  };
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
      if ("bytes" in request && data.meshes) {
        pending.delete(data.id);
        request.resolve(data.meshes);
      } else if ("shared" in request && data.batch) {
        pending.delete(data.id);
        sharedAnswered = true;
        request.resolve(data.batch);
      } else fallBack();
    };
    worker.onerror = fallBack;
    worker.onmessageerror = fallBack;
  } catch {
    worker = null;
  }

  function request<Result>(
    message: { bytes: ArrayBuffer } | { shared: SharedShapeBatch },
  ) {
    return new Promise<Result>((resolve, reject) => {
      if (disposed) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const entry = { ...message, resolve, reject } as Request;
      if (!worker) {
        decodeInline(entry);
        return;
      }
      const id = nextId++;
      pending.set(id, entry);
      // A copy, not a transfer: the bytes stay available for the fallback
      // and for the browser cache.
      worker.postMessage({ id, ...message });
    });
  }

  return {
    decode: (bytes) => request({ bytes }),
    decodeShared: (shared) => request({ shared }),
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
