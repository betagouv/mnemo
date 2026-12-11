import type { ParquetStreamResult } from "@ifc-lite/server-client";

import type {
  GeometryBatch,
  GeometryBatchPipeline,
} from "./geometry-batch-pipeline";
import type {
  IfcModelCopyWriter,
  IfcServerRecording,
  ServerSite,
} from "./ifc-model-cache";

/** What tells where the server wrote the vertices of a model. */
export type ServerModelFrame = {
  metadata: ParquetStreamResult["metadata"];
  site: ServerSite | null;
};

/**
 * Starts the browser copy of the model being fetched, given its size when the
 * server announces it. Null when the copy cannot be kept.
 */
export type OpenCopy = (
  expectedBytes?: number,
) => Promise<IfcModelCopyWriter | null>;

/** What a source of a model is given to deliver its geometry. */
export type GeometryLoad = {
  onBatch: (batch: GeometryBatch) => void;
  signal?: AbortSignal;
  /** Share of the geometry delivered so far, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Called before the first batch by a source that knows the frame by then. */
  onFrame?: (frame: ServerModelFrame) => void;
  /** Absent when no copy of the model is to be kept. */
  openCopy?: OpenCopy;
};

/** What a source delivered, beside the batches it handed to the scene. */
export type Recorded = IfcServerRecording & { totalMeshes: number };

/** Hand a batch to the scene and to the copy; neither holds the model whole. */
export async function pushAndKeep(
  pipeline: GeometryBatchPipeline,
  copy: IfcModelCopyWriter | null | undefined,
  bytes: ArrayBuffer,
  sharedShapes: boolean,
) {
  await Promise.all([pipeline.push(bytes, sharedShapes), copy?.add(bytes)]);
}

/**
 * The server bakes `site_local` vertices without the IfcSite rotation; its
 * placement is the only way to restore it. Other bakes report it for its height.
 */
export function readSite(event: {
  mesh_coordinate_space?: string;
  site_transform?: unknown;
}): ServerSite | null {
  const verticesInSiteFrame = event.mesh_coordinate_space === "site_local";
  if (isPlacementMatrix(event.site_transform))
    return { placement: event.site_transform, verticesInSiteFrame };
  if (verticesInSiteFrame)
    throw new Error("Le serveur IFC n'a pas fourni le placement du site.");
  return null;
}

const isPlacementMatrix = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length === 16 &&
  value.every((entry) => typeof entry === "number" && Number.isFinite(entry));

const retryDelayMs = 1_000;

/** Resolves after a short pause, or rejects as soon as the load is aborted. */
export function waitBeforeRetry(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, retryDelayMs);
    function abort() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}
