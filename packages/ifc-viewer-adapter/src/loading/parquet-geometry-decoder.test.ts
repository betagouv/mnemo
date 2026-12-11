import { decodeParquetGeometry, type MeshData } from "@ifc-lite/server-client";
import { describe, expect, it, vi } from "vitest";

import { createParquetGeometryDecoder } from "./parquet-geometry-decoder";

vi.mock("@ifc-lite/server-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ifc-lite/server-client")>()),
  // Each test batch holds the express IDs of its meshes.
  decodeParquetGeometry: vi.fn(async (bytes: ArrayBuffer) =>
    [...new Uint8Array(bytes)].map(
      (expressId) => ({ express_id: expressId }) as MeshData,
    ),
  ),
  // A batch that shares shapes holds the express IDs of its meshes too.
  decodeCrossBatchShapes: vi.fn(async (bytes: ArrayBuffer) => ({
    meshes: [...new Uint8Array(bytes)].map(
      (expressId) => ({ express_id: expressId }) as MeshData,
    ),
    shapes: [],
  })),
}));

const shared = (...ids: number[]) => ({
  parquet: batch(...ids),
  vertexBase: 0,
  indexBase: 0,
});
const decoded = (...expressIds: number[]) => ({
  meshes: expressIds.map((id) => ({ express_id: id }) as MeshData),
  templates: [],
  occurrences: [],
});

const batch = (...ids: number[]) => new Uint8Array(ids).buffer;
const ids = (meshes: MeshData[]) => meshes.map((mesh) => mesh.express_id);

/** A worker that keeps its messages until the test answers or fails it. */
function fakeWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as (() => void) | null,
    onmessageerror: null,
    received: [] as { id: number }[],
    postMessage(message: { id: number }) {
      worker.received.push(message);
    },
    terminate: vi.fn(),
  };
  vi.stubGlobal("Worker", class {});
  return worker;
}

describe("Parquet geometry decoder", () => {
  it("decodes in the worker when it runs", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const decoding = decoder.decode(batch(7));
    worker.onmessage?.({
      data: { id: 0, meshes: [{ express_id: 99 }] },
    } as MessageEvent);

    expect(ids(await decoding)).toEqual([99]);
    vi.unstubAllGlobals();
  });

  it("decodes on the main thread when the worker cannot start", async () => {
    vi.stubGlobal("Worker", class {});
    const decoder = createParquetGeometryDecoder(() => {
      throw new Error("blocked");
    });

    expect(ids(await decoder.decode(batch(1, 2)))).toEqual([1, 2]);
    vi.unstubAllGlobals();
  });

  it("takes over the worker's batches when it fails", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const first = decoder.decode(batch(1));
    const second = decoder.decode(batch(2));
    worker.onerror?.();

    expect(ids(await first)).toEqual([1]);
    expect(ids(await second)).toEqual([2]);
    expect(ids(await decoder.decode(batch(3)))).toEqual([3]);
    expect(worker.terminate).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("decodes on the main thread when the worker cannot decode", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const decoding = decoder.decode(batch(4));
    worker.onmessage?.({ data: { id: 0, error: "no WASM" } } as MessageEvent);

    expect(ids(await decoding)).toEqual([4]);
    expect(worker.terminate).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("reports a batch that the main thread cannot read either", async () => {
    vi.mocked(decodeParquetGeometry).mockRejectedValueOnce(
      new Error("corrupt"),
    );
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const decoding = decoder.decode(batch(1));
    worker.onmessage?.({ data: { id: 0, error: "corrupt" } } as MessageEvent);

    await expect(decoding).rejects.toThrow("corrupt");
    vi.unstubAllGlobals();
  });

  it("decodes batches that share shapes in the worker, in the order asked", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const first = decoder.decodeShared(shared(1));
    const second = decoder.decodeShared(shared(2));
    expect(worker.received).toMatchObject([
      { id: 0, shared: { vertexBase: 0 } },
      { id: 1, shared: { vertexBase: 0 } },
    ]);
    worker.onmessage?.({ data: { id: 0, batch: decoded(1) } } as MessageEvent);
    worker.onmessage?.({ data: { id: 1, batch: decoded(2) } } as MessageEvent);

    expect(ids((await first).meshes)).toEqual([1]);
    expect(ids((await second).meshes)).toEqual([2]);
    vi.unstubAllGlobals();
  });

  it("takes over batches that share shapes while the worker answered none", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const first = decoder.decodeShared(shared(1));
    const second = decoder.decodeShared(shared(2, 3));
    worker.onerror?.();

    expect(ids((await first).meshes)).toEqual([1]);
    expect(ids((await second).meshes)).toEqual([2, 3]);
    expect(ids((await decoder.decodeShared(shared(4))).meshes)).toEqual([4]);
    vi.unstubAllGlobals();
  });

  it("stops the load when the worker fails after it answered shared batches", async () => {
    const worker = fakeWorker();
    const decoder = createParquetGeometryDecoder(
      () => worker as unknown as Worker,
    );

    const first = decoder.decodeShared(shared(1));
    const second = decoder.decodeShared(shared(2));
    worker.onmessage?.({ data: { id: 0, batch: decoded(1) } } as MessageEvent);
    await first;
    worker.onerror?.();

    // The shapes of the first batch stayed in the worker: the rest cannot be read.
    await expect(second).rejects.toThrow("Réessayez le chargement");
    vi.unstubAllGlobals();
  });
});
