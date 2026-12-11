import { readIfcStreamBatch } from "@mnemo/contracts/ifc-stream";

import {
  createParquetGeometryDecoder,
  type ParquetGeometryDecoder,
} from "./parquet-geometry-decoder";
import type { DecodedSharedBatch } from "./shared-shape-batches";
import { nextTask } from "./transfer";

/** Decoded geometry handed to the scene: meshes, and shapes to draw as instances. */
export type GeometryBatch = DecodedSharedBatch;

/** Longest wait before handing the meshes decoded so far to the scene. */
const sliceMs = 16;
/** Batches being decoded ahead of the scene, bounding the memory in flight. */
const decodeAhead = 16;

export type GeometryBatchPipeline = ReturnType<typeof createBatchPipeline>;

/**
 * Decodes the server's batches in order while the main thread uploads them.
 * The server cuts its stream into small batches; the scene receives them in
 * groups, so that it is not left waiting between them.
 */
function createBatchPipeline(
  decoder: ParquetGeometryDecoder,
  onBatch: (batch: GeometryBatch) => void,
  signal?: AbortSignal,
  onGroup?: (consumedBatches: number) => void,
) {
  const decoding: Promise<GeometryBatch>[] = [];
  let consumed = 0;
  let totalMeshes = 0;
  let pending = emptyBatch();
  let sliceStart = performance.now();
  const flush = () => {
    if (pending.meshes.length || pending.occurrences.length) onBatch(pending);
    pending = emptyBatch();
    onGroup?.(consumed);
  };
  const takeOne = async () => {
    const batch = await decoding.shift()!;
    signal?.throwIfAborted();
    consumed += 1;
    totalMeshes += batch.meshes.length + batch.occurrences.length;
    for (const mesh of batch.meshes) pending.meshes.push(mesh);
    for (const template of batch.templates) pending.templates.push(template);
    for (const occurrence of batch.occurrences)
      pending.occurrences.push(occurrence);
    if (performance.now() - sliceStart < sliceMs) return;
    flush();
    // Leave room for rendering and cancellation between groups.
    await nextTask();
    sliceStart = performance.now();
  };
  return {
    /**
     * Queue a batch; waits only when too many are already being decoded.
     * `sharedShapes` tells a batch that builds on the ones before it, written
     * as in the stored processing, from one the server sent to be read alone.
     */
    async push(bytes: ArrayBuffer, sharedShapes: boolean) {
      decoding.push(
        sharedShapes
          ? decoder.decodeShared(sharedShapeBatch(bytes))
          : decoder
              .decode(bytes)
              .then((meshes) => ({ ...emptyBatch(), meshes })),
      );
      while (decoding.length > decodeAhead) await takeOne();
    },
    /** Hand over what is left; the number of meshes and occurrences decoded. */
    async finish() {
      while (decoding.length) await takeOne();
      flush();
      return totalMeshes;
    },
    abandon() {
      // Decodes still queued reject once the decoder is disposed.
      for (const decode of decoding) decode.catch(() => undefined);
    },
  };
}

const emptyBatch = (): GeometryBatch => ({
  meshes: [],
  templates: [],
  occurrences: [],
});

function sharedShapeBatch(bytes: ArrayBuffer) {
  const { parquet, vertexBase, indexBase } = readIfcStreamBatch(
    new Uint8Array(bytes),
  );
  // The decoder takes a buffer of its own.
  return { parquet: parquet.slice().buffer, vertexBase, indexBase };
}

/** Run a load through a pipeline of its own, released whatever the outcome. */
export async function withBatchPipeline<T>(
  onBatch: (batch: GeometryBatch) => void,
  signal: AbortSignal | undefined,
  run: (pipeline: GeometryBatchPipeline) => Promise<T>,
  /** Called as groups reach the scene, with the batches consumed so far. */
  onGroup?: (consumedBatches: number) => void,
) {
  const decoder = createParquetGeometryDecoder();
  const pipeline = createBatchPipeline(decoder, onBatch, signal, onGroup);
  try {
    return await run(pipeline);
  } finally {
    pipeline.abandon();
    decoder.dispose();
  }
}
