import { decodeParquetGeometry } from "@ifc-lite/server-client";

/** Decode geometry batches off the main thread, handing the vertex buffers back. */
self.onmessage = async (
  event: MessageEvent<{ id: number; bytes: ArrayBuffer }>,
) => {
  const { id, bytes } = event.data;
  try {
    const meshes = await decodeParquetGeometry(bytes);
    // Meshes may share a buffer: each one is transferred once.
    const buffers = new Set<ArrayBuffer>();
    for (const mesh of meshes)
      for (const array of [mesh.positions, mesh.normals, mesh.indices])
        if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
    self.postMessage({ id, meshes }, { transfer: [...buffers] });
  } catch (error) {
    self.postMessage({
      id,
      error:
        error instanceof Error ? error.message : "Géométrie IFC illisible.",
    });
  }
};
