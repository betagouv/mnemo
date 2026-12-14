import type { MeshData } from "@ifc-lite/geometry";
import type { Renderer } from "@ifc-lite/renderer";

import type { LoadedIfcModel } from "../loading/ifc-model-loader";
import { nextTask } from "../loading/transfer";
import { entityBounds } from "../viewer/entity-bounds";
import type { SectionCapPolygon } from "./section-cap-computation";
import {
  SectionCapWorker,
  type ComputeSectionCaps,
} from "./section-cap-worker-client";
import {
  planeCrossesBounds,
  type SectionCutPlane,
  type Vector3,
} from "./section-cut-plane";

type CapScene = {
  renderer: Renderer;
  models: ReadonlyMap<string, Pick<LoadedIfcModel, "meshIds" | "modelIndex">>;
};
type CapWorker = { compute: ComputeSectionCaps; dispose: () => void };
type ShownCap = { plane: SectionCutPlane; polygons: SectionCapPolygon[] };
type CutOutcome = { caps: ShownCap[]; notice: string | null };
type CapListeners = {
  /** Why some cut surfaces are left hollow, or null. */
  onNotice: (notice: string | null) => void;
  /** How many cut polygons the renderer now fills. */
  onFilled: (polygons: number) => void;
};

/** The elements drawn in the scene: a hidden element has no cut surface. */
export type SceneVisibility = {
  hiddenIds: ReadonlySet<number>;
  isolatedIds: ReadonlySet<number> | null;
};

/** Caps of the previous cut stay this long while the next one is computed. */
const staleCapMs = 150;
/** The main thread collects meshes for at most this long before it yields. */
const collectSliceMs = 8;
/** Above this many triangles across the cut, its surfaces are left hollow. */
export const maxCutTriangles = 3_000_000;

const tooHeavyNotice =
  "La coupe traverse trop de géométrie pour remplir les surfaces coupées. Réduisez la zone avec la boîte de coupe ou masquez des éléments.";
const failureNotice = "Les surfaces coupées n’ont pas pu être calculées.";

function missingGeometryNotice(elements: number) {
  return elements === 1
    ? "La surface coupée d’un élément n’est pas remplie : sa géométrie n’est plus en mémoire."
    : `Les surfaces coupées de ${elements} éléments ne sont pas remplies : leur géométrie n’est plus en mémoire.`;
}

/**
 * Fills the cut surfaces: IFC-Lite draws a section cap only from the polygons
 * the application uploads. Each change of the cut is computed off the main
 * thread and replaces the one in progress.
 */
