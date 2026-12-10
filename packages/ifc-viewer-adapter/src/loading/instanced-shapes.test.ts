import type { MeshData } from "@ifc-lite/geometry";
import { describe, expect, it } from "vitest";

import {
  instanceAnchors,
  instancedEntityIds,
  instancedShards,
  placementMove,
  type ModelInstances,
  type RigidMove,
} from "./instanced-shapes";
import type { InstanceOccurrence } from "./shared-shape-batches";

/** A quarter turn about the vertical axis of the Y-up scene, row-major. */
const quarterTurn = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const still: RigidMove = {
  rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  translation: [0, 0, 0],
};

/** A shape written 190 m from its own origin, as the server does. */
const template = {
  positions: new Float32Array([190, 0, 10, 192, 0, 10, 190, 4, 12]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
};

const occurrence = (
  expressId: number,
  origin: [number, number, number],
  rotation?: number[],
): InstanceOccurrence => ({
  template: 0,
  express_id: expressId,
  ifc_type: "IfcBuildingElementProxy",
  color: [1, 0, 0, 1],
  origin,
  ...(rotation ? { rotation } : {}),
});

const rotated = (matrix: number[], [x, y, z]: number[]) => [
  matrix[0]! * x! + matrix[1]! * y! + matrix[2]! * z!,
  matrix[3]! * x! + matrix[4]! * y! + matrix[5]! * z!,
  matrix[6]! * x! + matrix[7]! * y! + matrix[8]! * z!,
];

/** Where the renderer draws the vertices of one instance, in the Y-up scene. */
function drawnVertices(instances: ModelInstances, move: RigidMove) {
  const [shard] = instancedShards(instances, 1_000, move);
  return shard!.instances.map(({ templateIndex, transform }) => {
    const { positions } = shard!.templates[templateIndex]!;
    const vertices: number[][] = [];
    for (let v = 0; v < positions.length; v += 3) {
      const point = [positions[v]!, positions[v + 1]!, positions[v + 2]!, 1];
      const row = (index: number) =>
        point.reduce(
          (sum, value, column) => sum + transform[index * 4 + column]! * value,
          0,
        );
      // The renderer reads a shard as Z-up: (x, y, z) is drawn at (x, z, -y).
      vertices.push([row(0), row(2), -row(1)]);
    }
    return vertices;
  });
}

/** Where the same occurrence stands when its mesh is expanded and placed. */
function expandedVertices(
  { origin, rotation }: InstanceOccurrence,
  move: RigidMove,
) {
  const vertices: number[][] = [];
  for (let v = 0; v < template.positions.length; v += 3) {
    const local = [...template.positions.subarray(v, v + 3)];
    const turned = rotation ? rotated(rotation, local) : local;
    const world = turned.map((value, axis) => value + origin[axis]!);
    vertices.push(
      rotated(move.rotation, world).map(
        (value, axis) => value + move.translation[axis]!,
      ),
    );
  }
  return vertices;
}

function expectClose(actual: number[][][], expected: number[][][]) {
  expect(actual).toHaveLength(expected.length);
  actual
    .flat(2)
    .forEach((value, index) =>
      expect(value).toBeCloseTo(expected.flat(2)[index]!, 3),
    );
}

describe("instanced shapes", () => {
  const occurrences = [
    occurrence(7, [5, 0, 0]),
    occurrence(8, [-20, 3, 40], quarterTurn),
  ];
  const instances = { templates: [template], occurrences };

  it("draws each occurrence where its expanded mesh would stand", () => {
    expectClose(
      drawnVertices(instances, still),
      occurrences.map((placed) => expandedVertices(placed, still)),
    );
  });

  it("follows the placement of the model in the scene", () => {
    const move: RigidMove = {
      rotation: quarterTurn,
      translation: [100, -2.5, 30],
    };
    expectClose(
      drawnVertices(instances, move),
      occurrences.map((placed) => expandedVertices(placed, move)),
    );
  });

  it("centres a template, so that an occurrence is culled from a tight sphere", () => {
    const [shard] = instancedShards(instances, 0, still);
    const { positions } = shard!.templates[0]!;
    expect([...positions]).toEqual([-1, -2, -1, 1, -2, -1, -1, 2, 1]);
  });

  it("names the elements by their federated ids", () => {
    const [shard] = instancedShards(instances, 1_000, still);
    expect(shard!.instances.map(({ entityId }) => entityId)).toEqual([
      1_007, 1_008,
    ]);
    expect(instancedEntityIds(instances, 1_000)).toEqual([1_007, 1_008]);
  });

  it("gives one point per occurrence to centre the model from", () => {
    expect(instanceAnchors(occurrences).map(({ origin }) => origin)).toEqual([
      [5, 0, 0],
      [-20, 3, 40],
    ]);
  });

  it("cuts many templates into several shards, each with its own occurrences", () => {
    const many = {
      templates: Array.from({ length: 300 }, () => template),
      occurrences: [
        { ...occurrence(1, [0, 0, 0]), template: 0 },
        { ...occurrence(2, [0, 0, 0]), template: 299 },
      ],
    };
    const shards = instancedShards(many, 0, still);
    expect(shards.map(({ templates }) => templates.length)).toEqual([256, 44]);
    expect(shards[1]!.instances).toMatchObject([
      { templateIndex: 43, entityId: 2 },
    ]);
  });
});

describe("placement move", () => {
  it("reads the rotation and translation a mesh placement applies", () => {
    const place = (mesh: MeshData): MeshData => {
      const positions = new Float32Array(mesh.positions.length);
      for (let v = 0; v < positions.length; v += 3)
        positions.set(
          rotated(quarterTurn, [...mesh.positions.subarray(v, v + 3)]),
          v,
        );
      return { ...mesh, positions, origin: [100, -2.5, 30] };
    };
    const move = placementMove(place);
    expect(move.translation).toEqual([100, -2.5, 30]);
    move.rotation.forEach((value, index) =>
      expect(value).toBeCloseTo(quarterTurn[index]!, 6),
    );
  });
});
