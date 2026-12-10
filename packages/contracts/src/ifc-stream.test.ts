import { describe, expect, it } from "vitest";

import {
  ifcStreamBatchBases,
  ifcStreamFrameHeader,
  ifcStreamHeader,
  readIfcStreamBatch,
  readIfcStreamFrames,
  type IfcStreamFrame,
} from "./ifc-stream";

const bytes = (...values: number[]) => new Uint8Array(values);

function artifact(frames: IfcStreamFrame[]) {
  const parts: Uint8Array[] = [ifcStreamHeader()];
  for (const { kind, payload } of frames)
    parts.push(ifcStreamFrameHeader(kind, payload.byteLength), payload);
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

async function* inChunksOf(size: number, data: Uint8Array) {
  for (let offset = 0; offset < data.byteLength; offset += size)
    yield data.subarray(offset, offset + size);
}

async function framesOf(chunks: AsyncIterable<Uint8Array>) {
  const frames: IfcStreamFrame[] = [];
  for await (const frame of readIfcStreamFrames(chunks)) frames.push(frame);
  return frames;
}

describe("IFC stream artifact", () => {
  const frames: IfcStreamFrame[] = [
    { kind: "batch", payload: bytes(1, 2, 3) },
    { kind: "batch", payload: bytes() },
    { kind: "summary", payload: bytes(123, 125) },
    { kind: "dataModel", payload: bytes(9, 8, 7, 6) },
  ];

  it("reads back the frames it wrote, however the bytes are cut", async () => {
    for (const size of [1, 4, 7, 1_000])
      expect(await framesOf(inChunksOf(size, artifact(frames)))).toEqual(
        frames,
      );
  });

  it("reads an artifact without frames", async () => {
    expect(await framesOf(inChunksOf(3, artifact([])))).toEqual([]);
  });

  it("rejects bytes that are not an artifact", async () => {
    await expect(framesOf(inChunksOf(4, bytes(1, 2, 3, 4)))).rejects.toThrow(
      "truncated",
    );
    const other = artifact(frames);
    other[0] = 0;
    await expect(framesOf(inChunksOf(64, other))).rejects.toThrow(
      "Not an IFC stream artifact",
    );
  });

  it("rejects an artifact cut inside a frame", async () => {
    const cut = artifact(frames).subarray(0, -2);
    await expect(framesOf(inChunksOf(5, cut))).rejects.toThrow("truncated");
  });

  it("refuses a frame longer than its length field", () => {
    expect(() => ifcStreamFrameHeader("batch", 2 ** 32)).toThrow();
  });

  it("reads back where a batch starts, beyond 32 bits too", () => {
    const bases = { vertexBase: 5_000_000_000, indexBase: 840 };
    const payload = bytes(...ifcStreamBatchBases(bases), 7, 8);
    expect(readIfcStreamBatch(payload)).toEqual({
      ...bases,
      parquet: bytes(7, 8),
    });
  });

  it("rejects a batch without its bases", () => {
    expect(() => ifcStreamBatchBases({ vertexBase: -1, indexBase: 0 })).toThrow(
      "row -1",
    );
    expect(() => readIfcStreamBatch(bytes(1, 2, 3))).toThrow("truncated");
  });
});
