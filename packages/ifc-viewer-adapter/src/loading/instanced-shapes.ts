import type {
  DecodedInstance,
  DecodedInstancedShard,
  MeshData,
} from "@ifc-lite/geometry";

import type {
  InstanceOccurrence,
  InstanceTemplate,
} from "./shared-shape-batches";

/** The shapes of one model that the GPU draws once per occurrence. */
export type ModelInstances = {
  /** In stream rank order: an occurrence names its template by that rank. */
  templates: InstanceTemplate[];
  occurrences: InstanceOccurrence[];
};

/** A rotation (row-major 3×3) followed by a translation, in the Y-up scene. */
export type RigidMove = {
  rotation: number[];
  translation: [number, number, number];
};

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** Templates per shard handed to the renderer. */
const shardTemplates = 256;

/** The rigid move a mesh placement applies, read from four placed points. */
export function placementMove(place: (mesh: MeshData) => MeshData): RigidMove {
  const probe = place({
    expressId: 0,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    normals: new Float32Array(12),
    indices: new Uint32Array([0, 1, 2]),
    color: [1, 1, 1, 1],
  });
  const [ox, oy, oz] = probe.origin ?? [0, 0, 0];
  const point = (index: number): [number, number, number] => [
    probe.positions[index * 3]! + ox,
    probe.positions[index * 3 + 1]! + oy,
    probe.positions[index * 3 + 2]! + oz,
  ];
  const translation = point(0);
  const axes = [1, 2, 3].map((index) =>
    point(index).map((value, axis) => value - translation[axis]!),
  );
  return {
    rotation: [0, 1, 2].flatMap((row) => axes.map((axis) => axis[row]!)),
    translation,
  };
}

/** Whether two moves put a mesh at the same place. */
export function sameMove(a: RigidMove, b: RigidMove) {
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-9;
  return (
    a.rotation.every((value, index) => close(value, b.rotation[index]!)) &&
    a.translation.every((value, index) => close(value, b.translation[index]!))
  );
}

/**
 * One point per occurrence, shaped as the meshes the model is centred from, so
 * that a model drawn mostly as instances is placed from all of its geometry.
 */
export function instanceAnchors(
  occurrences: readonly InstanceOccurrence[],
): Pick<MeshData, "origin" | "positions">[] {
  return occurrences.map(({ origin }) => ({
    origin,
    positions: new Float32Array(3),
  }));
}

/** The federated ids of the elements these occurrences draw. */
export function instancedEntityIds(
  { occurrences }: ModelInstances,
  idOffset: number,
) {
  return occurrences.map((occurrence) => occurrence.express_id + idOffset);
}

/**
 * The shards the renderer draws these instances from. The renderer reads a
 * shard as Z-up and converts it itself: each occurrence carries the row-major
 * `Z-up ← Y-up · move · [rotation | origin]` of its template.
 *
 * The server writes a shape around its first occurrence, often far from the
 * shape's own origin. Each template is centred on its bounding box, and that
 * centre folded into the occurrence: the renderer culls an occurrence from the
 * bounding sphere of its template, and f32 vertices stay precise.
 */
export function instancedShards(
  { templates, occurrences }: ModelInstances,
  idOffset: number,
  move: RigidMove | null,
): DecodedInstancedShard[] {
  const byTemplate = templates.map((): InstanceOccurrence[] => []);
  for (const occurrence of occurrences)
    byTemplate[occurrence.template]?.push(occurrence);

  const shards: DecodedInstancedShard[] = [];
  for (let first = 0; first < templates.length; first += shardTemplates) {
    const centred = templates
      .slice(first, first + shardTemplates)
      .map(centredTemplate);
    const instances: DecodedInstance[] = [];
    centred.forEach(({ centre }, templateIndex) => {
      for (const occurrence of byTemplate[first + templateIndex]!)
        instances.push({
          templateIndex,
          entityId: occurrence.express_id + idOffset,
          color: occurrence.color,
          transform: occurrenceTransform(occurrence, centre, move),
        });
    });
    shards.push({
      templates: centred.map(({ template }) => template),
      instances,
      carriesItemIds: false,
    });
  }
  return shards;
}

function centredTemplate({ positions, normals, indices }: InstanceTemplate) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 1) {
    const axis = index % 3;
    if (positions[index]! < min[axis]!) min[axis] = positions[index]!;
    if (positions[index]! > max[axis]!) max[axis] = positions[index]!;
  }
  const centre = min.map((value, axis) =>
    positions.length ? (value + max[axis]!) / 2 : 0,
  );
  const centredPositions = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 1)
    centredPositions[index] = positions[index]! - centre[index % 3]!;
  return {
    centre,
    template: {
      positions: centredPositions,
      normals,
      indices,
      origin: [0, 0, 0] as [number, number, number],
    },
  };
}

function occurrenceTransform(
  occurrence: InstanceOccurrence,
  centre: readonly number[],
  move: RigidMove | null,
) {
  const r = occurrence.rotation ?? identity;
  const [cx, cy, cz] = centre as [number, number, number];
  let rotation = r;
  let x = occurrence.origin[0] + r[0]! * cx + r[1]! * cy + r[2]! * cz;
  let y = occurrence.origin[1] + r[3]! * cx + r[4]! * cy + r[5]! * cz;
  let z = occurrence.origin[2] + r[6]! * cx + r[7]! * cy + r[8]! * cz;
  if (move) {
    const m = move.rotation;
    rotation = [0, 1, 2].flatMap((row) =>
      [0, 1, 2].map(
        (column) =>
          m[row * 3]! * r[column]! +
          m[row * 3 + 1]! * r[3 + column]! +
          m[row * 3 + 2]! * r[6 + column]!,
      ),
    );
    [x, y, z] = [
      m[0]! * x + m[1]! * y + m[2]! * z + move.translation[0],
      m[3]! * x + m[4]! * y + m[5]! * z + move.translation[1],
      m[6]! * x + m[7]! * y + m[8]! * z + move.translation[2],
    ];
  }
  // Y-up (x, y, z) is Z-up (x, -z, y).
  return new Float32Array([
    rotation[0]!,
    rotation[1]!,
    rotation[2]!,
    x,
    -rotation[6]!,
    -rotation[7]!,
    -rotation[8]!,
    -z,
    rotation[3]!,
    rotation[4]!,
    rotation[5]!,
    y,
    0,
    0,
    0,
    1,
  ]);
}
