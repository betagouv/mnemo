import {
  ifcStreamSummarySchema,
  readIfcStreamBatch,
  readIfcStreamFrames,
} from "@mnemo/contracts/ifc-stream";
import { describe, expect, it } from "vitest";

import { readIfcServerEvents, type IfcServerEvent } from "./ifc-server-events";
import {
  writeIfcStreamArtifact,
  type IfcServerParse,
} from "./write-ifc-stream-artifact";

const sitePlacement = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];

const sse = (event: object) => `data: ${JSON.stringify(event)}\n\n`;
const batch = (
  number: number,
  bases: { vertex_base: number; index_base: number },
  ...bytes: number[]
) =>
  sse({
    type: "batch",
    batch_number: number,
    ...bases,
    data: Buffer.from(bytes).toString("base64"),
  });
const first = { vertex_base: 0, index_base: 0 };
const second = { vertex_base: 432, index_base: 840 };
const complete = sse({
  type: "complete",
  stats: { total_meshes: 3 },
  metadata: { schema_version: "IFC4" },
  mesh_coordinate_space: "site_local",
  site_transform: sitePlacement,
});

/** The stream as the server sends it, cut every `size` bytes. */
async function* serverBytes(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  for (let offset = 0; offset < bytes.byteLength; offset += size)
    yield bytes.subarray(offset, offset + size);
}

async function eventsOf(text: string, size = 7) {
  const events: IfcServerEvent[] = [];
  for await (const event of readIfcServerEvents(serverBytes(text, size)))
    events.push(event);
  return events;
}

function parseOf(text: string): IfcServerParse {
  return {
    events: readIfcServerEvents(serverBytes(text, 11)),
    maxExpressId: 200_000_000,
    dataModel: async (cacheKey) => new TextEncoder().encode(`dm:${cacheKey}`),
  };
}

async function written(text: string) {
  const parts: Uint8Array[] = [];
  const { head, tail, ...result } = await writeIfcStreamArtifact(
    parseOf(text),
    { write: async (bytes) => void parts.push(bytes.slice()) },
  );
  // As the builder assembles the object: the batches between head and tail.
  parts.unshift(head);
  parts.push(tail);
  const frames = [];
  for await (const frame of readIfcStreamFrames(
    (async function* () {
      yield* parts;
    })(),
  ))
    frames.push(frame);
  const sizeBytes = parts.reduce((total, part) => total + part.byteLength, 0);
  return { result, frames, sizeBytes };
}

describe("IFC server events", () => {
  it("reads events whatever the cut of the bytes, ignoring comments", async () => {
    const text =
      ": connected\n\n" +
      sse({ type: "start", cache_key: "key-1" }) +
      sse({ type: "progress", processed: 1, total: 4 }) +
      batch(1, first, 1, 2, 3) +
      complete;
    for (const size of [1, 5, 4_096])
      expect(await eventsOf(text, size)).toEqual([
        { type: "start", cacheKey: "key-1" },
        { type: "progress", processed: 1, total: 4 },
        {
          type: "batch",
          number: 1,
          vertexBase: 0,
          indexBase: 0,
          bytes: Buffer.from([1, 2, 3]),
        },
        {
          type: "complete",
          stats: { total_meshes: 3 },
          metadata: { schema_version: "IFC4" },
          meshCoordinateSpace: "site_local",
          siteTransform: sitePlacement,
          buildingTransform: null,
        },
      ]);
  });

  it("refuses a batch from a server that does not share shapes across batches", async () => {
    const alone = sse({ type: "batch", batch_number: 1, data: "AQ==" });
    await expect(eventsOf(alone)).rejects.toThrow("shared offsets");
  });
});

describe("IFC stream artifact writer", () => {
  const stream =
    sse({ type: "start", cache_key: "key-1" }) +
    batch(1, first, 1, 2) +
    batch(2, second, 3) +
    complete;

  it("stores the summary first, then the batches in order and the data model", async () => {
    const { result, frames, sizeBytes } = await written(stream);

    expect(frames.map((frame) => frame.kind)).toEqual([
      "summary",
      "batch",
      "batch",
      "dataModel",
    ]);
    expect(readIfcStreamBatch(frames[1]!.payload)).toEqual({
      vertexBase: 0,
      indexBase: 0,
      parquet: new Uint8Array([1, 2]),
    });
    expect(readIfcStreamBatch(frames[2]!.payload)).toEqual({
      vertexBase: 432,
      indexBase: 840,
      parquet: new Uint8Array([3]),
    });
    expect(
      ifcStreamSummarySchema.parse(
        JSON.parse(new TextDecoder().decode(frames[0]!.payload)),
      ),
    ).toEqual({
      maxExpressId: 200_000_000,
      cacheKey: "key-1",
      batchCount: 2,
      stats: { total_meshes: 3 },
      metadata: { schema_version: "IFC4" },
      meshCoordinateSpace: "site_local",
      siteTransform: sitePlacement,
      buildingTransform: null,
    });
    expect(new TextDecoder().decode(frames[3]!.payload)).toBe("dm:key-1");
    expect(result).toEqual({ sizeBytes, batchCount: 2, meshCount: 3 });
  });

  it("fails with the server's message when the parse fails", async () => {
    const failed =
      sse({ type: "start", cache_key: "key-1" }) +
      sse({ type: "error", message: "Unsupported schema" });
    await expect(written(failed)).rejects.toThrow("Unsupported schema");
  });

  it("fails when the stream stops before its end", async () => {
    const cut = sse({ type: "start", cache_key: "key-1" }) + batch(1, first, 1);
    await expect(written(cut)).rejects.toThrow("without a complete result");
  });

  it("fails when a batch is missing, since the next ones build on it", async () => {
    const gap =
      sse({ type: "start", cache_key: "key-1" }) +
      batch(1, first, 1) +
      batch(3, second, 3) +
      complete;
    await expect(written(gap)).rejects.toThrow("batch 3 after batch 1");
  });
  it("reports the share of geometry read, then the derivation of the data model", async () => {
    const reported: unknown[] = [];
    await writeIfcStreamArtifact(
      parseOf(
        sse({ type: "start", cache_key: "key-1" }) +
          sse({ type: "progress", processed: 1, total: 4 }) +
          batch(1, first, 1) +
          sse({ type: "progress", processed: 4, total: 4 }) +
          complete,
      ),
      { write: async () => undefined },
      (progress) => reported.push(progress),
    );

    expect(reported).toEqual([
      { phase: "converting", percent: 25 },
      { phase: "converting", percent: 100 },
      { phase: "indexing", percent: null },
    ]);
  });
});
