import {
  ifcStreamBatchBases,
  ifcStreamFrameHeader,
  ifcStreamHeader,
  ifcStreamSummarySchema,
  type IfcStreamFrameKind,
  type IfcStreamSummary,
} from "@mnemo/contracts/ifc-stream";

import type { IfcServerEvent } from "./ifc-server-events";

/** One parse of an original by the IFC server. */
export type IfcServerParse = {
  events: AsyncIterable<IfcServerEvent>;
  /** The id range reserved for the model when several are federated. */
  maxExpressId: number;
  /** The data model the server derived for this parse. */
  dataModel(cacheKey: string): Promise<Uint8Array>;
};

export interface IfcParseServer {
  readonly version: string;
  parse(
    original: AsyncIterable<Uint8Array>,
    sizeBytes: number,
  ): Promise<IfcServerParse>;
}

export type ArtifactSink = { write(bytes: Uint8Array): Promise<void> };

export type WrittenIfcStream = {
  sizeBytes: number;
  batchCount: number;
  meshCount: number;
};

/** Write a parse as an artifact: its batches as they come, then its end. */
export async function writeIfcStreamArtifact(
  parse: IfcServerParse,
  sink: ArtifactSink,
  onProgress?: (processed: number, total: number) => void,
): Promise<WrittenIfcStream> {
  let sizeBytes = 0;
  const write = async (bytes: Uint8Array) => {
    await sink.write(bytes);
    sizeBytes += bytes.byteLength;
  };
  const writeFrame = async (kind: IfcStreamFrameKind, payload: Uint8Array) => {
    await write(ifcStreamFrameHeader(kind, payload.byteLength));
    await write(payload);
  };

  await write(ifcStreamHeader());
  let cacheKey = "";
  let batchCount = 0;
  let end: Extract<IfcServerEvent, { type: "complete" }> | null = null;
  for await (const event of parse.events) {
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "start") cacheKey = event.cacheKey;
    if (event.type === "progress") onProgress?.(event.processed, event.total);
    if (event.type === "complete") end = event;
    if (event.type !== "batch") continue;
    // Each batch builds on the ones before it: a gap would corrupt the rest.
    if (event.number !== batchCount + 1)
      throw new Error(
        `The IFC stream sent batch ${event.number} after batch ${batchCount}`,
      );
    const bases = ifcStreamBatchBases(event);
    await write(
      ifcStreamFrameHeader("batch", bases.byteLength + event.bytes.byteLength),
    );
    await write(bases);
    await write(event.bytes);
    batchCount += 1;
  }
  if (!end || !cacheKey)
    throw new Error("The IFC stream ended without a complete result");

  const summary: IfcStreamSummary = ifcStreamSummarySchema.parse({
    maxExpressId: parse.maxExpressId,
    cacheKey,
    batchCount,
    stats: end.stats,
    metadata: end.metadata,
    meshCoordinateSpace: end.meshCoordinateSpace,
    siteTransform: end.siteTransform,
    buildingTransform: end.buildingTransform,
  });
  await writeFrame(
    "summary",
    new TextEncoder().encode(JSON.stringify(summary)),
  );
  await writeFrame("dataModel", await parse.dataModel(cacheKey));
  return { sizeBytes, batchCount, meshCount: meshCount(end.stats) };
}

function meshCount(stats: Record<string, unknown>) {
  const total = stats.total_meshes;
  return typeof total === "number" && Number.isSafeInteger(total) && total >= 0
    ? total
    : 0;
}
