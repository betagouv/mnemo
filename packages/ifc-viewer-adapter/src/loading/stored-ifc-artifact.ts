import type { ParquetStreamResult } from "@ifc-lite/server-client";
import {
  ifcStreamSummarySchema,
  readIfcStreamFrames,
  type IfcStreamSummary,
} from "@mnemo/contracts/ifc-stream";

import { withBatchPipeline } from "./geometry-batch-pipeline";
import {
  pushAndKeep,
  readSite,
  waitBeforeRetry,
  type GeometryLoad,
  type Recorded,
  type ServerModelFrame,
} from "./server-model-source";
import { readBytes, withStallLimit } from "./transfer";

const sliceAttempts = 3;

/**
 * Where the artifact is, and how it is cut for reading. A long response would
 * not survive a reader slower than the network: the scene and the browser copy
 * set the pace, so the artifact is read in slices.
 */
export type ArtifactSource = { baseUrl: string; sliceBytes: number };

type ArtifactSlice = { bytes: Uint8Array; headers: Headers };

/** One slice of the artifact, or null when the server has no such artifact. */
async function readSlice(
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
      if (signal?.aborted || attempt === sliceAttempts) throw error;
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
    const slice = await readSlice(source, start, version, signal);
    if (!slice)
      throw new Error(
        "Le traitement IFC enregistré a changé. Réessayez le chargement.",
      );
    yield slice.bytes;
  }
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
 * Read the processing of the model that the server keeps beside its original.
 * Null when there is none to read: the caller then asks for a live parse.
 */
export async function readStoredArtifact(
  source: ArtifactSource,
  { onBatch, signal, onProgress, onFrame, openCopy }: GeometryLoad,
): Promise<Recorded | null> {
  const first = await readSlice(source, 0, null, signal);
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
  return withBatchPipeline(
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
      // The data model follows the last batch.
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
