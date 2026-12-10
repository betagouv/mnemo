import type { MeshData as BrowserMeshData } from "@ifc-lite/geometry";
import {
  ifcStreamSummarySchema,
  readIfcStreamBatch,
  readIfcStreamFrames,
  type IfcStreamSummary,
} from "@mnemo/contracts/ifc-stream";
import {
  decodeDataModel,
  type DataModel,
  type MeshData as ServerMeshData,
  type ParquetStreamResult,
} from "@ifc-lite/server-client";
import type {
  IfcModelCache,
  IfcModelCacheEntry,
  IfcModelCopy,
  IfcModelCopyWriter,
  IfcServerRecording,
  ServerSite,
} from "./ifc-model-cache";
import {
  createParquetGeometryDecoder,
  type ParquetGeometryDecoder,
} from "./parquet-geometry-decoder";
import type { DecodedSharedBatch } from "./shared-shape-batches";
import { nextTask, readBytes, readChunks, withStallLimit } from "./transfer";

/** Decoded geometry handed to the scene: meshes, and shapes to draw as instances. */
export type GeometryBatch = DecodedSharedBatch;

/** What tells where the server wrote the vertices of a model. */
export type ServerModelFrame = {
  metadata: ParquetStreamResult["metadata"];
  site: ServerSite | null;
};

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

const retryDelayMs = 1_000;
const dataModelTimeoutMs = 180_000;

/** Resolves after a short pause, or rejects as soon as the load is aborted. */
function waitBeforeRetry(signal?: AbortSignal) {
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
    await waitBeforeRetry(signal);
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

async function withPipeline<T>(
  onBatch: (batch: GeometryBatch) => void,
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
  onBatch: (batch: GeometryBatch) => void,
  openCopy: OpenCopy | undefined,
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
    const copy = await openCopy?.();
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
          await pushAndKeep(pipeline, copy, bytes.buffer, false);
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
      sharedShapes: false,
      dataModel: await fetchDataModel(baseUrl, signal),
      totalMeshes,
    };
  });
}

type Recorded = IfcServerRecording & { totalMeshes: number };

/**
 * Starts the browser copy of the model being fetched, given its size when the
 * server announces it. Null when the copy cannot be kept.
 */
type OpenCopy = (expectedBytes?: number) => Promise<IfcModelCopyWriter | null>;

/** Hand a batch to the scene and to the copy; neither holds the model whole. */
async function pushAndKeep(
  pipeline: ReturnType<typeof createBatchPipeline>,
  copy: IfcModelCopyWriter | null | undefined,
  bytes: ArrayBuffer,
  sharedShapes: boolean,
) {
  await Promise.all([pipeline.push(bytes, sharedShapes), copy?.add(bytes)]);
}

/**
 * A long response would not survive a reader slower than the network: the
 * scene and the browser copy set the pace. The artifact is read in slices.
 */
const defaultArtifactSliceBytes = 32 * 1024 ** 2;
const artifactSliceAttempts = 3;

/** Where the artifact is, and how it is cut for reading. */
type ArtifactSource = { baseUrl: string; sliceBytes: number };

type ArtifactSlice = { bytes: Uint8Array; headers: Headers };

/** One slice of the artifact, or null when the server has no such artifact. */
async function readArtifactSlice(
  { baseUrl, sliceBytes }: ArtifactSource,
  start: number,
  version: string | null,
  signal?: AbortSignal,
): Promise<ArtifactSlice | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await withStallLimit(
        fetch(`${baseUrl}/artifact`, {
          headers: {
            range: `bytes=${start}-${start + sliceBytes - 1}`,
            ...(version ? { "if-match": version } : {}),
          },
          signal,
        }),
      );
      if (response.status !== 206) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      return {
        bytes: new Uint8Array(await readBytes(response)),
        headers: response.headers,
      };
    } catch (error) {
      if (signal?.aborted || attempt === artifactSliceAttempts) throw error;
      await waitBeforeRetry(signal);
    }
  }
}

/** The slices of one version of the artifact, from the second one on. */
async function* readFollowingSlices(
  source: ArtifactSource,
  totalBytes: number,
  version: string,
  signal?: AbortSignal,
) {
  for (
    let start = source.sliceBytes;
    start < totalBytes;
    start += source.sliceBytes
  ) {
    const slice = await readArtifactSlice(source, start, version, signal);
    if (!slice)
      throw new Error(
        "Le traitement IFC enregistré a changé. Réessayez le chargement.",
      );
    yield slice.bytes;
  }
}

