import { decodeParquetGeometry } from "@ifc-lite/server-client";

import {
  SharedShapeBatchDecoder,
  sharedBatchBuffers,
  type SharedShapeBatch,
} from "./shared-shape-batches";

type Request = { id: number } & (
  { bytes: ArrayBuffer } | { shared: SharedShapeBatch }
);

const sharedShapes = new SharedShapeBatchDecoder();

async function decode(request: Request) {
  if ("shared" in request) {
    const batch = await sharedShapes.decode(request.shared);
    self.postMessage(
      { id: request.id, batch },
      { transfer: sharedBatchBuffers(batch) },
    );
    return;
  }
  const meshes = await decodeParquetGeometry(request.bytes);
  // Meshes may share a buffer: each one is transferred once.
  const buffers = new Set<ArrayBuffer>();
  for (const mesh of meshes)
    for (const array of [mesh.positions, mesh.normals, mesh.indices])
      if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
  self.postMessage({ id: request.id, meshes }, { transfer: [...buffers] });
}

/** Batches that share shapes build on each other: one is decoded at a time. */
let previous = Promise.resolve();

/** Decode geometry batches off the main thread, handing the vertex buffers back. */
self.onmessage = ({ data }: MessageEvent<Request>) => {
  previous = previous.then(() =>
    decode(data).catch((error: unknown) =>
      self.postMessage({
        id: data.id,
        error:
          error instanceof Error ? error.message : "Géométrie IFC illisible.",
      }),
    ),
  );
};
