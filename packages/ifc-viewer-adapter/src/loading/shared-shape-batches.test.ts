import {
  decodeCrossBatchShapes,
  type SharedShape,
  type SharedShapeOccurrence,
} from "@ifc-lite/server-client";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SharedShapeBatchDecoder,
  sharedBatchBuffers,
} from "./shared-shape-batches";

vi.mock("@ifc-lite/server-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ifc-lite/server-client")>()),
  decodeCrossBatchShapes: vi.fn(),
}));

afterEach(() => vi.mocked(decodeCrossBatchShapes).mockReset());

const occurrence = (
  expressId: number,
  alpha = 1,
  rotation?: number[],
): SharedShapeOccurrence => ({
  express_id: expressId,
  ifc_type: "IfcMember",
  color: [0.5, 0.5, 0.5, alpha],
  origin: [expressId, 0, 0],
  ...(rotation ? { rotation } : {}),
});

/** One block of the stream, named by where it starts, with these occurrences. */
const shape = (
  start: number,
  occurrences: SharedShapeOccurrence[],
  flatBefore = 0,
): SharedShape => ({
  vertex_start: start,
  index_start: start,
  stream_wide: true,
  flat_before: flatBefore,
  positions: new Float32Array([1, 2, 3]),
  normals: new Float32Array([0, 1, 0]),
  indices: new Uint32Array([0, 0, 0]),
  occurrences,
});

const many = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => occurrence(from + index));

async function decodeBatches(...batches: SharedShape[][]) {
  const decoder = new SharedShapeBatchDecoder();
  const decoded = [];
  for (const shapes of batches) {
    vi.mocked(decodeCrossBatchShapes).mockResolvedValueOnce({
      meshes: [],
      shapes,
    });
    decoded.push(
      await decoder.decode({
        parquet: new ArrayBuffer(1),
        vertexBase: 0,
        indexBase: 0,
      }),
    );
  }
  return decoded;
}

describe("shared shape batches", () => {
  it("instances a shape repeated enough, sending its geometry once", async () => {
    const [first, second] = await decodeBatches(
      [shape(0, many(1, 8))],
      [shape(0, many(9, 2))],
    );

    expect(first!.meshes).toEqual([]);
    expect(first!.templates).toHaveLength(1);
    expect(first!.occurrences.map((placed) => placed.template)).toEqual(
      Array(8).fill(0),
    );
    expect(second!.templates).toEqual([]);
    expect(second!.occurrences.map((placed) => placed.express_id)).toEqual([
      9, 10,
    ]);
  });

  it("expands a shape too rare to instance, then instances it once it repeats", async () => {
    const [first, second] = await decodeBatches(
      [shape(0, many(1, 3))],
      [shape(0, many(4, 5))],
    );

    expect(first!.meshes.map((mesh) => mesh.express_id)).toEqual([1, 2, 3]);
    expect(first!.occurrences).toEqual([]);
    expect(second!.meshes).toEqual([]);
    expect(second!.templates).toHaveLength(1);
    expect(second!.occurrences).toHaveLength(5);
  });

  it("counts the occurrences the stream decoded flat before the shape repeated", async () => {
    const [batch] = await decodeBatches([shape(0, many(2, 7), 1)]);
    expect(batch!.occurrences).toHaveLength(7);
  });

  it("keeps transparent occurrences as meshes, which the instanced pass does not draw", async () => {
    const [batch] = await decodeBatches([
      shape(0, [...many(1, 8), occurrence(20, 0.4)]),
    ]);
    expect(batch!.meshes.map((mesh) => mesh.express_id)).toEqual([20]);
    expect(batch!.occurrences).toHaveLength(8);
  });

  it("expands an occurrence at its rotation and origin", async () => {
    const quarterTurn = [0, -1, 0, 1, 0, 0, 0, 0, 1];
    const [batch] = await decodeBatches([
      shape(0, [occurrence(5, 1, quarterTurn)]),
    ]);
    const [mesh] = batch!.meshes;
    expect([...mesh!.positions]).toEqual([-2, 1, 3]);
    expect([...mesh!.normals]).toEqual([-1, 0, 0]);
    expect(mesh!.origin).toEqual([5, 0, 0]);
  });

  it("numbers templates by their rank in the stream", async () => {
    const [first, second] = await decodeBatches(
      [shape(0, many(1, 8))],
      [shape(64, many(20, 8)), shape(0, many(40, 1))],
    );
    expect(first!.occurrences[0]!.template).toBe(0);
    expect(second!.occurrences.map((placed) => placed.template)).toEqual([
      ...Array(8).fill(1),
      0,
    ]);
  });

  it("numbers the batches of the stream from one, in order", async () => {
    await decodeBatches([], [], []);
    expect(
      vi.mocked(decodeCrossBatchShapes).mock.calls.map((call) => call[5]),
    ).toEqual([1, 2, 3]);
  });

  it("lists each buffer of a decoded batch once", async () => {
    const [batch] = await decodeBatches([
      shape(0, [...many(1, 8), occurrence(20, 0.4)]),
    ]);
    const buffers = sharedBatchBuffers(batch!);
    // Three of the template, three of the expanded transparent mesh.
    expect(buffers).toHaveLength(6);
    expect(new Set(buffers).size).toBe(6);
  });
});
