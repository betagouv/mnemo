import type {
  GeometryProcessor,
  MeshData,
  SpatialFrameOffset,
} from "@ifc-lite/geometry";
import type { IfcDataStore, IfcParser } from "@ifc-lite/parser";
import type { FederationRegistry, Renderer } from "@ifc-lite/renderer";

import type { IfcBimIndex } from "./bim-index";
import { FederatedMeshes } from "./federated-meshes";
import {
  instanceAnchors,
  placementMove,
  sameMove,
  type ModelInstances,
} from "./instanced-shapes";
import { classifyIfcGeoreferencing } from "../frame/georeferencing";
import {
  readBrowserIfc,
  readServerIfc,
  type IfcContent,
  type IfcReadSession,
} from "./ifc-engines";
import type { ModelAlignment, ModelAnchor } from "../frame/model-alignment";
import type { ProjectFrame } from "../frame/project-frame";
import {
  createScenePlacement,
  projectOrigin,
  type ScenePlacement,
} from "../frame/scene-placement";
import { nextTask } from "./transfer";
import type {
  IfcModelSnapshot,
  IfcProcessingSnapshot,
  IfcViewerRuntime,
  IfcViewerSnapshot,
  LoadIfcInput,
} from "../viewer/viewer-types";

export type LoadedIfcModel = {
  assetId: string;
  store: IfcDataStore;
  bimIndex: IfcBimIndex;
  meshIds: Set<number>;
  processing: IfcProcessingSnapshot;
  modelIndex: number;
  /** Convert an authored elevation to the scene's vertical axis. */
  sceneElevation: ScenePlacement["elevation"];
};

type IfcModelLoaderHost = {
  renderer: Renderer;
  federation: FederationRegistry;
  models: Map<string, LoadedIfcModel>;
  projectFrame: ProjectFrame;
  runtime: Pick<
    IfcViewerRuntime,
    | "fetch"
    | "createGeometryProcessor"
    | "createParser"
    | "createServerClient"
    | "createBimIndex"
  >;
  initialize: () => Promise<void>;
  isDisposed: () => boolean;
  getSnapshot: () => IfcViewerSnapshot;
  updateSnapshot: (update: Partial<IfcViewerSnapshot>) => void;
  updateModelSnapshot: (
    assetId: string,
    update: Partial<IfcModelSnapshot>,
  ) => void;
  onModelReady: () => void;
};

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Le chargement de la maquette a échoué.";
}

const placedBatchSize = 500;

function* batches<T>(items: readonly T[], size: number) {
  for (let start = 0; start < items.length; start += size)
    yield items.slice(start, start + size);
}

type PlacedModel = {
  placement: ScenePlacement;
  issues: ModelAlignment["issues"];
};

/** Owns the load transaction: read, place, consolidate, publish or roll back. */
export class IfcModelLoader {
  private readonly geometry: GeometryProcessor;
  private readonly parser: IfcParser;
  private loadQueue: Promise<void> = Promise.resolve();
  private loadGeneration = 0;
  private currentDownload: AbortController | null = null;
  private nextModelIndex = 0;
  private sceneOrigin: SpatialFrameOffset | null = null;

  constructor(private readonly host: IfcModelLoaderHost) {
    this.geometry = host.runtime.createGeometryProcessor();
    this.parser = host.runtime.createParser();
  }

  /** Project coordinates (Z up) of the scene origin. */
  get renderOrigin() {
    return this.sceneOrigin ?? { x: 0, y: 0, z: 0 };
  }

  /** Whether a model has fixed the scene origin. */
  get hasSceneOrigin() {
    return this.sceneOrigin !== null;
  }

  get generation() {
    return this.loadGeneration;
  }

  initGeometry() {
    return this.geometry.init();
  }

  load(input: LoadIfcInput) {
    const run = this.loadQueue
      .catch(() => undefined)
      .then(() => {
        if (this.host.models.has(input.assetId)) {
          throw new Error(`La maquette ${input.fileName} est déjà chargée.`);
        }
        return this.runLoad(input, ++this.loadGeneration);
      });
    this.loadQueue = run;
    return run;
  }

  isCurrentLoad(generation: number) {
    return !this.host.isDisposed() && generation === this.loadGeneration;
  }

