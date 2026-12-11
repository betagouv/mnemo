import {
  decodeCrossBatchShapes,
  SharedShapeTracker,
  StreamShapeStore,
  type MeshData as ServerMeshData,
  type SharedShape,
  type SharedShapeOccurrence,
} from "@ifc-lite/server-client";

/**
 * One batch of a processing whose shapes are shared across batches: it brings
 * only the shapes no earlier batch did, and says where its rows start among
 * those of the whole stream.
 */
export type SharedShapeBatch = {
  parquet: ArrayBuffer;
  vertexBase: number;
  indexBase: number;
};

/** A shape the GPU draws once per occurrence. Y-up, around the shape's own origin. */
export type InstanceTemplate = {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
};

/** One placement of a template, numbered by its rank in the stream. */
export type InstanceOccurrence = SharedShapeOccurrence & { template: number };

export type DecodedSharedBatch = {
  /** Meshes drawn on their own, repeated shapes too rare to instance included. */
  meshes: ServerMeshData[];
  /** Templates met for the first time, in stream rank order. */
  templates: InstanceTemplate[];
  occurrences: InstanceOccurrence[];
};

/** IFC-Lite's viewer instances a shape from this many opaque occurrences. */
const minimumOccurrences = 8;
/** The instanced pass draws opaque geometry only. */
const opaqueAlpha = 0.99;

type Block = { template: number | null; opaqueOccurrences: number };

/**
 * Decodes the batches of one model, in order. It keeps the distinct shape
 * geometry of the stream, which every later batch may point into.
 */
export class SharedShapeBatchDecoder {
  private readonly store = new StreamShapeStore();
  private readonly tracker = new SharedShapeTracker();
  private readonly blocks = new Map<string, Block>();
  private templateCount = 0;
  private batchCount = 0;

  async decode(batch: SharedShapeBatch): Promise<DecodedSharedBatch> {
    this.batchCount += 1;
    const { meshes, shapes } = await decodeCrossBatchShapes(
      batch.parquet,
      this.store,
      this.tracker,
      batch.vertexBase,
      batch.indexBase,
      this.batchCount,
    );
    const decoded: DecodedSharedBatch = {
      meshes,
      templates: [],
      occurrences: [],
    };
    for (const shape of shapes) this.route(shape, decoded);
    return decoded;
  }

  /** Instance the opaque occurrences of a shape repeated enough; expand the others. */
  private route(shape: SharedShape, decoded: DecodedSharedBatch) {
    const key = `${shape.vertex_start}:${shape.index_start}`;
    const block = this.blocks.get(key) ?? {
      template: null,
      opaqueOccurrences: shape.flat_before ?? 0,
    };
    this.blocks.set(key, block);
    const opaque: SharedShapeOccurrence[] = [];
    for (const occurrence of shape.occurrences)
      if (occurrence.color[3] >= opaqueAlpha) opaque.push(occurrence);
      else decoded.meshes.push(expanded(shape, occurrence));
    block.opaqueOccurrences += opaque.length;
    if (block.opaqueOccurrences < minimumOccurrences) {
      for (const occurrence of opaque)
        decoded.meshes.push(expanded(shape, occurrence));
      return;
    }
    if (block.template === null) {
      block.template = this.templateCount++;
      decoded.templates.push({
        positions: shape.positions,
        normals: shape.normals,
        indices: shape.indices,
      });
    }
    for (const occurrence of opaque)
      decoded.occurrences.push({ ...occurrence, template: block.template });
  }
}

/** The mesh of one occurrence: `origin + rotation · vertex`. */
function expanded(
  shape: SharedShape,
  occurrence: SharedShapeOccurrence,
): ServerMeshData {
  const positions = new Float32Array(shape.positions);
  const normals = new Float32Array(shape.normals);
  const r = occurrence.rotation;
  if (r)
    for (const values of [positions, normals])
      for (let v = 0; v < values.length; v += 3) {
        const x = values[v]!;
        const y = values[v + 1]!;
        const z = values[v + 2]!;
        values[v] = r[0]! * x + r[1]! * y + r[2]! * z;
        values[v + 1] = r[3]! * x + r[4]! * y + r[5]! * z;
        values[v + 2] = r[6]! * x + r[7]! * y + r[8]! * z;
      }
  return {
    express_id: occurrence.express_id,
    ifc_type: occurrence.ifc_type,
    positions,
    normals,
    indices: new Uint32Array(shape.indices),
    color: occurrence.color,
    ...(occurrence.origin.some((value) => value !== 0)
      ? { origin: occurrence.origin }
      : {}),
    ...(occurrence.geometry_item_id !== undefined
      ? { geometry_item_id: occurrence.geometry_item_id }
      : {}),
  };
}

/** The buffers of a decoded batch, each named once, to hand it to another thread. */
export function sharedBatchBuffers({ meshes, templates }: DecodedSharedBatch) {
  const buffers = new Set<ArrayBuffer>();
  for (const { positions, normals, indices } of [...meshes, ...templates])
    for (const array of [positions, normals, indices])
      if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
  return [...buffers];
}
