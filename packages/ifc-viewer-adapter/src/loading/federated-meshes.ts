import type { MeshData } from "@ifc-lite/geometry";
import type { FederationRegistry, Renderer } from "@ifc-lite/renderer";

import {
  instancedEntityIds,
  instancedShards,
  type ModelInstances,
  type RigidMove,
} from "./instanced-shapes";

/** One model's meshes in the shared scene, under their federated IDs. */
export class FederatedMeshes {
  readonly ids = new Set<number>();
  private offset: number | null = null;
  private instanced = false;

  constructor(
    private readonly scene: {
      renderer: Renderer;
      federation: FederationRegistry;
    },
    private readonly assetId: string,
    readonly modelIndex: number,
  ) {}

  /** Reserve a range that no other model uses. */
  reserveIds(maxExpressId: number) {
    this.offset = this.scene.federation.registerModel(
      this.assetId,
      maxExpressId,
    );
  }

  add(meshes: readonly MeshData[]) {
    if (!meshes.length) return;
    this.scene.renderer.addMeshes(
      meshes.map((mesh) => this.federate(mesh)),
      true,
    );
    this.scene.renderer.requestRender();
  }

  /** Add the model's repeated shapes, which the GPU draws once per occurrence. */
  addInstances(instances: ModelInstances, move: RigidMove) {
    const device = this.scene.renderer.getGPUDevice();
    if (!device || !instances.occurrences.length) return;
    const offset = this.reservedOffset();
    const scene = this.scene.renderer.getScene();
    for (const shard of instancedShards(instances, offset, move))
      scene.addInstancedShard(device, shard, this.modelIndex);
    for (const id of instancedEntityIds(instances, offset)) this.ids.add(id);
    this.instanced = true;
    this.scene.renderer.requestRender();
  }

  /** Take this model's meshes out of the scene, keeping its ID range. */
  withdraw() {
    const { renderer } = this.scene;
    const scene = renderer.getScene();
    const device = renderer.getGPUDevice();
    const pipeline = renderer.getPipeline();
    // Queued fragments would otherwise reach the scene after their removal.
    if (device && pipeline)
      while (scene.hasQueuedMeshes())
        scene.flushPending(device, pipeline, Number.POSITIVE_INFINITY);
    if (this.ids.size) scene.removeMeshesForEntities(this.ids);
    this.ids.clear();
    renderer.requestRender();
  }

  expressIds() {
    const offset = this.reservedOffset();
    return [...this.ids].map((id) => id - offset);
  }

  discard() {
    const scene = this.scene.renderer.getScene();
    if (this.ids.size) scene.removeMeshesForEntities(this.ids);
    if (this.instanced) scene.removeInstancedTemplatesForModel(this.modelIndex);
    if (this.offset !== null)
      this.scene.federation.unregisterModel(this.assetId);
  }

  private reservedOffset() {
    if (this.offset === null)
      throw new Error("La plage d’identifiants IFC n’est pas réservée.");
    return this.offset;
  }

  private federate(mesh: MeshData): MeshData {
    const offset = this.reservedOffset();
    const expressId = mesh.expressId + offset;
    this.ids.add(expressId);
    return {
      ...mesh,
      expressId,
      modelIndex: this.modelIndex,
      ...(mesh.geometryItemId !== undefined
        ? { geometryItemId: mesh.geometryItemId + offset }
        : {}),
      ...(mesh.entityIds
        ? { entityIds: mesh.entityIds.map((id) => id + offset) }
        : {}),
      ...(mesh.textureRef
        ? {
            textureRef: {
              ...mesh.textureRef,
              textureId: mesh.textureRef.textureId + offset,
            },
          }
        : {}),
    };
  }
}