/**
 * Read the processing of the model that the server keeps beside its original.
 * Null when there is none to read: the caller then asks for a live parse.
 */
async function fetchArtifact(
  source: ArtifactSource,
  onBatch: (batch: GeometryBatch) => void,
  openCopy: OpenCopy | undefined,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
  onFrame?: (frame: ServerModelFrame) => void,
): Promise<Recorded | null> {
  const first = await readArtifactSlice(source, 0, null, signal);
  const version = first?.headers.get("etag");
  const totalBytes = Number(
    /\/(\d+)$/.exec(first?.headers.get("content-range") ?? "")?.[1],
  );
  if (!first || !version || !(totalBytes > 0)) return null;
  const slices = async function* () {
    yield first.bytes;
    yield* readFollowingSlices(source, totalBytes, version, signal);
  };
  /** Bytes received once each batch is in, to report progress in bytes. */
  const bytesThroughBatch: number[] = [];
  let receivedBytes = 0;
  return withPipeline(
    onBatch,
    signal,
    async (pipeline) => {
      const copy = await openCopy?.(totalBytes);
      let summary: IfcStreamSummary | null = null;
      let dataModel: ArrayBuffer | null = null;
      for await (const { kind, payload } of readIfcStreamFrames(slices())) {
        // Each payload owns its buffer: the reader copies it out of the chunks.
        const bytes = payload.buffer as ArrayBuffer;
        if (kind === "summary") {
          summary = ifcStreamSummarySchema.parse(
            JSON.parse(new TextDecoder().decode(payload)),
          );
          // The summary opens the artifact: the scene can place what follows.
          onFrame?.(summaryFrame(summary));
        } else if (kind === "dataModel") dataModel = bytes;
        else {
          receivedBytes += bytes.byteLength;
          bytesThroughBatch.push(receivedBytes);
          await pushAndKeep(pipeline, copy, bytes, true);
        }
      }
      if (!summary || !dataModel)
        throw new Error("Le traitement IFC enregistré est incomplet.");
      const totalMeshes = await pipeline.finish();
      // The summary and the data model follow the last batch.
      onProgress?.(1);
      return {
        maxExpressId: summary.maxExpressId,
        cacheKey: summary.cacheKey,
        stats: summary.stats as unknown as ParquetStreamResult["stats"],
        ...summaryFrame(summary),
        sharedShapes: true,
        dataModel,
        totalMeshes,
      };
    },
    // In bytes: batches differ widely in size, their count would mislead.
    (consumed) =>
      onProgress?.(
        Math.min(1, (bytesThroughBatch[consumed - 1] ?? 0) / totalBytes),
      ),
  );
}

function summaryFrame(summary: IfcStreamSummary): ServerModelFrame {
  return {
    metadata: summary.metadata as unknown as ParquetStreamResult["metadata"],
    site: readSite({
      mesh_coordinate_space: summary.meshCoordinateSpace ?? undefined,
      site_transform: summary.siteTransform,
    }),
  };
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

/** Decode a stored copy as if the server were sending it again. */
function replay(
  { batchCount, batches, ...recording }: IfcModelCopy,
  onBatch: (batch: GeometryBatch) => void,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
  onFrame?: (frame: ServerModelFrame) => void,
): Promise<Recorded> {
  onFrame?.(recording);
  return withPipeline(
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

/** The stored processing when the server has one, a live parse otherwise. */
async function fetchFromServer(
  artifact: ArtifactSource,
  onFrame: ((frame: ServerModelFrame) => void) | undefined,
  ...load: Parameters<typeof fetchRecording> extends [string, ...infer Rest]
    ? Rest
    : never
): Promise<Recorded> {
  return (
    (await fetchArtifact(artifact, ...load, onFrame)) ??
    fetchRecording(artifact.baseUrl, ...load)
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
      const openCopy: OpenCopy | undefined =
        target && !cached
          ? async (expectedBytes) => {
              copy.writer = await target.cache
                .begin(target.entry, expectedBytes)
                .catch(() => null);
              return copy.writer;
            }
          : undefined;
      let recording: Recorded;
      let dataModel: DataModel;
      try {
        recording = cached
          ? await replay(cached, onBatch, signal, onProgress, onFrame)
          : await fetchFromServer(
              { baseUrl, sliceBytes: artifactSliceBytes },
              onFrame,
              onBatch,
              openCopy,
              signal,
              onProgress,
            );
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