  dispose() {
    this.loadGeneration += 1;
    this.currentDownload?.abort();
    this.currentDownload = null;
    this.geometry.dispose();
  }

  private async runLoad(input: LoadIfcInput, generation: number) {
    await this.host.initialize();
    if (!this.isCurrentLoad(generation)) return;

    const download = new AbortController();
    const { signal } = download;
    this.currentDownload = download;
    this.startSnapshot(input);
    const meshes = new FederatedMeshes(
      this.host,
      input.assetId,
      this.nextModelIndex++,
    );

    try {
      // Georeferencing and RTC are complete only when the geometry ends. Show the
      // first model progressively when its coordinates are the project's, and hold
      // the others until they can be placed.
      const progressive =
        !this.sceneOrigin &&
        this.host.projectFrame.keepsAuthoredCoordinates(input.assetId);
      const authored: MeshData[] = [];
      // Where the meshes of a progressive model go as they stream, when the
      // frame it was baked in is known before its geometry.
      const streamed: { placement: ScenePlacement | null } = {
        placement: null,
      };
      // Repeated shapes wait for the placement and enter the scene once.
      const instances: ModelInstances = { templates: [], occurrences: [] };
      const content = await this.read(input, {
        signal,
        onProcessing: () => {
          this.host.updateModelSnapshot(input.assetId, { phase: "processing" });
          this.host.updateSnapshot({ phase: "processing" });
        },
        onParserPercent: (parserPercent) => {
          if (!signal.aborted) this.host.updateSnapshot({ parserPercent });
        },
        onScenePercent: (percent) => {
          if (signal.aborted) return;
          // Hundreds of progress events arrive: only a new percent is published.
          if (percent !== this.modelSnapshot(input.assetId)?.percent)
            this.host.updateModelSnapshot(input.assetId, { percent });
        },
        reserveIds: (maxExpressId) => meshes.reserveIds(maxExpressId),
        onBakedFrame: (bakedFrame) => {
          // The first model defines the scene: its place follows from its frame
          // alone, unless positioning finds otherwise once the geometry ends.
          if (progressive)
            streamed.placement = createScenePlacement(
              null,
              bakedFrame,
              projectOrigin(null, bakedFrame),
            );
        },
        onMeshes: (batch) => {
          if (signal.aborted) return;
          for (const mesh of batch) authored.push(mesh);
          this.countMeshes(input.assetId, batch.length);
          if (progressive)
            meshes.add(
              streamed.placement ? batch.map(streamed.placement.place) : batch,
            );
        },
        onInstances: ({ templates, occurrences }) => {
          if (signal.aborted) return;
          for (const template of templates) instances.templates.push(template);
          for (const occurrence of occurrences)
            instances.occurrences.push(occurrence);
          this.countMeshes(input.assetId, occurrences.length);
        },
      });
      const placed = await this.position(
        input.assetId,
        content,
        [...authored, ...instanceAnchors(instances.occurrences)],
        signal,
      );
      // A model shown as it streamed may still have to move: a live parse
      // reveals a site-local bake's rotation only with its last event, and
      // another session may have pinned the project frame meanwhile.
      const move = placementMove(placed.placement.place);
      const shownInPlace = streamed.placement
        ? sameMove(placementMove(streamed.placement.place), move)
        : !placed.placement.moves;
      const replace = progressive && !shownInPlace;
      if (replace) meshes.withdraw();
      if (!progressive || replace)
        for (const batch of batches(authored, placedBatchSize)) {
          meshes.add(batch.map(placed.placement.place));
          await nextTask();
          signal.throwIfAborted();
        }
      meshes.addInstances(instances, move);
      this.sceneOrigin = placed.origin;
      await this.consolidateScene(signal);
      this.publish(input.assetId, content, meshes, placed);
    } catch (error) {
      if (!this.isCurrentLoad(generation)) return;

      download.abort();
      meshes.discard();
      this.reportFailure(input.assetId, error);
      throw error;
    } finally {
      if (this.isCurrentLoad(generation)) this.currentDownload = null;
    }
  }

