import type { MeshData as BrowserMeshData } from "@ifc-lite/geometry";
import {
  decodeDataModel,
  type DataModel,
  type MeshData as ServerMeshData,
  type ParquetStreamResult,
} from "@ifc-lite/server-client";

import {
  withBatchPipeline,
  type GeometryBatch,
} from "./geometry-batch-pipeline";
import type {
  IfcModelCache,
  IfcModelCacheEntry,
  IfcModelCopy,
  IfcModelCopyWriter,
  ServerSite,
} from "./ifc-model-cache";
import { readLiveParse } from "./live-ifc-parse";
import type {
  GeometryLoad,
  Recorded,
  ServerModelFrame,
} from "./server-model-source";
import { readStoredArtifact } from "./stored-ifc-artifact";

export type IfcServerGeometryClient = {
  stream(
    onBatch: (batch: GeometryBatch) => void,
    signal?: AbortSignal,
    /** Share of the geometry delivered so far, from 0 to 1. */
    onProgress?: (fraction: number) => void,
    /**
     * Called before the first batch when the frame of the model is known by
     * then: from a stored processing or a browser copy, never from a live parse.
     */
    onFrame?: (frame: ServerModelFrame) => void,
  ): Promise<{
    result: ParquetStreamResult;
    maxExpressId: number;
    dataModel: DataModel;
    site: ServerSite | null;
  }>;
};

/** Where a client keeps and finds its copy of the model. */
export type IfcServerCacheTarget = {
  cache: IfcModelCache;
  entry: IfcModelCacheEntry;
};

const defaultArtifactSliceBytes = 32 * 1024 ** 2;

/** Decode a stored copy as if the server were sending it again. */
function replay(
  { batchCount, batches, ...recording }: IfcModelCopy,
  { onBatch, signal, onProgress, onFrame }: GeometryLoad,
): Promise<Recorded> {
  onFrame?.(recording);
  return withBatchPipeline(
    onBatch,
    signal,
    async (pipeline) => {
      for await (const bytes of batches())
        await pipeline.push(bytes, recording.sharedShapes);
      return { ...recording, totalMeshes: await pipeline.finish() };
    },
    (consumed) => onProgress?.(consumed / batchCount),
  );
}

async function readCached({ cache, entry }: IfcServerCacheTarget) {
  try {
    return await cache.read(entry);
  } catch {
    return null;
  }
}

/**
 * The IFC bytes stay in S3; the browser receives geometry and the decoded model,
 * from the processing stored beside the original when there is one, from a
 * live parse otherwise. With a cache target, the encoded answers are kept so
 * that reopening the model replays them without contacting the server.
 */
export function createIfcServerGeometryClient(
  baseUrl: string,
  target?: IfcServerCacheTarget,
  { artifactSliceBytes = defaultArtifactSliceBytes } = {},
): IfcServerGeometryClient {
  return {
    async stream(onBatch, signal, onProgress, onFrame) {
      const cached = target ? await readCached(target) : null;
      const copy: { writer: IfcModelCopyWriter | null } = { writer: null };
      const load: GeometryLoad = {
        onBatch,
        signal,
        onProgress,
        onFrame,
        ...(target && !cached
          ? {
              openCopy: async (expectedBytes) => {
                copy.writer = await target.cache
                  .begin(target.entry, expectedBytes)
                  .catch(() => null);
                return copy.writer;
              },
            }
          : {}),
      };
      let recording: Recorded;
      let dataModel: DataModel;
      try {
        recording = cached
          ? await replay(cached, load)
          : ((await readStoredArtifact(
              { baseUrl, sliceBytes: artifactSliceBytes },
              load,
            )) ?? (await readLiveParse(baseUrl, load)));
        dataModel = await decodeDataModel(recording.dataModel);
      } catch (error) {
        void copy.writer?.abandon().catch(() => undefined);
        // An unreadable copy is dropped, so that a retry asks the server again.
        if (cached && target && !signal?.aborted)
          await target.cache.remove(target.entry).catch(() => undefined);
        throw error;
      }
      const { totalMeshes, ...encoded } = recording;
      // Committed only now that the data model decodes.
      void copy.writer?.commit(encoded).catch(() => undefined);
      return {
        result: {
          cache_key: encoded.cacheKey,
          stats: encoded.stats,
          metadata: encoded.metadata,
          total_meshes: totalMeshes,
        },
        maxExpressId: encoded.maxExpressId,
        dataModel,
        site: encoded.site,
      };
    },
  };
}

export function toBrowserMeshData(
  mesh: ServerMeshData,
): BrowserMeshData | null {
  if ((mesh.geometry_class ?? 0) === 2) return null;
  return {
    expressId: mesh.express_id,
    positions: mesh.positions,
    indices: mesh.indices,
    normals: mesh.normals,
    color: mesh.color,
    ifcType: mesh.ifc_type,
    ...(mesh.origin?.some((coordinate) => coordinate !== 0)
      ? { origin: mesh.origin }
      : {}),
    ...(mesh.geometry_class !== undefined
      ? { geometryClass: mesh.geometry_class }
      : {}),
    ...(mesh.geometry_item_id !== undefined
      ? { geometryItemId: mesh.geometry_item_id }
      : {}),
    ...(mesh.material_id !== undefined ? { materialId: mesh.material_id } : {}),
  };
}

export function toBrowserMeshBatch(meshes: readonly ServerMeshData[]) {
  return meshes
    .map(toBrowserMeshData)
    .filter((mesh): mesh is BrowserMeshData => mesh !== null);
}
