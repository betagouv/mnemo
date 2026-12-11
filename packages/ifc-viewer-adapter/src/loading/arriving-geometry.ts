import type { MeshData } from "@ifc-lite/geometry";

import type { BakedFrame } from "../frame/baked-frame";
import type { ModelAnchor } from "../frame/model-alignment";
import {
  createScenePlacement,
  projectOrigin,
  type ScenePlacement,
} from "../frame/scene-placement";
import type { FederatedMeshes } from "./federated-meshes";
import {
  instanceAnchors,
  placementMove,
  sameMove,
  type ModelInstances,
} from "./instanced-shapes";
import { nextTask } from "./transfer";

const placedBatchSize = 500;

function* batches<T>(items: readonly T[], size: number) {
  for (let start = 0; start < items.length; start += size)
    yield items.slice(start, start + size);
}

/**
 * The geometry of one model from its arrival to its final place. Georeferencing
 * and RTC are complete only when the geometry ends: a progressive model is
 * shown as it streams, the others are held until they can be placed.
 */
export class ArrivingGeometry {
  private readonly authored: MeshData[] = [];
  /** Repeated shapes wait for the final place and enter the scene once. */
  private readonly instances: ModelInstances = {
    templates: [],
    occurrences: [],
  };
  /** Where a progressive model is drawn meanwhile; null draws it as authored. */
  private shownAt: ScenePlacement | null = null;

  constructor(
    private readonly meshes: FederatedMeshes,
    private readonly progressive: boolean,
  ) {}

  /**
   * The frame the model was baked in came before its geometry. A progressive
   * model defines the scene: its place follows from its frame alone, unless
   * positioning finds otherwise once the geometry ends.
   */
  placeFrom(bakedFrame: BakedFrame) {
    if (this.progressive)
      this.shownAt = createScenePlacement(
        null,
        bakedFrame,
        projectOrigin(null, bakedFrame),
        // The site height is read with the data model, once the geometry ends.
        null,
      );
  }

  addMeshes(batch: MeshData[]) {
    for (const mesh of batch) this.authored.push(mesh);
    if (this.progressive)
      this.meshes.add(this.shownAt ? batch.map(this.shownAt.place) : batch);
  }

  addInstances({ templates, occurrences }: ModelInstances) {
    for (const template of templates) this.instances.templates.push(template);
    for (const occurrence of occurrences)
      this.instances.occurrences.push(occurrence);
  }

  /** One point per piece of geometry, to centre the model from all of it. */
  get anchors(): ModelAnchor[] {
    return [...this.authored, ...instanceAnchors(this.instances.occurrences)];
  }

  /**
   * Put the model at its final place. One shown as it streamed may still have
   * to move: a live parse reveals a site-local bake's rotation only with its
   * last event, and another session may have pinned the project frame meanwhile.
   */
  async settle(placement: ScenePlacement, signal: AbortSignal) {
    const move = placementMove(placement.place);
    const shownInPlace = this.shownAt
      ? sameMove(placementMove(this.shownAt.place), move)
      : !placement.moves;
    const replace = this.progressive && !shownInPlace;
    if (replace) this.meshes.withdraw();
    if (!this.progressive || replace)
      for (const batch of batches(this.authored, placedBatchSize)) {
        this.meshes.add(batch.map(placement.place));
        await nextTask();
        signal.throwIfAborted();
      }
    this.meshes.addInstances(this.instances, move);
  }
}
