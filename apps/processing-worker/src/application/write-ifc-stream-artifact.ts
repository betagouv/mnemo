import {
  ifcStreamBatchBases,
  ifcStreamFrameHeader,
  ifcStreamHeader,
  ifcStreamSummarySchema,
  type IfcStreamFrameKind,
  type IfcStreamSummary,
} from "@mnemo/contracts/ifc-stream";

import type { IfcServerEvent } from "./ifc-server-events";
import type { ReportProcessingProgress } from "./remote-job-progress";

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
  /** What opens the artifact: its magic and its summary. */
  head: Uint8Array;
  /** What closes it, after the batches handed to the sink: the data model. */
  tail: Uint8Array;
  sizeBytes: number;
  batchCount: number;
  meshCount: number;
};

/**
 * Write the batches of a parse to the sink as they come, and return what goes
 * around them. The summary opens the artifact although the server sends it
 * last: a reader then knows the frame of the model before its geometry.
 */
export async function writeIfcStreamArtifact(
  parse: IfcServerParse,
  batches: ArtifactSink,
  reportProgress?: ReportProcessingProgress,
): Promise<WrittenIfcStream> {
  let batchBytes = 0;
  const write = async (bytes: Uint8Array) => {
    await batches.write(bytes);
    batchBytes += bytes.byteLength;
  };

  let cacheKey = "";
  let batchCount = 0;
  let end: Extract<IfcServerEvent, { type: "complete" }> | null = null;
  for await (const event of parse.events) {
    switch (event.type) {
      case "error":
        throw new Error(event.message);
      case "start":
        cacheKey = event.cacheKey;
        break;
      case "progress":
        if (event.total > 0)
          reportProgress?.({
            phase: "converting",
            percent: Math.min(
              100,
              Math.floor((event.processed * 100) / event.total),
            ),
          });
        break;
      case "complete":
        end = event;
        break;
      case "batch": {
        // Each batch builds on the ones before it: a gap would corrupt the rest.
        if (event.number !== batchCount + 1)
          throw new Error(
            `The IFC stream sent batch ${event.number} after batch ${batchCount}`,
          );
        const bases = ifcStreamBatchBases(event);
        await write(
          ifcStreamFrameHeader(
            "batch",
            bases.byteLength + event.bytes.byteLength,
          ),
        );
        await write(bases);
        await write(event.bytes);
        batchCount += 1;
      }
    }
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
  const head = Buffer.concat([
    ifcStreamHeader(),
    frame("summary", new TextEncoder().encode(JSON.stringify(summary))),
  ]);
  // The server derives the data model once the geometry is read.
  reportProgress?.({ phase: "indexing", percent: null });
  const tail = frame("dataModel", await parse.dataModel(cacheKey));
  return {
    head,
    tail,
    sizeBytes: head.byteLength + batchBytes + tail.byteLength,
    batchCount,
    meshCount: meshCount(end.stats),
  };
}

function frame(kind: IfcStreamFrameKind, payload: Uint8Array) {
  return Buffer.concat([
    ifcStreamFrameHeader(kind, payload.byteLength),
    payload,
  ]);
}

function meshCount(stats: Record<string, unknown>) {
  const total = stats.total_meshes;
  return typeof total === "number" && Number.isSafeInteger(total) && total >= 0
    ? total
    : 0;
}
