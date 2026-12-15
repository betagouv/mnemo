import type { MeshData } from "@ifc-lite/geometry";

import { nextTask } from "../loading/transfer";
import type { SectionCap } from "./section-cap-computation";
import type { SectionCutPlane } from "./section-cut-plane";

export type ComputeSectionCaps = (
  meshes: readonly MeshData[],
  planes: readonly SectionCutPlane[],
  signal: AbortSignal,
) => Promise<SectionCap[]>;

type WorkerAnswer = { caps?: SectionCap[]; error?: string };

/** The main thread copies meshes for at most this long before it yields. */
const copySliceMs = 8;

/**
 * Cuts off the main thread, one request at a time. The worker is kept between
 * cuts so that a plane being dragged does not start one per step; a cut that is
 * abandoned or fails takes its worker with it.
 */
export class SectionCapWorker {
  private worker: Worker | null = null;

  readonly compute: ComputeSectionCaps = async (meshes, planes, signal) => {
    const { copies, buffers } = await copyForTransfer(meshes, signal);
    const worker = (this.worker ??= new Worker(
      new URL("./section-cap-worker.ts", import.meta.url),
    ));
    let abort = () => {};
    try {
      return await new Promise<SectionCap[]>((resolve, reject) => {
        abort = () => {
          this.discard(worker);
          reject(signal.reason);
        };
        signal.addEventListener("abort", abort, { once: true });
        worker.onmessage = (event: MessageEvent<WorkerAnswer>) => {
          if (event.data.caps) resolve(event.data.caps);
          else reject(new Error(event.data.error ?? "Calcul impossible."));
        };
        worker.onerror = (event) =>
          reject(new Error(event.message || "Le calcul de la coupe a échoué."));
        worker.onmessageerror = () =>
          reject(new Error("Le résultat de la coupe est illisible."));
        worker.postMessage({ meshes: copies, planes }, buffers);
      });
    } catch (error) {
      this.discard(worker);
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  };

  dispose() {
    if (this.worker) this.discard(this.worker);
  }

  private discard(worker: Worker) {
    worker.terminate();
    if (this.worker === worker) this.worker = null;
  }
}

/** Disposable copies: a transfer must never detach the buffers of the 3D scene. */
async function copyForTransfer(
  meshes: readonly MeshData[],
  signal: AbortSignal,
) {
  const copies: MeshData[] = [];
  const buffers: ArrayBuffer[] = [];
  // A cut only reads positions and indices.
  const normals = new Float32Array(0);
  let sliceStarted = performance.now();
  for (const mesh of meshes) {
    signal.throwIfAborted();
    const positions = mesh.positions.slice();
    const indices = mesh.indices.slice();
    copies.push({
      expressId: mesh.expressId,
      ifcType: mesh.ifcType,
      modelIndex: mesh.modelIndex,
      origin: mesh.origin,
      color: mesh.color,
      positions,
      indices,
      normals,
    });
    buffers.push(positions.buffer, indices.buffer);
    if (performance.now() - sliceStarted > copySliceMs) {
      await nextTask();
      sliceStarted = performance.now();
    }
  }
  signal.throwIfAborted();
  return { copies, buffers };
}
