import {
  ifcStreamSummarySchema,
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
const batch = (...bytes: number[]) =>
  sse({ type: "batch", data: Buffer.from(bytes).toString("base64") });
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
  const result = await writeIfcStreamArtifact(parseOf(text), {
    write: async (bytes) => void parts.push(bytes.slice()),
  });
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
      batch(1, 2, 3) +
      complete;
    for (const size of [1, 5, 4_096])
      expect(await eventsOf(text, size)).toEqual([
        { type: "start", cacheKey: "key-1" },
        { type: "progress", processed: 1, total: 4 },
        { type: "batch", bytes: Buffer.from([1, 2, 3]) },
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

  it("refuses batches that depend on the ones before them", async () => {
    const shared = sse({ type: "batch", data: "AQ==", vertex_base: 12 });
    await expect(eventsOf(shared)).rejects.toThrow("shared offsets");
  });
});

describe("IFC stream artifact writer", () => {
  const stream =
    sse({ type: "start", cache_key: "key-1" }) +
    batch(1, 2) +
    batch(3) +
    complete;

  it("stores the batches in order, then the summary and the data model", async () => {
    const { result, frames, sizeBytes } = await written(stream);

    expect(frames.map((frame) => frame.kind)).toEqual([
      "batch",
      "batch",
      "summary",
      "dataModel",
    ]);
    expect([...frames[0]!.payload]).toEqual([1, 2]);
    expect([...frames[1]!.payload]).toEqual([3]);
    expect(
      ifcStreamSummarySchema.parse(
        JSON.parse(new TextDecoder().decode(frames[2]!.payload)),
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
    const cut = sse({ type: "start", cache_key: "key-1" }) + batch(1);
    await expect(written(cut)).rejects.toThrow("without a complete result");
  });
});