  private read(
    { assetId, cache, downloadUrl, processing }: LoadIfcInput,
    session: IfcReadSession,
  ) {
    const { runtime } = this.host;
    return processing?.engine === "rust"
      ? readServerIfc(
          runtime.createServerClient(
            processing.serverBaseUrl,
            cache && { ...cache, assetId },
          ),
          session,
        )
      : readBrowserIfc(
          {
            fetch: runtime.fetch,
            parser: this.parser,
            geometry: this.geometry,
          },
          downloadUrl,
          session,
        );
  }

  private async position(
    assetId: string,
    { georeference, lengthUnitScale, bakedFrame, siteHeight }: IfcContent,
    meshes: readonly ModelAnchor[],
    signal: AbortSignal,
  ): Promise<PlacedModel & { origin: SpatialFrameOffset }> {
    const { transform, issues } = await this.host.projectFrame.position({
      assetId,
      georeference,
      lengthUnitScale,
      bakedFrame,
      siteHeight,
      meshes,
    });
    signal.throwIfAborted();
    const origin = this.sceneOrigin ?? projectOrigin(transform, bakedFrame);
    return {
      origin,
      placement: createScenePlacement(transform, bakedFrame, origin),
      issues,
    };
  }

  /**
   * Streaming fragments cannot be partitioned for per-entity transparency.
   * Consolidate them before enabling model controls, keeping the camera intact.
   */
  private async consolidateScene(signal: AbortSignal) {
    const { renderer } = this.host;
    const device = renderer.getGPUDevice();
    const pipeline = renderer.getPipeline();
    if (!device || !pipeline) return;
    await renderer.getScene().finalizeStreamingAsync(device, pipeline);
    signal.throwIfAborted();
    renderer.clearCaches();
  }

  private publish(
    assetId: string,
    content: IfcContent,
    meshes: FederatedMeshes,
    { placement, issues }: PlacedModel,
  ) {
    const { store, processing } = content;
    const bimIndex = this.host.runtime.createBimIndex(
      store,
      meshes.expressIds(),
    );
    this.host.models.set(assetId, {
      assetId,
      store,
      bimIndex,
      meshIds: meshes.ids,
      processing,
      modelIndex: meshes.modelIndex,
      sceneElevation: placement.elevation,
    });
    const activeModelId = this.host.getSnapshot().activeModelId ?? assetId;
    this.host.updateModelSnapshot(assetId, {
      phase: "ready",
      entityCount: store.entityCount,
      catalog: bimIndex.catalog,
      georeferencing: classifyIfcGeoreferencing(content.georeference),
      positioningIssues: issues,
      skippedElements: content.skippedElements,
    });
    this.host.onModelReady();
    if (activeModelId === assetId) {
      this.host.updateSnapshot({
        activeModelId,
        catalog: bimIndex.catalog,
        processing,
      });
    }
    this.host.renderer.requestRender();
    this.host.updateSnapshot({
      phase: "ready",
      parserPercent: 100,
      entityCount: this.host
        .getSnapshot()
        .models.reduce((count, model) => count + (model.entityCount ?? 0), 0),
      message: null,
    });
  }

  private startSnapshot({ assetId, fileName }: LoadIfcInput) {
    this.host.updateModelSnapshot(assetId, {
      assetId,
      fileName,
      phase: "downloading",
      meshCount: 0,
      percent: null,
      entityCount: null,
      message: null,
    });
    this.host.updateSnapshot({
      phase: "downloading",
      parserPercent: null,
      message: null,
    });
  }

  private reportFailure(assetId: string, error: unknown) {
    const message = errorMessage(error);
    this.countMeshes(assetId, -this.receivedMeshes(assetId));
    this.host.updateModelSnapshot(assetId, { phase: "error", message });
    this.host.updateSnapshot({
      phase: this.host.models.size ? "ready" : "error",
      message,
    });
  }

  private modelSnapshot(assetId: string) {
    return this.host
      .getSnapshot()
      .models.find((model) => model.assetId === assetId);
  }

  private receivedMeshes(assetId: string) {
    return this.modelSnapshot(assetId)?.meshCount ?? 0;
  }

  private countMeshes(assetId: string, count: number) {
    this.host.updateModelSnapshot(assetId, {
      meshCount: this.receivedMeshes(assetId) + count,
    });
    this.host.updateSnapshot({
      meshCount: this.host.getSnapshot().meshCount + count,
    });
  }
}
