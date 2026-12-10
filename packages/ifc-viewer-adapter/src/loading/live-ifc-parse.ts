import type { ParquetStreamResult } from "@ifc-lite/server-client";

import { withBatchPipeline } from "./geometry-batch-pipeline";
import type { ServerSite } from "./ifc-model-cache";
import {
  pushAndKeep,
  readSite,
  waitBeforeRetry,
  type GeometryLoad,
  type Recorded,
} from "./server-model-source";
import { readBytes, readChunks, withStallLimit } from "./transfer";

const dataModelTimeoutMs = 180_000;

/** One event of the server's parse stream. */
type ParseEvent = {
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

/** The events of a server-sent stream, as its bytes arrive. */
async function* readParseEvents(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let pendingParts: string[] = [];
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
      if (line.startsWith("data:"))
        yield JSON.parse(line.slice(5).trim()) as ParseEvent;
    }
  }
}

function decodeBase64(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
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

/**
 * Ask the server to parse the model now and read its stream, decoding its
 * batches beside the scene uploads. Its frame is known only at the end.
 */
export async function readLiveParse(
  baseUrl: string,
  { onBatch, signal, onProgress, openCopy }: GeometryLoad,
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
  return withBatchPipeline(onBatch, signal, async (pipeline) => {
    let cacheKey = "";
    let stats: ParquetStreamResult["stats"] | null = null;
    let metadata: ParquetStreamResult["metadata"] | null = null;
    let site: ServerSite | null = null;
    const copy = await openCopy?.();
    for await (const event of readParseEvents(body)) {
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
        await pushAndKeep(pipeline, copy, decodeBase64(event.data), false);
      }
      if (event.type === "complete") {
        stats = event.stats ?? null;
        metadata = event.metadata ?? null;
        site = readSite(event);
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
