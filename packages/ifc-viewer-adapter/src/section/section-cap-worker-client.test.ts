import type { MeshData } from "@ifc-lite/geometry";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SectionCap } from "./section-cap-computation";
import { SectionCapWorker } from "./section-cap-worker-client";
import { cutPlaneThrough } from "./section-cut-planes";

const mesh: MeshData = {
  expressId: 1,
  color: [1, 1, 1, 1],
  positions: new Float32Array([0, 0, 0]),
  normals: new Float32Array([0, 1, 0]),
  indices: new Uint32Array([0]),
};
const planes = [cutPlaneThrough(null, [0, 1, 0], 1, [0, 0, 0])];
const caps: SectionCap[] = [{ capKey: null, polygons: [] }];

class TestWorker {
  static created: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn((message: unknown, buffers: ArrayBuffer[]) => {
    structuredClone(message, { transfer: buffers });
  });
  constructor() {
    TestWorker.created.push(this);
  }
  answer() {
    this.onmessage!(new MessageEvent("message", { data: { caps } }));
  }
}

beforeEach(() => {
  TestWorker.created = [];
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("transfers copies of the meshes and keeps its worker for the next cut", async () => {
  const client = new SectionCapWorker();
  const first = client.compute([mesh], planes, new AbortController().signal);
  await vi.waitUntil(() => TestWorker.created.length === 1);
  const worker = TestWorker.created[0]!;
  expect(worker.postMessage.mock.calls[0]![1]).toHaveLength(2);
  expect(mesh.positions.byteLength).toBe(12);
  expect(mesh.indices.byteLength).toBe(4);
  worker.answer();
  expect(await first).toBe(caps);

  const second = client.compute([mesh], planes, new AbortController().signal);
  await vi.waitUntil(() => worker.postMessage.mock.calls.length === 2);
  worker.answer();
  await second;
  expect(TestWorker.created).toHaveLength(1);
  expect(worker.terminate).not.toHaveBeenCalled();
});

it("terminates the worker of an abandoned cut and starts another for the next", async () => {
  const client = new SectionCapWorker();
  const abort = new AbortController();
  const abandoned = client.compute([mesh], planes, abort.signal);
  const rejected = expect(abandoned).rejects.toMatchObject({
    name: "AbortError",
  });
  await vi.waitUntil(() => TestWorker.created.length === 1);
  abort.abort();
  await rejected;
  expect(TestWorker.created[0]!.terminate).toHaveBeenCalled();

  const next = client.compute([mesh], planes, new AbortController().signal);
  await vi.waitUntil(() => TestWorker.created.length === 2);
  TestWorker.created[1]!.answer();
  expect(await next).toBe(caps);
});

it("rejects with the worker's error and discards that worker", async () => {
  const client = new SectionCapWorker();
  const failed = client.compute([mesh], planes, new AbortController().signal);
  const rejected = expect(failed).rejects.toThrow("mémoire insuffisante");
  await vi.waitUntil(() => TestWorker.created.length === 1);
  const worker = TestWorker.created[0]!;
  worker.onmessage!(
    new MessageEvent("message", { data: { error: "mémoire insuffisante" } }),
  );
  await rejected;
  expect(worker.terminate).toHaveBeenCalledOnce();
});