export class SectionCaps {
  private geometryRevision = 0;
  /** The cut shown or being computed. */
  private wanted = "";
  private pending: { abort: AbortController; done: Promise<void> } | null =
    null;
  private shown: ShownCap[] = [];
  private visibility: SceneVisibility = {
    hiddenIds: new Set(),
    isolatedIds: null,
  };
  private staleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly scene: CapScene,
    private readonly listeners: CapListeners,
    private readonly worker: CapWorker = new SectionCapWorker(),
  ) {}

  /** Call after a frame: cuts again when the planes or the geometry changed. */
  sync(planes: readonly SectionCutPlane[], visibility: SceneVisibility) {
    const visibilityChanged =
      visibility.hiddenIds !== this.visibility.hiddenIds ||
      visibility.isolatedIds !== this.visibility.isolatedIds;
    this.visibility = visibility;
    const wanted = planes.length
      ? JSON.stringify([this.geometryRevision, planes])
      : "";
    if (wanted !== this.wanted) this.cut(planes, wanted);
    else if (visibilityChanged && this.shown.length) this.upload();
  }

  /** The models of the scene were loaded, moved or removed. */
  geometryChanged() {
    this.geometryRevision += 1;
    this.scene.renderer.requestRender();
  }

  /** Resolves once the cut in progress is shown, for a capture. */
  settled() {
    return this.pending?.done ?? Promise.resolve();
  }

  dispose() {
    this.pending?.abort.abort();
    this.pending = null;
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    this.staleTimer = null;
    this.worker.dispose();
  }

  private cut(planes: readonly SectionCutPlane[], wanted: string) {
    this.wanted = wanted;
    this.pending?.abort.abort();
    this.pending = null;
    if (!planes.length) {
      this.show({ caps: [], notice: null });
      return;
    }
    // The caps of the previous position float off the cut: not for long.
    this.staleTimer ??= setTimeout(() => this.showCaps([]), staleCapMs);
    const abort = new AbortController();
    const done = this.build(planes, abort.signal)
      .catch((): CutOutcome => ({ caps: [], notice: failureNotice }))
      .then((outcome) => {
        if (abort.signal.aborted) return;
        this.pending = null;
        this.show(outcome);
      });
    this.pending = { abort, done };
  }

  private async build(
    planes: readonly SectionCutPlane[],
    signal: AbortSignal,
  ): Promise<CutOutcome> {
    const { meshes, withoutGeometry } = await this.collectMeshes(
      planes,
      signal,
    );
    const triangles = meshes.reduce(
      (count, mesh) => count + mesh.indices.length / 3,
      0,
    );
    if (triangles > maxCutTriangles)
      return { caps: [], notice: tooHeavyNotice };
    const caps = meshes.length
      ? await this.worker.compute(meshes, planes, signal)
      : [];
    return {
      caps: planes.map((plane, index) => ({
        plane,
        polygons: caps[index]?.polygons ?? [],
      })),
      notice: withoutGeometry ? missingGeometryNotice(withoutGeometry) : null,
    };
  }

  /** The meshes of the elements a plane crosses, found from the element boxes. */
  private async collectMeshes(
    planes: readonly SectionCutPlane[],
    signal: AbortSignal,
  ) {
    const scene = this.scene.renderer.getScene();
    const meshes: MeshData[] = [];
    let withoutGeometry = 0;
    let sliceStarted = performance.now();
    for (const model of this.scene.models.values()) {
      for (const id of model.meshIds) {
        if (performance.now() - sliceStarted > collectSliceMs) {
          await nextTask();
          signal.throwIfAborted();
          sliceStarted = performance.now();
        }
        const bounds = entityBounds(scene, id);
        if (!bounds) continue;
        const min: Vector3 = [bounds.min.x, bounds.min.y, bounds.min.z];
        const max: Vector3 = [bounds.max.x, bounds.max.y, bounds.max.z];
        if (!planes.some((plane) => planeCrossesBounds(plane, min, max)))
          continue;
        // An element may be drawn as meshes, as instances of a repeated shape, or both.
        const pieces = [
          ...(scene.getMeshDataPieces(id, model.modelIndex) ?? []),
          ...(scene.getInstancedMeshDataPieces(id) ?? []),
        ];
        if (!pieces.length) withoutGeometry += 1;
        for (const piece of pieces) meshes.push(piece);
      }
    }
    signal.throwIfAborted();
    return { meshes, withoutGeometry };
  }

  private show(outcome: CutOutcome) {
    this.showCaps(outcome.caps);
    this.listeners.onNotice(outcome.notice);
  }

  private showCaps(caps: ShownCap[]) {
    if (this.staleTimer !== null) clearTimeout(this.staleTimer);
    this.staleTimer = null;
    this.shown = caps;
    this.upload();
  }

  private upload() {
    const { renderer } = this.scene;
    const { hiddenIds, isolatedIds } = this.visibility;
    const faceKeys: string[] = [];
    let planeCapped = false;
    let filled = 0;
    for (const { plane, polygons } of this.shown) {
      const drawn = polygons.filter(
        (polygon) =>
          !hiddenIds.has(polygon.expressId) &&
          (!isolatedIds || isolatedIds.has(polygon.expressId)),
      );
      if (!drawn.length) continue;
      filled += drawn.length;
      if (plane.capKey === null) planeCapped = true;
      else faceKeys.push(plane.capKey);
      // The basis lifts the polygons: axis and position are not read.
      renderer.uploadSection2DOverlay(
        drawn,
        [],
        "down",
        0,
        undefined,
        false,
        {
          origin: plane.origin,
          tangent: plane.tangent,
          bitangent: plane.bitangent,
        },
        plane.capKey ?? undefined,
      );
    }
    if (!planeCapped) renderer.clearSection2DOverlay();
    renderer.clearSection2DExtraOverlays(faceKeys);
    renderer.requestRender();
    this.listeners.onFilled(filled);
  }
}
