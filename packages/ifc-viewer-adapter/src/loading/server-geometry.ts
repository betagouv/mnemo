import type { MeshData as BrowserMeshData } from "@ifc-lite/geometry";
import {
  ifcStreamSummarySchema,
  readIfcStreamFrames,
  type IfcStreamSummary,
} from "@mnemo/contracts/ifc-stream";
import {
  decodeDataModel,
  type DataModel,
  type MeshData as ServerMeshData,
  type ParquetBatch,
  type ParquetStreamResult,
} from "@ifc-lite/server-client";
import type {
  IfcModelCache,
  IfcModelCacheEntry,
  IfcServerRecording,
  ServerSite,
} from "./ifc-model-cache";
import {
  createParquetGeometryDecoder,
  type ParquetGeometryDecoder,
} from "./parquet-geometry-decoder";
import { nextTask, readBytes, readChunks, withStallLimit } from "./transfer";

export type IfcServerGeometryClient = {
  stream(
    onBatch: (batch: ParquetBatch) => void,
    signal?: AbortSignal,
    /** Share of the geometry delivered so far, from 0 to 1. */
    onProgress?: (fraction: number) => void,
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

const dataModelRetryMs = 1_000;
const dataModelTimeoutMs = 180_000;

function waitForDataModel(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, dataModelRetryMs);
    function abort() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

async function fetchDataModel(baseUrl: string, signal?: AbortSignal) {
  const deadline = Date.now() + dataModelTimeoutMs;
  while (true) {
    signal?.throwIfAborted();
    const response = await withStallLimit(
      fetch(`${baseUrl}/data-model`, { signal }),
    );
    if (response.status !== 202) {
      if (!response.ok)
        throw new Error(`Les données IFC ont répondu HTTP ${response.status}.`);
      return readBytes(response);
    }
    await response.body?.cancel();
    if (Date.now() >= deadline)
      throw new Error("Le délai de préparation des données IFC est dépassé.");
    await waitForDataModel(signal);
  }
}

/** Longest wait before handing the meshes decoded so far to the scene. */
const sliceMs = 16;
/** Batches being decoded ahead of the scene, bounding the memory in flight. */
const decodeAhead = 16;

/**
 * Decodes the server's batches in order while the main thread uploads them.
 * The server cuts its stream into small batches; the scene receives them in
 * groups, so that it is not left waiting between them.
 */
function createBatchPipeline(
  decoder: ParquetGeometryDecoder,
  onBatch: (batch: ParquetBatch) => void,
  signal?: AbortSignal,
  onGroup?: (consumedBatches: number) => void,
) {
  const decoding: Promise<ServerMeshData[]>[] = [];
  let consumed = 0;
  let totalMeshes = 0;
  let batchNumber = 0;
  let pending: ServerMeshData[] = [];
  let sliceStart = performance.now();
  const flush = () => {
    if (!pending.length) return;
    onBatch({
      meshes: pending,
      batch_number: batchNumber++,
      decode_time_ms: 0,
    });
    pending = [];
    onGroup?.(consumed);
  };
  const takeOne = async () => {
    const meshes = await decoding.shift()!;
    signal?.throwIfAborted();
    consumed += 1;
    totalMeshes += meshes.length;
    for (const mesh of meshes) pending.push(mesh);
    if (performance.now() - sliceStart < sliceMs) return;
    flush();
    // Leave room for rendering and cancellation between groups.
    await nextTask();
    sliceStart = performance.now();
  };
  return {
    /** Queue a batch; waits only when too many are already being decoded. */
    async push(bytes: ArrayBuffer) {
      decoding.push(decoder.decode(bytes));
      while (decoding.length > decodeAhead) await takeOne();
    },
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

async function withPipeline<T>(
  onBatch: (batch: ParquetBatch) => void,
  signal: AbortSignal | undefined,
  run: (pipeline: ReturnType<typeof createBatchPipeline>) => Promise<T>,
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

/** Read the server's stream, decoding its batches beside the scene uploads. */
async function fetchRecording(
  baseUrl: string,
  onBatch: (batch: ParquetBatch) => void,
  keepBatches: boolean,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Recorded> {
  const response = await withStallLimit(
    fetch(`${baseUrl}/stream`, { method: "POST", signal }),
  );
  if (!response.ok || !response.body)
    throw new Error(`Le traitement IFC a répondu HTTP ${response.status}.`);
  const maxExpressId = Number(response.headers.get("x-mnemo-max-express-id"));
  if (!Number.isSafeInteger(maxExpressId) || maxExpressId < 1)
    throw new Error("Le serveur IFC n'a pas fourni la plage des identifiants.");
  const body = response.body;
  return withPipeline(onBatch, signal, async (pipeline) => {
    const decoder = new TextDecoder();
    let pendingParts: string[] = [];
    let cacheKey = "";
    let stats: ParquetStreamResult["stats"] | null = null;
    let metadata: ParquetStreamResult["metadata"] | null = null;
    let site: ServerSite | null = null;
    const batches: ArrayBuffer[] = [];
    for await (const value of readChunks(body)) {
      const chunk = decoder.decode(value, { stream: true });
      let offset = 0;
      while (offset < chunk.length) {
        const end = chunk.indexOf("\n", offset);
        pendingParts.push(chunk.slice(offset, end < 0 ? undefined : end));
        if (end < 0) break;
        offset = end + 1;
        const line = pendingParts.join("");
        pendingParts = [];
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5).trim()) as {
          type: string;
          cache_key?: string;
          data?: string;
          vertex_base?: number;
          index_base?: number;
          stats?: ParquetStreamResult["stats"];
          metadata?: ParquetStreamResult["metadata"];
          mesh_coordinate_space?: string;
          site_transform?: unknown;
          message?: string;
          processed?: number;
          total?: number;
        };
        if (event.type === "start") cacheKey = event.cache_key ?? "";
        if (
          event.type === "progress" &&
          event.total &&
          event.processed !== undefined
        )
          onProgress?.(Math.min(1, event.processed / event.total));
        if (event.type === "error")
          throw new Error(event.message ?? "Traitement IFC impossible.");
        if (event.type === "batch" && event.data) {
          if (event.vertex_base !== undefined || event.index_base !== undefined)
            throw new Error("Disposition des lots IFC non prise en charge.");
          const binary = atob(event.data);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1)
            bytes[index] = binary.charCodeAt(index);
          if (keepBatches) batches.push(bytes.buffer);
          await pipeline.push(bytes.buffer);
        }
        if (event.type === "complete") {
          stats = event.stats ?? null;
          metadata = event.metadata ?? null;
          site = readSite(event);
        }
      }
    }
    if (!stats || !metadata || !cacheKey)
      throw new Error("Le flux IFC s'est terminé sans résultat complet.");
    const totalMeshes = await pipeline.finish();
    return {
      maxExpressId,
      cacheKey,
      stats,
      metadata,
      site,
      batches,
      dataModel: await fetchDataModel(baseUrl, signal),
      totalMeshes,
    };
  });
}

type Recorded = IfcServerRecording & { totalMeshes: number };

/**
 * Read the processing of the model that the server keeps beside its original.
 * Null when there is none to read: the caller then asks for a live parse.
 */
async function fetchArtifact(
  baseUrl: string,
  onBatch: (batch: ParquetBatch) => void,
  keepBatches: boolean,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Recorded | null> {
  const response = await withStallLimit(
    fetch(`${baseUrl}/artifact`, { signal }),
  );
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = response.body;
  const batchCount = Number(response.headers.get("x-mnemo-ifc-batch-count"));
  return withPipeline(
    onBatch,
    signal,
    async (pipeline) => {
      const batches: ArrayBuffer[] = [];
      let summary: IfcStreamSummary | null = null;
      let dataModel: ArrayBuffer | null = null;
      for await (const { kind, payload } of readIfcStreamFrames(
        readChunks(body),
      )) {
        // Each payload owns its buffer: the reader copies it out of the chunks.
        const bytes = payload.buffer as ArrayBuffer;
        if (kind === "summary")
          summary = ifcStreamSummarySchema.parse(
            JSON.parse(new TextDecoder().decode(payload)),
          );
        else if (kind === "dataModel") dataModel = bytes;
        else {
          if (keepBatches) batches.push(bytes);
          await pipeline.push(bytes);
        }
      }
      if (!summary || !dataModel)
        throw new Error("Le traitement IFC enregistré est incomplet.");
      return {
        maxExpressId: summary.maxExpressId,
        cacheKey: summary.cacheKey,
        stats: summary.stats as unknown as ParquetStreamResult["stats"],
        metadata:
          summary.metadata as unknown as ParquetStreamResult["metadata"],
        site: readSite({
          mesh_coordinate_space: summary.meshCoordinateSpace ?? undefined,
          site_transform: summary.siteTransform,
        }),
        batches,
        dataModel,
        totalMeshes: await pipeline.finish(),
      };
    },
    batchCount > 0
      ? (consumed) => onProgress?.(Math.min(1, consumed / batchCount))
      : undefined,
  );
}

/**
 * The server bakes `site_local` vertices without the IfcSite rotation; its
 * placement is the only way to restore it. Other bakes report it for its height.
 */
function readSite(event: {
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

/** Decode a recording as if the server were sending it again. */
function replay(
  recording: IfcServerRecording,
  onBatch: (batch: ParquetBatch) => void,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
) {
  const count = recording.batches.length;
  return withPipeline(
    onBatch,
    signal,
    async (pipeline) => {
      for (const bytes of recording.batches) await pipeline.push(bytes);
      return { ...recording, totalMeshes: await pipeline.finish() };
    },
    (consumed) => onProgress?.(consumed / count),
  );
}

/** The stored processing when the server has one, a live parse otherwise. */
async function fetchFromServer(
  ...source: Parameters<typeof fetchRecording>
): Promise<Recorded> {
  return (await fetchArtifact(...source)) ?? fetchRecording(...source);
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
): IfcServerGeometryClient {
  return {
    async stream(onBatch, signal, onProgress) {
      const cached = target ? await readCached(target) : null;
      let recording: Recorded;
      let dataModel: DataModel;
      try {
        recording = cached
          ? await replay(cached, onBatch, signal, onProgress)
          : await fetchFromServer(
              baseUrl,
              onBatch,
              Boolean(target),
              signal,
              onProgress,
            );
        dataModel = await decodeDataModel(recording.dataModel);
      } catch (error) {
        // An unreadable copy is dropped, so that a retry asks the server again.
        if (cached && target && !signal?.aborted)
          await target.cache.remove(target.entry).catch(() => undefined);
        throw error;
      }
      const { totalMeshes, ...encoded } = recording;
      if (target && !cached)
        void target.cache.write(target.entry, encoded).catch(() => undefined);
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
