import {
  measurementToProject,
  measurementFromProject,
} from "../measurement/measurement-coordinates";
import { MeasurementPicking } from "../measurement/measurement-picking";
import {
  captureSceneBcfViewpoint,
  applySceneBcfViewpoint,
  computeSceneBcfMarkers,
} from "../bcf/bcf-viewpoints";
import { FloorPlanGenerator } from "../floor-plan/floor-plan-generator";
import {
  FederationRegistry,
  type Renderer,
  type Vec3,
  type SectionPlaneAxis,
} from "@ifc-lite/renderer";
import type {
  BcfViewpointPayload,
  BcfComponent,
  BcfMarkerTopic,
  CreateBcfTopicInput,
} from "@mnemo/contracts/bcf";
import {
  defaultUserSettings,
  MIN_ISOLATION_CONTEXT_OPACITY,
  type UserSettings,
} from "@mnemo/contracts/user-settings";
import type {
  PointCloudGeoreference,
  PointCloudTransform,
} from "@mnemo/point-cloud-viewer-adapter";
import type { IfcBimQuery, IfcElementSummary } from "../loading/bim-index";
import {
  BimLayerVisibility,
  sameLayerEffect,
  type BimLayerState,
} from "./bim-layer-visibility";
import { DisplayHistory, type DisplayChange } from "./display-history";
import { ElementTables } from "../element-table/element-table";
import {
  IfcModelLoader,
  type LoadedIfcModel,
} from "../loading/ifc-model-loader";
import { ProjectFrame, type ProjectFrameOptions } from "../frame/project-frame";
import { pointCloudSceneMatrix } from "../frame/point-cloud-placement";
import {
  PointCloudLayers,
  type PointCloudPlacement,
} from "./point-cloud-layers";
import { switchProjectionAtVisibleSurface } from "./projection-switch";
import {
  configureLargeModelRendering,
  MovementPacing,
  restoreEvictedBatches,
} from "./large-model-rendering";
import { GpuFrameBacklog } from "./gpu-frame-backlog";
import { HiddenIfcClasses } from "./hidden-ifc-classes";
import { startRenderer } from "./renderer-start";
import { groundAnchor } from "./navigation-anchor";
import { SceneInteractions } from "./scene-interactions";
import {
  maxPixelRatio,
  opaqueElementIds,
  renderStyleFilter,
  renderStyleOptions,
  sectionCapStyleOptions,
  whiteElement,
} from "./render-style";
import { entityBounds } from "./entity-bounds";
import { StableIdSet } from "./stable-id-set";
import { SectionCaps } from "../section/section-caps";
import { SectionController } from "../section/section-controller";
import { createDefaultRuntime } from "./viewer-runtime";
import { createEmptyViewerSnapshot } from "./viewer-snapshot";
import type {
  BimLayerTarget,
  CapturedBcfViewpoint,
  IfcModelSnapshot,
  IfcSectionSnapshot,
  IfcViewerRuntime,
  IfcViewerSnapshot,
  IfcVisualPlan,
  LayerVisibility,
  LoadIfcInput,
  LoadPointCloudInput,
  PointCloudSnapshot,
} from "./viewer-types";

const maxCanvasDimension = 8_192;

/** A frame of the interactive loop, or one drawn to be copied (BCF snapshot). */
type SceneFrame =
  { kind: "interactive"; moving: boolean } | { kind: "capture" };

export type ViewerPresetView = Parameters<
  ReturnType<Renderer["getCamera"]>["setPresetView"]
>[0];

export type ViewerCameraRotation = ReturnType<
  ReturnType<Renderer["getCamera"]>["getRotation"]
>;

/** Where the anchor of the gesture in progress shows on the canvas, in CSS pixels. */
export type ViewerNavigationAnchor = { x: number; y: number };
export type ViewerProjectionMode = ReturnType<
  ReturnType<Renderer["getCamera"]>["getProjectionMode"]
>;

export type {
  BimLayerTarget,
  CapturedBcfViewpoint,
  IfcElementDetails,
  IfcModelSnapshot,
  IfcProcessingEngine,
  IfcProcessingSnapshot,
  IfcSectionSnapshot,
  IfcPropertyValue,
  IfcValueItem,
  IfcValueSet,
  IfcViewerPhase,
  IfcViewerRuntime,
  IfcViewerSnapshot,
  IfcVisualColorGroup,
  IfcVisualMode,
  IfcVisualPlan,
  IfcVisualSnapshot,
  LayerVisibility,
  LoadIfcInput,
  LoadPointCloudInput,
  PointCloudOptionsSnapshot,
  PointCloudPhase,
  PointCloudSnapshot,
} from "./viewer-types";

function alignCanvasWidth(width: number) {
  return Math.min(
    maxCanvasDimension,
    Math.max(64, Math.floor(Math.max(1, width) / 64) * 64),
  );
}

function clampCanvasHeight(height: number) {
  return Math.min(maxCanvasDimension, Math.max(1, Math.floor(height)));
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Le chargement de la maquette a échoué.";
}

export class IfcViewerController {
  private readonly renderer: Renderer;
  private readonly measurementPicking: MeasurementPicking;
  private measurementPickHandler: ((x: number, y: number) => void) | null =
    null;
  private readonly floorPlans = new FloorPlanGenerator();
  private readonly modelLoader: IfcModelLoader;
  private readonly listeners = new Set<(snapshot: IfcViewerSnapshot) => void>();
  private readonly cameraRotationListeners = new Set<
    (rotation: ViewerCameraRotation) => void
  >();
  private lastCameraRotation: ViewerCameraRotation | null = null;
  private readonly navigationAnchorListeners = new Set<
    (anchor: ViewerNavigationAnchor | null) => void
  >();
  private lastNavigationAnchor: ViewerNavigationAnchor | null = null;
  private readonly projectionModeListeners = new Set<
    (mode: ViewerProjectionMode) => void
  >();
  private lastProjectionMode: ViewerProjectionMode | null = null;
  private readonly runtime: IfcViewerRuntime;
  private readonly federation = new FederationRegistry();
  private readonly models = new Map<string, LoadedIfcModel>();
  private snapshot: IfcViewerSnapshot = createEmptyViewerSnapshot();
  readonly elementTables = new ElementTables({
    models: () => this.models.values(),
    modelName: (assetId) =>
      this.snapshot.models.find((model) => model.assetId === assetId)
        ?.fileName ?? "",
  });
  private initialization: Promise<void> | null = null;
  private resizeObserver: Pick<
    ResizeObserver,
    "observe" | "disconnect"
  > | null = null;
  private frameHandle: number | null = null;
  private lastFrameTime: number | null = null;
  private readonly frameHiddenIds = new StableIdSet();
  private readonly frameSelectedIds = new StableIdSet();
  private readonly movementPacing = new MovementPacing();
  private readonly gpuBacklog = new GpuFrameBacklog();
  private wasMoving = false;
  private unsubscribeDeviceLoss: (() => void) | null = null;
  private disposed = false;
  private readonly interactions: SceneInteractions;
  private readonly sections: SectionController;
  private readonly sectionCaps: SectionCaps;
  private selectionGeneration = 0;
  private hiddenIds = new Set<number>();
  private readonly layerVisibility: BimLayerVisibility;
  private readonly hiddenClasses: HiddenIfcClasses;
  private isolatedIds: Set<number> | null = null;
  private ghostExceptIds: Set<number> | null = null;
  private colorOverrides = new Map<number, [number, number, number, number]>();
  private selectionIsolationBase: IfcVisualPlan | null = null;
  /** The plan a displayed BCF viewpoint replaced, restored when it closes. */
  private bcfViewpointBase: IfcVisualPlan | null = null;
  private readonly pointCloudLayers: PointCloudLayers;
  private readonly projectFrame: ProjectFrame;
  private readonly displayHistory = new DisplayHistory((history) =>
    this.updateSnapshot({ history }),
  );
  private projectionSwitchGeneration = 0;
  private userSettings = defaultUserSettings;
  /** The elements the black and white style paints; null until asked, and after a load. */
  private whiteElementIds: Set<number> | null = null;
  private renderStyleOptions = renderStyleOptions(defaultUserSettings);
  private backgroundColor: [number, number, number, number] = [
    0.97, 0.97, 0.985, 1,
  ];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    runtime: IfcViewerRuntime = createDefaultRuntime(),
    projectFrame: ProjectFrameOptions = {},
  ) {
    this.runtime = runtime;
    this.renderer = runtime.createRenderer(canvas);
    this.measurementPicking = new MeasurementPicking(this.renderer);
    this.projectFrame = new ProjectFrame(projectFrame, (north) =>
      this.updateSnapshot({ north }),
    );
    this.modelLoader = new IfcModelLoader({
      renderer: this.renderer,
      federation: this.federation,
      models: this.models,
      projectFrame: this.projectFrame,
      runtime,
      initialize: () => this.init(),
      isDisposed: () => this.disposed,
      getSnapshot: () => this.snapshot,
      updateSnapshot: (update) => this.updateSnapshot(update),
      updateModelSnapshot: (assetId, update) =>
        this.updateModelSnapshot(assetId, update),
      onModelReady: () => {
        this.whiteElementIds = null;
        this.syncColorOverrides();
        this.sectionCaps.geometryChanged();
        this.layerVisibility.rebuild();
        this.hiddenClasses.rebuild();
        // The first model fixes the scene origin, and may define the frame.
        void this.pointCloudLayers.refreshPlacements();
      },
    });
    this.layerVisibility = new BimLayerVisibility(this.models, this.federation);
    this.hiddenClasses = new HiddenIfcClasses(this.models, this.federation);
    this.hiddenClasses.apply(this.userSettings);
    this.pointCloudLayers = new PointCloudLayers({
      renderer: this.renderer,
      canvas,
      runtime,
      initialize: () => this.init(),
      isDisposed: () => this.disposed,
      onSnapshot: (assetId, update) =>
        this.updatePointCloudSnapshot(assetId, update),
      onRemove: (assetId) =>
        this.updateSnapshot({
          pointClouds: this.snapshot.pointClouds.filter(
            (pointCloud) => pointCloud.assetId !== assetId,
          ),
        }),
      placePointCloud: (georeference) => this.placePointCloud(georeference),
    });
    this.sections = new SectionController(
      this.renderer,
      (section) => this.updateSnapshot({ section }),
      () => ({
        hiddenIds: this.allHiddenIds(),
        isolatedIds: this.isolatedIds,
      }),
    );
    this.sectionCaps = new SectionCaps(
      { renderer: this.renderer, models: this.models },
      {
        onNotice: (sectionCapNotice) => {
          if (sectionCapNotice !== this.snapshot.sectionCapNotice)
            this.updateSnapshot({ sectionCapNotice });
        },
        onFilled: (sectionCapPolygons) => {
          if (sectionCapPolygons !== this.snapshot.sectionCapPolygons)
            this.updateSnapshot({ sectionCapPolygons });
        },
      },
    );
    this.interactions = new SceneInteractions({
      canvas,
      renderer: this.renderer,
      onPick: (x, y, additive) => this.pickEntity(x, y, additive),
      findAnchor: (x, y) => this.findNavigationAnchor(x, y),
      getCursor: () => (this.measurementPickHandler ? "crosshair" : "grab"),
    });
  }

  subscribe(listener: (snapshot: IfcViewerSnapshot) => void) {
    this.listeners.add(listener);
    listener(this.snapshot);

    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeCameraRotation(listener: (rotation: ViewerCameraRotation) => void) {
    if (this.disposed) return () => undefined;
    this.cameraRotationListeners.add(listener);
    const rotation = this.renderer.getCamera().getRotation();
    this.lastCameraRotation = rotation;
    listener(rotation);

    return () => {
      this.cameraRotationListeners.delete(listener);
    };
  }

  /** Follow the point a rotation, a pan or a zoom holds on to; null between gestures. */
  subscribeNavigationAnchor(
    listener: (anchor: ViewerNavigationAnchor | null) => void,
  ) {
    if (this.disposed) return () => undefined;
    this.navigationAnchorListeners.add(listener);
    listener(this.lastNavigationAnchor);

    return () => {
      this.navigationAnchorListeners.delete(listener);
    };
  }

  subscribeProjectionMode(listener: (mode: ViewerProjectionMode) => void) {
    if (this.disposed) return () => undefined;
    this.projectionModeListeners.add(listener);
    const mode = this.renderer.getCamera().getProjectionMode();
    this.lastProjectionMode = mode;
    listener(mode);

    return () => {
      this.projectionModeListeners.delete(listener);
    };
  }

  getSnapshot() {
    return this.snapshot;
  }

  getSectionBounds() {
    return this.sections.bounds;
  }

  setSectionAxis(axis: SectionPlaneAxis) {
    this.sections.setAxis(axis);
  }

  setSectionPosition(position: number) {
    this.sections.setPosition(position);
  }

  setSectionCustomDistance(distance: number) {
    this.sections.setCustomDistance(distance);
  }

  onMeasurementPick(handler: (x: number, y: number) => void) {
    this.measurementPicking.reset();
    this.measurementPickHandler = handler;
    this.canvas.style.cursor = "crosshair";
    return () => {
      if (this.measurementPickHandler === handler) {
        this.measurementPickHandler = null;
        this.canvas.style.cursor = "grab";
        this.measurementPicking.reset();
      }
    };
  }

  pickMeasurementPoint(x: number, y: number, magnetic: boolean) {
    if (this.disposed || this.snapshot.phase !== "ready") return null;
    return this.measurementPicking.pick(x, y, magnetic, {
      hiddenIds: this.allHiddenIds(),
      isolatedIds: this.isolatedIds,
    });
  }

  measurementToProject(point: { x: number; y: number; z: number }) {
    return measurementToProject(point, this.modelLoader.renderOrigin);
  }

  measurementFromProject(point: { x: number; y: number; z: number }) {
    return measurementFromProject(point, this.modelLoader.renderOrigin);
  }

  getMeasurementRay(x: number, y: number) {
    const bounds = this.canvas.getBoundingClientRect();
    if (this.disposed || bounds.width <= 0 || bounds.height <= 0) return null;
    return this.renderer
      .getCamera()
      .unprojectToRay(x, y, bounds.width, bounds.height);
  }

  projectWorldPoint(point: { x: number; y: number; z: number }) {
    return this.projectWorldPoints([point])[0] ?? null;
  }

  projectWorldPoints(points: readonly { x: number; y: number; z: number }[]) {
    const bounds = this.canvas.getBoundingClientRect();
    if (
      bounds.width <= 0 ||
      bounds.height <= 0 ||
      this.canvas.width <= 0 ||
      this.canvas.height <= 0
    ) {
      return points.map(() => null);
    }
    const camera = this.renderer.getCamera();
    return points.map((point) => {
      const projected = camera.projectToScreen(
        point,
        this.canvas.width,
        this.canvas.height,
      );
      return projected
        ? {
            x: projected.x * (bounds.width / this.canvas.width),
            y: projected.y * (bounds.height / this.canvas.height),
          }
        : null;
    });
  }

  setSectionFlipped(flipped: boolean) {
    this.sections.setFlipped(flipped);
  }

  showSectionPlane() {
    const previous = this.sections.snapshot.active;
    this.sections.showPlane();
    if (previous !== "plane")
      this.recordSectionToggle("Afficher le plan de coupe", previous, "plane");
  }

  showSectionBox() {
    const previous = this.sections.snapshot.active;
    const shown = this.sections.showBox();
    if (previous !== "box" && this.sections.snapshot.active === "box")
      this.recordSectionToggle("Afficher la boîte de coupe", previous, "box");
    return shown;
  }

  fitSectionBox() {
    return this.sections.fitBox();
  }

  moveSectionBoxFace(axis: 0 | 1 | 2, side: "min" | "max", value: number) {
    this.sections.moveBoxFace(axis, side, value);
  }

  startSectionPick(mode: "face" | "two-point") {
    this.sections.startPick(mode);
  }

  sectionThroughPoints(start: Vec3, end: Vec3) {
    this.recordSection("Couper selon le tracé", () =>
      this.sections.sectionThroughPoints(start, end),
    );
  }

  cancelSectionPick() {
    this.sections.cancelPick();
  }

  hideSection() {
    const previous = this.sections.snapshot.active;
    this.sections.hide();
    if (previous) this.recordSectionToggle("Masquer la coupe", previous, null);
  }

  resetSection() {
    this.recordSection("Réinitialiser la coupe", () => this.sections.reset());
  }

  /** Undo the last display change: visibility, isolation or section. */
  undoDisplay() {
    this.displayHistory.undo();
  }

  redoDisplay() {
    this.displayHistory.redo();
  }

  /** Add a display change made outside the controller, such as a cloud's visibility. */
  recordDisplayChange(change: DisplayChange) {
    this.displayHistory.record(change);
  }

  /** Undo and redo the display changes made by `run` together. */
  groupDisplayChanges(label: string, run: () => void) {
    this.displayHistory.group(label, run);
  }

  /** Toggling keeps the plane or box as it was moved since, unlike a captured state. */
  private recordSectionToggle(
    label: string,
    before: IfcSectionSnapshot["active"],
    after: IfcSectionSnapshot["active"],
  ) {
    const show = (active: IfcSectionSnapshot["active"]) => {
      if (active === "plane") this.sections.showPlane();
      else if (active === "box") this.sections.showBox();
      else this.sections.hide();
    };
    this.displayHistory.record({
      label,
      undo: () => show(before),
      redo: () => show(after),
    });
  }

  private recordSection(label: string, change: () => void) {
    const before = this.sections.snapshot;
    change();
    const after = this.sections.snapshot;
    if (after === before) return;
    this.displayHistory.record({
      label,
      undo: () => this.sections.restore(before),
      redo: () => this.sections.restore(after),
    });
  }

  getStore() {
    const activeId = this.snapshot.activeModelId;
    return activeId ? (this.models.get(activeId)?.store ?? null) : null;
  }

  queryBim(query: IfcBimQuery): IfcElementSummary[] {
    const activeId = this.snapshot.activeModelId;
    return activeId
      ? (this.models.get(activeId)?.bimIndex.query(query) ?? [])
      : [];
  }

  countBim(query: IfcBimQuery, assetId = this.snapshot.activeModelId): number {
    const activeId = assetId;
    return activeId
      ? (this.models.get(activeId)?.bimIndex.count(query) ?? 0)
      : 0;
  }

  findBimIds(
    query: IfcBimQuery,
    assetId = this.snapshot.activeModelId,
  ): number[] {
    const activeId = assetId;
    if (!activeId) return [];
    return (this.models.get(activeId)?.bimIndex.findIds(query) ?? []).map(
      (id) => this.federation.toGlobalId(activeId, id),
    );
  }

  setActiveModel(assetId: string) {
    const model = this.models.get(assetId);
    if (!model || this.snapshot.activeModelId === assetId) return;
    this.selectEntity(null);
    this.updateSnapshot({
      activeModelId: assetId,
      catalog: model.bimIndex.catalog,
      processing: model.processing,
    });
  }

  getBimElements(
    assetId: string,
    storeyId: number | null,
    offset = 0,
    limit = 100,
    ifcClass?: string,
  ): IfcElementSummary[] {
    const model = this.models.get(assetId);
    if (!model) return [];
    return model.bimIndex.queryPage(storeyId, offset, limit, ifcClass);
  }

  getBimElement(assetId: string, expressId: number) {
    return this.models.get(assetId)?.bimIndex.getElement(expressId) ?? null;
  }

  getBimClasses(assetId: string, storeyId: number | null) {
    const classes =
      this.models.get(assetId)?.bimIndex.classesForStorey(storeyId) ?? [];
    return classes.filter(
      ({ ifcClass }) => !this.hiddenClasses.hides(ifcClass),
    );
  }

  getLayerVisibility(assetId: string, target: BimLayerTarget): LayerVisibility {
    return this.layerVisibility.get(assetId, target);
  }

  getLayerExceptionCount(assetId: string, target: BimLayerTarget): number {
    return this.layerVisibility.exceptionCount(assetId, target);
  }

  setLayerVisibility(
    assetId: string,
    target: BimLayerTarget,
    mode: LayerVisibility,
  ) {
    const before = this.layerVisibility.capture();
    if (!this.layerVisibility.set(assetId, target, mode)) return;
    this.syncColorOverrides();
    this.updateModelSnapshot(assetId, {});
    this.renderer.requestRender();
    this.recordLayers(
      layerVisibilityLabel(
        mode,
        target,
        this.snapshot.models.find((model) => model.assetId === assetId)
          ?.fileName,
      ),
      before,
    );
  }

  resetLayerVisibility() {
    if (this.disposed) return;
    const before = this.layerVisibility.capture();
    this.layerVisibility.reset();
    this.updateSnapshot({});
    this.renderer.requestRender();
    this.recordLayers("Rétablir la visibilité des maquettes", before);
  }

  private recordLayers(label: string, before: BimLayerState) {
    const after = this.layerVisibility.capture();
    if (sameLayerEffect(before, after)) return;
    this.displayHistory.record({
      label,
      undo: () => this.restoreLayers(before),
      redo: () => this.restoreLayers(after),
    });
  }

  private restoreLayers(state: BimLayerState) {
    this.layerVisibility.restore(state);
    this.syncColorOverrides();
    this.updateSnapshot({});
    this.renderer.requestRender();
  }

  init() {
    if (this.disposed) {
      return Promise.reject(new Error("The IFC viewer has been disposed"));
    }

    this.initialization ??= this.initialize();
    return this.initialization;
  }

  loadIfc(input: LoadIfcInput) {
    this.floorPlans.clear();
    this.sectionCaps.geometryChanged();
    return this.modelLoader.load(input);
  }

  loadPointCloud(input: LoadPointCloudInput) {
    return this.pointCloudLayers.load(input);
  }

  removePointCloud(assetId: string) {
    this.pointCloudLayers.remove(assetId);
  }

  setPointCloudPointSize(pointSize: number) {
    const normalized = Math.min(12, Math.max(1, pointSize));
    this.renderer.setPointCloudOptions({ pointSize: normalized });
    this.updateSnapshot({ pointCloudOptions: { pointSize: normalized } });
    this.renderer.requestRender();
  }

  setBackgroundColor(color: [number, number, number, number]) {
    this.backgroundColor = color;
    this.renderer.requestRender();
  }

  /** Display preferences of the account: outside the display history. */
  applyUserSettings(settings: UserSettings) {
    const previous = this.userSettings;
    this.userSettings = settings;
    if (settings.renderStyle !== previous.renderStyle)
      this.syncColorOverrides();
    if (
      settings.isolationContext !== previous.isolationContext ||
      settings.isolationContextOpacity !== previous.isolationContextOpacity
    )
      this.setIsolationContext(
        settings.isolationContext,
        settings.isolationContextOpacity,
      );
    this.renderStyleOptions = renderStyleOptions(settings);
    this.canvas.style.filter = renderStyleFilter(settings.renderStyle);
    this.sections.setCapsShown(settings.sectionCaps);
    this.sections.setCapStyle(sectionCapStyleOptions(settings.sectionCapStyle));
    // The explorer lists its classes from the controller: tell it they changed.
    if (this.hiddenClasses.apply(settings)) this.updateSnapshot({});
    // Also asks for the frame that shows the other settings.
    this.renderer.setMaxPixelRatio(maxPixelRatio(settings.displayQuality));
  }

  setPointCloudPointBudget(pointBudget: number) {
    this.pointCloudLayers.setBudget(pointBudget);
  }

  setPointCloudTransform(assetId: string, transform: PointCloudTransform) {
    this.pointCloudLayers.setTransform(assetId, transform);
  }
  async captureBcfViewpoint(
    components?: CreateBcfTopicInput["components"],
  ): Promise<CapturedBcfViewpoint> {
    // The capture shows the cut surfaces of the section as it is now.
    this.syncSectionCaps(this.frameHiddenIds.of(...this.hiddenIdSources()));
    await this.sectionCaps.settled();
    return captureSceneBcfViewpoint(this.bcfContext(), components);
  }

  /** Shows a viewpoint over the current filters, which it keeps to restore. */
  applyBcfViewpoint(data: BcfViewpointPayload, targetDistance: number) {
    const base =
      this.bcfViewpointBase ??
      this.selectionIsolationBase ??
      this.getVisualPlan();
    return applySceneBcfViewpoint(
      {
        ...this.bcfContext(),
        applyVisualPlan: (plan) => {
          this.selectionIsolationBase = null;
          this.bcfViewpointBase = base;
          this.commitVisualPlan(plan, false);
        },
      },
      data,
      targetDistance,
    );
  }

  clearBcfViewpoint() {
    const previous = this.bcfViewpointBase;
    if (!previous) return;
    this.selectionIsolationBase = null;
    this.bcfViewpointBase = null;
    this.commitVisualPlan(previous, false);
  }

  /** Frame the whole scene from the orientation it has on load. */
  fitToView() {
    if (
      !this.disposed &&
      (this.snapshot.meshCount > 0 ||
        this.snapshot.pointClouds.some((cloud) => cloud.pointCount > 0))
    ) {
      const camera = this.renderer.getCamera();
      // IFC-Lite's fit keeps the up vector of a top or bottom view, which
      // would roll the scene. The renderer is Y up.
      camera.setUp(0, 1, 0);
      camera.setOrbitCenter(null);
      this.renderer.fitToView();
      this.renderer.requestRender();
    }
  }

  /** Frame what is displayed: hidden, filtered-out and transparent elements do not count. */
  frameVisible() {
    if (this.disposed) return;
    const camera = this.renderer.getCamera();
    const bounds =
      this.visibleElementBounds() ??
      camera.getSceneBounds() ??
      this.renderer.getScene().getBounds();
    if (!bounds) return;
    camera.setOrbitCenter(null);
    void camera.zoomExtent(bounds.min, bounds.max, 0);
    this.renderer.requestRender();
  }

  /**
   * The box of the IFC elements drawn opaque, or null when none is hidden or
   * transparent: the scene bounds then cover them, point clouds included.
   */
  private visibleElementBounds() {
    const hiddenIds = this.hiddenIds;
    const layerHiddenIds = this.layerVisibility.hiddenIds;
    const isolatedIds = this.isolatedIds;
    const opaqueIds = this.opaqueIds();
    const everythingOpaque =
      !hiddenIds.size && !layerHiddenIds.size && !isolatedIds && !opaqueIds;
    if (everythingOpaque) return null;
    const scene = this.renderer.getScene();
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    let found = false;
    for (const model of this.models.values()) {
      for (const id of model.meshIds) {
        if (hiddenIds.has(id) || layerHiddenIds.has(id)) continue;
        if (isolatedIds && !isolatedIds.has(id)) continue;
        if (opaqueIds && !opaqueIds.has(id)) continue;
        const bounds = entityBounds(scene, id);
        if (!bounds) continue;
        found = true;
        for (const axis of ["x", "y", "z"] as const) {
          min[axis] = Math.min(min[axis], bounds.min[axis]);
          max[axis] = Math.max(max[axis], bounds.max[axis]);
        }
      }
    }
    return found ? { min, max } : null;
  }

  setPresetView(view: ViewerPresetView) {
    if (this.disposed) return;

    const camera = this.renderer.getCamera();
    const bounds =
      camera.getSceneBounds() ?? this.renderer.getScene().getBounds();
    if (!bounds) return;

    camera.setPresetView(view, bounds);
    this.renderer.requestRender();
  }

  generateFloorPlan(assetId: string, storeyId: number) {
    return this.floorPlans.generate(
      {
        disposed: this.disposed,
        models: this.models,
        renderer: this.renderer,
        federation: this.federation,
      },
      assetId,
      storeyId,
    );
  }

  cancelFloorPlan() {
    this.floorPlans.cancel();
  }

  orbitFromViewCube(deltaX: number, deltaY: number) {
    if (this.disposed) return;
    this.renderer.getCamera().orbit(deltaX, deltaY, false);
    this.renderer.requestRender();
  }

  async setProjectionMode(mode: ViewerProjectionMode) {
    if (this.disposed) return;
    const generation = ++this.projectionSwitchGeneration;
    const changed = await switchProjectionAtVisibleSurface({
      renderer: this.renderer,
      canvas: this.canvas,
      mode,
      hiddenIds: this.allHiddenIds(),
      isolatedIds: this.isolatedIds,
      isCurrent: () =>
        !this.disposed && generation === this.projectionSwitchGeneration,
    });
    if (!changed) return;
    this.renderer.requestRender();
    this.notifyProjectionMode(this.renderer.getCamera().getProjectionMode());
  }

  frameModel(assetId: string) {
    const model = this.models.get(assetId);
    if (this.disposed || !model) return;
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    let found = false;
    for (const id of model.meshIds) {
      const bounds = entityBounds(this.renderer.getScene(), id);
      if (!bounds) continue;
      found = true;
      for (const axis of ["x", "y", "z"] as const) {
        min[axis] = Math.min(min[axis], bounds.min[axis]);
        max[axis] = Math.max(max[axis], bounds.max[axis]);
      }
    }
    if (!found) return;
    void this.renderer.getCamera().frameBounds(min, max);
    this.renderer.requestRender();
  }

  /** Frame every selected element, across models. */
  frameSelection() {
    if (this.disposed) return;
    const scene = this.renderer.getScene();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const { assetId, expressId } of this.snapshot.selectedElements) {
      const bounds = scene.getEntityBoundingBox(
        this.federation.toGlobalId(assetId, expressId),
      );
      if (!bounds) continue;
      (["x", "y", "z"] as const).forEach((axis, index) => {
        min[index] = Math.min(min[index]!, bounds.min[axis]);
        max[index] = Math.max(max[index]!, bounds.max[axis]);
      });
    }
    if (!Number.isFinite(min[0])) return;
    const [minX, minY, minZ] = min as [number, number, number];
    const [maxX, maxY, maxZ] = max as [number, number, number];
    void this.renderer
      .getCamera()
      .frameBounds(
        { x: minX, y: minY, z: minZ },
        { x: maxX, y: maxY, z: maxZ },
      );
    this.renderer.requestRender();
  }

  selectEntity(
    expressId: number | null,
    orbitCenter?: { x: number; y: number; z: number },
    additive = false,
  ) {
    if (expressId === null) {
      if (additive) return;
      this.selectedEntityIds.clear();
      this.bcfPreviewIds.clear();
      this.focusEntity(null);
    } else if (this.snapshot.activeModelId) {
      this.selectModelEntity(
        this.snapshot.activeModelId,
        expressId,
        additive,
        orbitCenter,
      );
    }
  }

  selectModelEntity(
    assetId: string,
    expressId: number,
    additive = false,
    orbitCenter?: { x: number; y: number; z: number },
  ) {
    if (!this.models.has(assetId)) return;
    this.bcfPreviewIds.clear();
    const id = this.federation.toGlobalId(assetId, expressId);
    if (!additive) this.selectedEntityIds.clear();
    if (additive && this.selectedEntityIds.has(id))
      this.selectedEntityIds.delete(id);
    else this.selectedEntityIds.add(id);
    const focusId = this.selectedEntityIds.has(id)
      ? id
      : [...this.selectedEntityIds].at(-1);
    const focus =
      focusId === undefined ? null : this.federation.fromGlobalId(focusId);
    if (focus && focus.modelId !== this.snapshot.activeModelId) {
      const model = this.models.get(focus.modelId)!;
      this.updateSnapshot({
        activeModelId: focus.modelId,
        catalog: model.bimIndex.catalog,
        processing: model.processing,
      });
    }
    this.focusEntity(
      focus?.expressId ?? null,
      this.selectedEntityIds.has(id) ? orbitCenter : undefined,
    );
  }

  private selectedElements() {
    return [...this.selectedEntityIds].flatMap((id) => {
      const target = this.federation.fromGlobalId(id);
      return target
        ? [{ assetId: target.modelId, expressId: target.expressId }]
        : [];
    });
  }

  private focusEntity(
    expressId: number | null,
    orbitCenter?: { x: number; y: number; z: number },
  ) {
    const generation = ++this.selectionGeneration;

    if (expressId === null) {
      this.renderer.getCamera().setOrbitCenter(null);
      this.updateSnapshot({
        selection: null,
        selectedElements: [],
        selectionPhase: "idle",
        selectionMessage: null,
      });
      this.renderer.requestRender();
      return;
    }

    const modelId = this.snapshot.activeModelId;
    const store = modelId ? this.models.get(modelId)?.store : null;
    if (!store || !modelId) return;

    this.updateSnapshot({
      selectionPhase: "loading",
      selectionMessage: null,
    });

    try {
      const selection = this.runtime.readElementDetails(store, expressId);
      if (generation !== this.selectionGeneration || this.disposed) return;

      if (!selection) {
        this.selectEntity(null);
        return;
      }

      const center = this.entityOrbitCenter(
        this.federation.toGlobalId(modelId, expressId),
        orbitCenter,
      );
      this.renderer.getCamera().setOrbitCenter(center);
      this.updateSnapshot({
        selection,
        selectedElements: this.selectedElements(),
        selectionPhase: "ready",
        selectionMessage: null,
      });
      this.renderer.requestRender();
    } catch (error) {
      if (generation !== this.selectionGeneration || this.disposed) return;
      this.selectedEntityIds.clear();
      this.updateSnapshot({
        selection: null,
        selectedElements: [],
        selectionPhase: "error",
        selectionMessage: errorMessage(error),
      });
      this.renderer.requestRender();
    }
  }

  isolate(query: IfcBimQuery, label?: string) {
    const ids = this.findBimIds(query);
    const visual = this.snapshot.visual;
    this.applyVisualPlan({
      ...this.getVisualPlan(),
      focusIds: ids,
      showContext: visual.showContext,
      contextOpacity: visual.contextOpacity,
      label: label ?? "Isolation BIM",
    });
  }

  hide(query: IfcBimQuery, label?: string) {
    const ids = this.findBimIds(query);
    const current = this.getVisualPlan();
    this.applyVisualPlan({
      ...current,
      hiddenIds: new Set([...(current.hiddenIds ?? []), ...ids]),
      label: label ?? "Éléments masqués",
    });
  }

  color(
    query: IfcBimQuery,
    color: readonly [number, number, number, number],
    label?: string,
  ) {
    const ids = this.findBimIds(query);
    const current = this.getVisualPlan();
    this.applyVisualPlan({
      ...current,
      colors: [...(current.colors ?? []), { ids, color }],
      label: label ?? "Coloration BIM",
    });
  }

  /** The account's preference: it also reaches the plans kept to be restored. */
  private setIsolationContext(showContext: boolean, contextOpacity: number) {
    const context = { showContext, contextOpacity };
    if (this.selectionIsolationBase) {
      this.selectionIsolationBase = {
        ...this.selectionIsolationBase,
        ...context,
      };
    }
    if (this.bcfViewpointBase) {
      // A viewpoint shows its own components only, until it is left.
      this.bcfViewpointBase = { ...this.bcfViewpointBase, ...context };
      return;
    }
    const focusIds = this.ghostExceptIds ?? this.isolatedIds;
    const previousContext = this.ghostExceptIds;
    this.isolatedIds = focusIds && !showContext ? focusIds : null;
    this.ghostExceptIds = focusIds && showContext ? focusIds : null;
    if (previousContext !== this.ghostExceptIds) this.syncColorOverrides();
    this.updateSnapshot({ visual: { ...this.snapshot.visual, ...context } });
    this.renderer.requestRender();
  }

  applyVisualPlan(
    plan: IfcVisualPlan,
    options: { preserveSelectionIsolation?: boolean } = {},
  ) {
    const revision = this.snapshot.visualRevision + 1;
    if (options.preserveSelectionIsolation && this.selectionIsolationBase) {
      const ids = [...(this.ghostExceptIds ?? this.isolatedIds ?? [])];
      this.selectionIsolationBase = plan;
      this.commitSelectionIsolation(plan, ids, revision);
      return;
    }
    this.selectionIsolationBase = null;
    this.bcfViewpointBase = null;
    this.commitVisualPlan(plan, false, revision);
  }

  isolateSelection() {
    if (this.disposed) return;
    const ids = [...this.selectedEntityIds].filter(
      (id) =>
        this.federation.fromGlobalId(id)?.modelId ===
        this.snapshot.activeModelId,
    );
    if (!ids.length) return;
    const previous = this.isolatedSelection();
    this.isolateIds(ids);
    // Commands rather than captured plans, so that filters changed since stay.
    this.displayHistory.record({
      label: "Isoler la sélection",
      undo: () =>
        previous ? this.isolateIds(previous) : this.clearSelectionIsolation(),
      redo: () => this.isolateIds(ids),
    });
  }

  private isolateIds(ids: number[]) {
    this.selectionIsolationBase ??= this.getVisualPlan();
    this.commitSelectionIsolation(this.selectionIsolationBase, ids);
  }

  /** The elements isolated from the selection, if any. */
  private isolatedSelection() {
    if (!this.selectionIsolationBase) return null;
    return [...(this.ghostExceptIds ?? this.isolatedIds ?? [])];
  }

  private commitSelectionIsolation(
    plan: IfcVisualPlan,
    ids: number[],
    revision = this.snapshot.visualRevision,
  ) {
    const selected = new Set(ids);
    this.commitVisualPlan(
      {
        ...plan,
        focusIds: ids,
        hiddenIds: [...(plan.hiddenIds ?? [])].filter(
          (id) => !selected.has(id),
        ),
        label: "Sélection isolée",
      },
      true,
      revision,
    );
  }

  clearSelectionIsolation() {
    const previous = this.selectionIsolationBase;
    if (!previous) return;
    const isolated = this.isolatedSelection() ?? [];
    this.selectionIsolationBase = null;
    this.commitVisualPlan(previous, false);
    this.displayHistory.record({
      label: "Quitter l’isolation",
      undo: () => this.isolateIds(isolated),
      redo: () => this.clearSelectionIsolation(),
    });
  }

  private commitVisualPlan(
    plan: IfcVisualPlan,
    selectionIsolationActive: boolean,
    visualRevision = this.snapshot.visualRevision,
  ) {
    this.hiddenIds = new Set(plan.hiddenIds ?? []);
    const focusIds = plan.focusIds ? new Set(plan.focusIds) : null;
    const showContext = plan.showContext ?? this.snapshot.visual.showContext;
    const contextOpacity = Math.min(
      0.9,
      Math.max(
        MIN_ISOLATION_CONTEXT_OPACITY,
        plan.contextOpacity ?? this.snapshot.visual.contextOpacity,
      ),
    );
    this.isolatedIds = focusIds && !showContext ? focusIds : null;
    this.ghostExceptIds = focusIds && showContext ? focusIds : null;
    this.colorOverrides = new Map();

    for (const group of plan.colors ?? []) {
      const color = [...group.color] as [number, number, number, number];
      for (const expressId of group.ids) {
        this.colorOverrides.set(expressId, color);
      }
    }

    this.syncColorOverrides();
    this.updateSnapshot({
      selectionIsolationActive,
      bcfViewpointActive: this.bcfViewpointBase !== null,
      visualRevision,
      visual: {
        mode: focusIds
          ? "isolate"
          : this.hiddenIds.size
            ? "hide"
            : this.colorOverrides.size
              ? "color"
              : "all",
        label: plan.label ?? null,
        matchCount:
          focusIds?.size ?? (this.hiddenIds.size || this.colorOverrides.size),
        showContext,
        contextOpacity,
      },
    });
    this.renderer.requestRender();
  }

  getVisualPlan(): IfcVisualPlan {
    const groups = new Map<
      readonly [number, number, number, number],
      number[]
    >();
    for (const [id, color] of this.colorOverrides) {
      const ids = groups.get(color);
      if (ids) ids.push(id);
      else groups.set(color, [id]);
    }
    return {
      hiddenIds: [...this.hiddenIds],
      focusIds: this.ghostExceptIds
        ? [...this.ghostExceptIds]
        : this.isolatedIds
          ? [...this.isolatedIds]
          : null,
      colors: [...groups].map(([color, ids]) => ({
        ids,
        color: [...color] as [number, number, number, number],
      })),
      label: this.snapshot.visual.label,
      showContext: this.snapshot.visual.showContext,
      contextOpacity: this.snapshot.visual.contextOpacity,
    };
  }

  resetVisuals() {
    this.applyVisualPlan({ label: null });
  }

  dispose() {
    if (this.disposed) return;

    this.disposed = true;
    this.selectionIsolationBase = null;
    this.bcfViewpointBase = null;
    this.floorPlans.clear();
    this.sectionCaps.dispose();
    this.modelLoader.dispose();
    this.selectionGeneration += 1;
    this.pointCloudLayers.dispose();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.interactions.detach();
    this.unsubscribeDeviceLoss?.();
    this.unsubscribeDeviceLoss = null;

    if (this.frameHandle !== null) {
      this.runtime.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }

    this.measurementPickHandler = null;
    this.measurementPicking.reset();
    this.renderer.destroy();
    this.models.clear();
    this.federation.clear();
    this.listeners.clear();
    this.cameraRotationListeners.clear();
    this.navigationAnchorListeners.clear();
    this.projectionModeListeners.clear();
  }

  private async initialize() {
    this.updateSnapshot({ phase: "initializing", message: null });
    this.resizeCanvas();

    try {
      this.unsubscribeDeviceLoss = this.renderer.onDeviceLost((info) => {
        if (this.disposed) return;
        this.updateSnapshot({
          phase: "device_lost",
          message: info.message || "Le périphérique WebGPU a été perdu.",
        });
      });
      await Promise.all([
        startRenderer(this.renderer, () => this.disposed),
        this.modelLoader.initGeometry(),
      ]);

      if (this.disposed) return;
      // Before any geometry: repeated shapes are then culled per occurrence on
      // the GPU (out of view, too small, hidden) instead of drawn per template.
      this.renderer.setGpuInstancing(true);
      configureLargeModelRendering(this.renderer);

      this.resizeObserver = this.runtime.createResizeObserver(() => {
        if (this.disposed) return;
        this.resizeCanvas();
        this.renderer.requestRender();
      });
      this.resizeObserver.observe(this.canvas);
      this.interactions.attach();
      this.startFrameLoop();
      this.updateSnapshot({ phase: "idle", message: null });
      this.renderer.requestRender();
    } catch (error) {
      if (!this.disposed) {
        this.updateSnapshot({ phase: "error", message: errorMessage(error) });
      }
      throw error;
    }
  }

  private startFrameLoop() {
    const frame = (time: number) => {
      if (this.disposed) return;

      const delta = this.lastFrameTime === null ? 0 : time - this.lastFrameTime;
      this.lastFrameTime = time;
      const scene = this.renderer.getScene();
      let queueFlushed = false;

      if (scene.hasQueuedMeshes()) {
        const device = this.renderer.getGPUDevice();
        const pipeline = this.renderer.getPipeline();
        if (device && pipeline) {
          queueFlushed = scene.flushPending(device, pipeline);
        }
      }
      restoreEvictedBatches(this.renderer);

      const cameraAnimating = this.renderer.getCamera().update(delta);
      if (this.cameraRotationListeners.size > 0) {
        const rotation = this.renderer.getCamera().getRotation();
        if (
          !this.lastCameraRotation ||
          rotation.azimuth !== this.lastCameraRotation.azimuth ||
          rotation.elevation !== this.lastCameraRotation.elevation
        ) {
          this.lastCameraRotation = rotation;
          for (const listener of this.cameraRotationListeners)
            listener(rotation);
        }
      }
      if (this.navigationAnchorListeners.size > 0)
        this.notifyNavigationAnchor();
      if (this.projectionModeListeners.size > 0) {
        this.notifyProjectionMode(
          this.renderer.getCamera().getProjectionMode(),
        );
      }
      this.pointCloudLayers.updateLod();
      const moving = cameraAnimating || this.interactions.isInteracting;
      // A movement renders at movement quality: redraw once it settles.
      if (this.wasMoving && !moving) this.renderer.requestRender();
      this.wasMoving = moving;
      if (moving) this.movementPacing.observeMovement(delta);
      const wanted =
        queueFlushed || cameraAnimating || this.renderer.peekRenderRequest();
      if (wanted && this.gpuBacklog.isFull) {
        // The GPU is behind: this frame is drawn once it has caught up.
        this.renderer.requestRender();
      } else if (wanted && !(moving && this.movementPacing.skips(time))) {
        this.renderer.consumeRenderRequest();
        const started = performance.now();
        this.renderScene({ kind: "interactive", moving });
        this.movementPacing.recordRender(time, performance.now() - started);
        const device = this.renderer.getGPUDevice();
        if (device) this.gpuBacklog.frameSubmitted(device);
      }

      this.frameHandle = this.runtime.requestFrame(frame);
    };

    this.frameHandle = this.runtime.requestFrame(frame);
  }

  private notifyNavigationAnchor() {
    const anchor = this.navigationAnchorOnCanvas();
    const last = this.lastNavigationAnchor;
    if (anchor?.x === last?.x && anchor?.y === last?.y) return;
    this.lastNavigationAnchor = anchor;
    for (const listener of this.navigationAnchorListeners) listener(anchor);
  }

  private navigationAnchorOnCanvas(): ViewerNavigationAnchor | null {
    const anchor = this.interactions.anchor;
    if (!anchor) return null;
    const { width, height } = this.canvas.getBoundingClientRect();
    return this.renderer.getCamera().projectToScreen(anchor, width, height);
  }

  private renderScene(frame: SceneFrame) {
    const hiddenIds = this.frameHiddenIds.of(...this.hiddenIdSources());
    this.renderer.render({
      // A capture draws every element at full detail, whatever the GPU evicted.
      ...(frame.kind === "capture"
        ? { restoreEvictedForCapture: true }
        : {
            ...this.movementPacing.renderOptions,
            isInteracting: frame.moving,
          }),
      clearColor: this.backgroundColor,
      ...this.renderStyleOptions,
      selectedId:
        this.snapshot.selection && this.snapshot.activeModelId
          ? this.federation.toGlobalId(
              this.snapshot.activeModelId,
              this.snapshot.selection.expressId,
            )
          : null,
      selectedIds: this.frameSelectedIds.of(
        this.selectedEntityIds,
        this.bcfPreviewIds,
      ),
      hiddenIds,
      isolatedIds: this.isolatedIds,
      ghostExceptIds: this.opaqueIds(),
      ghostAlpha: this.snapshot.visual.contextOpacity,
      ...this.sections.renderOptions,
    });
    // The renderer resolves the section plane from the bounds of this frame.
    if (frame.kind === "interactive") this.syncSectionCaps(hiddenIds);
  }

  private hiddenIdSources() {
    return [
      this.hiddenIds,
      this.layerVisibility.hiddenIds,
      this.hiddenClasses.hiddenIds,
    ] as const;
  }

  private allHiddenIds() {
    return new Set(this.hiddenIdSources().flatMap((ids) => [...ids]));
  }

  private syncSectionCaps(hiddenIds: ReadonlySet<number>) {
    this.sectionCaps.sync(this.sections.cutPlanes, {
      hiddenIds,
      isolatedIds: this.isolatedIds,
    });
  }

  /** Elements drawn opaque while the rest is ghosted; null when nothing is ghosted. */
  private opaqueIds() {
    const fromLayers = this.layerVisibility.ghostExceptIds;
    if (!fromLayers) return this.ghostExceptIds;
    if (!this.ghostExceptIds) return fromLayers;
    return new Set([...this.ghostExceptIds].filter((id) => fromLayers.has(id)));
  }

  private notifyProjectionMode(mode: ViewerProjectionMode) {
    if (mode === this.lastProjectionMode) return;
    this.lastProjectionMode = mode;
    for (const listener of this.projectionModeListeners) listener(mode);
  }

  private resizeCanvas() {
    const bounds = this.canvas.getBoundingClientRect();
    this.renderer.resize(
      alignCanvasWidth(bounds.width),
      clampCanvasHeight(bounds.height),
    );
  }

  /** What a gesture at this canvas point holds on to: the surface under the cursor, or the ground. */
  private async findNavigationAnchor(x: number, y: number) {
    return (await this.pickSurfacePoint(x, y)) ?? this.groundPointAt(x, y);
  }

  private async pickSurfacePoint(x: number, y: number) {
    if (this.measurementPickHandler || this.sections.isPicking) return null;
    const generation = this.modelLoader.generation;
    const hit = await this.renderer.pick(x, y, {
      hiddenIds: this.allHiddenIds(),
      isolatedIds: this.isolatedIds,
    });
    if (!hit || !this.modelLoader.isCurrentLoad(generation)) return null;
    return this.entityOrbitCenter(hit.expressId, hit.worldXYZ);
  }

  private groundPointAt(x: number, y: number) {
    const camera = this.renderer.getCamera();
    const sceneBounds =
      camera.getSceneBounds() ?? this.renderer.getScene().getBounds();
    if (!sceneBounds) return null;
    const { width, height } = this.canvas.getBoundingClientRect();
    const ray = camera.unprojectToRay(x, y, width, height);
    // The scene is Y up; the project's zero height is its origin's Z.
    const projectZeroSceneY = 0 - this.modelLoader.renderOrigin.z;
    return groundAnchor(ray, projectZeroSceneY, sceneBounds);
  }

  private entityOrbitCenter(globalId: number, surface?: Vec3) {
    if (surface) return surface;
    // IFC-Lite can omit the surface point when large models use its CPU pick
    // fallback. Their retained entity bounds still provide an object pivot.
    const bounds = entityBounds(this.renderer.getScene(), globalId);
    return bounds
      ? {
          x: (bounds.min.x + bounds.max.x) / 2,
          y: (bounds.min.y + bounds.max.y) / 2,
          z: (bounds.min.z + bounds.max.z) / 2,
        }
      : null;
  }

  private pickEntity(x: number, y: number, additive = false) {
    if (this.measurementPickHandler) {
      this.measurementPickHandler(x, y);
      return;
    }
    if (this.sections.pick(x, y)) return;
    const generation = this.modelLoader.generation;
    void this.renderer
      .pick(x, y, {
        hiddenIds: this.allHiddenIds(),
        // Ghosted context stays visible but cannot be picked.
        isolatedIds: this.isolatedIds ?? this.opaqueIds(),
      })
      .then((hit) => {
        if (!this.modelLoader.isCurrentLoad(generation)) return;
        const model = hit ? this.federation.fromGlobalId(hit.expressId) : null;
        if (model)
          this.selectModelEntity(
            model.modelId,
            model.expressId,
            additive,
            hit?.worldXYZ,
          );
        else this.selectEntity(null, undefined, additive);
      })
      .catch(() => undefined);
  }

  private syncColorOverrides() {
    const scene = this.renderer.getScene();
    const colors = this.renderedColors();
    if (colors.size === 0) {
      scene.clearColorOverrides();
      return;
    }

    const device = this.renderer.getGPUDevice();
    const pipeline = this.renderer.getPipeline();
    if (device && pipeline) {
      scene.setColorOverrides(colors, device, pipeline);
    }
  }

  /** The colours sent to the renderer: the requested ones, over white in black and white. */
  private renderedColors() {
    const requested = this.focusedColorOverrides();
    if (this.userSettings.renderStyle !== "grayscale") return requested;
    this.whiteElementIds ??= opaqueElementIds(
      this.renderer.getScene(),
      this.sceneElementIds(),
    );
    // A ghosted element keeps its own colour: an override would draw it opaque.
    const opaque = this.opaqueIds();
    const colors = new Map<number, [number, number, number, number]>();
    for (const id of this.whiteElementIds)
      if (!opaque || opaque.has(id)) colors.set(id, whiteElement);
    for (const [id, color] of requested) colors.set(id, color);
    return colors;
  }

  /**
   * IFC-Lite promotes entity color overrides to the opaque render pass.
   * Keep the full requested palette in the visual plan, and send colors
   * only for focused elements while the surrounding model is ghosted.
   */
  private focusedColorOverrides() {
    if (!this.ghostExceptIds) return this.colorOverrides;
    const colors = new Map<number, [number, number, number, number]>();
    for (const id of this.ghostExceptIds) {
      const color = this.colorOverrides.get(id);
      if (color) colors.set(id, color);
    }
    return colors;
  }

  private *sceneElementIds() {
    for (const model of this.models.values()) yield* model.meshIds;
  }

  private bcfPreviewIds = new Set<number>();
  private selectedEntityIds = new Set<number>();
  setBcfSelection(components: CreateBcfTopicInput["components"]) {
    this.bcfPreviewIds = new Set(
      components.flatMap((component) =>
        component.assetId && component.expressId
          ? [this.federation.toGlobalId(component.assetId, component.expressId)]
          : [],
      ),
    );
    this.renderer.requestRender();
  }
  bcfObjects() {
    return [...this.models].flatMap(([assetId, model]) =>
      model.bimIndex
        .query({})
        .filter((entity) => entity.globalId)
        .map((entity) => ({
          assetId,
          globalId: entity.globalId,
          expressId: entity.expressId,
          name: `${entity.name || entity.globalId} · ${entity.ifcClass}`,
        })),
    );
  }
  focusBcfComponent(
    component: Pick<BcfComponent, "assetId" | "globalId" | "expressId">,
  ) {
    const matches = this.bcfObjects().filter(
      (entity) =>
        entity.globalId === component.globalId &&
        (!component.assetId || entity.assetId === component.assetId),
    );
    if (matches.length !== 1) return false;
    const entity = matches[0]!;
    this.setActiveModel(entity.assetId);
    this.selectEntity(entity.expressId);
    this.frameSelection();
    return true;
  }
  bcfMarkers(topics: BcfMarkerTopic[]) {
    return computeSceneBcfMarkers(this.bcfContext(), topics);
  }
  private bcfContext() {
    return {
      disposed: this.disposed,
      renderer: this.renderer,
      snapshot: this.snapshot,
      models: this.models,
      federation: this.federation,
      modelLoader: this.modelLoader,
      sections: this.sections,
      layerVisibility: this.layerVisibility,
      selectedEntityIds: this.selectedEntityIds,
      isolatedIds: this.isolatedIds,
      ghostExceptIds: this.ghostExceptIds,
      hiddenIds: this.hiddenIds,
      colorOverrides: this.colorOverrides,
      renderScene: () => this.renderScene({ kind: "capture" }),
      snapshotFilter: renderStyleFilter(this.userSettings.renderStyle),
      bcfObjects: () => this.bcfObjects(),
      applyVisualPlan: (plan: IfcVisualPlan) => this.applyVisualPlan(plan),
      commitSelection: (selectedIds: number[]) => {
        const selectedId = selectedIds[0] ?? null;
        const selected =
          selectedId === null ? null : this.federation.fromGlobalId(selectedId);
        if (selected && selected.modelId !== this.snapshot.activeModelId) {
          this.setActiveModel(selected.modelId);
        }
        this.selectEntity(selected?.expressId ?? null);
        this.selectedEntityIds = new Set(selectedIds);
        this.updateSnapshot({ selectedElements: this.selectedElements() });
      },
    };
  }

  private updateModelSnapshot(
    assetId: string,
    update: Partial<IfcModelSnapshot>,
  ) {
    const existing = this.snapshot.models.find(
      (model) => model.assetId === assetId,
    );
    const next = existing
      ? { ...existing, ...update }
      : (update as IfcModelSnapshot);
    this.updateSnapshot({
      models: [
        ...this.snapshot.models.filter((model) => model.assetId !== assetId),
        next,
      ],
    });
  }

  private async placePointCloud(
    georeference: PointCloudGeoreference,
  ): Promise<PointCloudPlacement> {
    const alignment = await this.projectFrame.alignPointCloud(georeference);
    // Before any model, the cloud keeps its own coordinates; models placed
    // later fix the scene origin and place it again.
    if (!alignment.placed || !this.modelLoader.hasSceneOrigin)
      return { matrix: null, issues: alignment.issues };
    return {
      matrix: pointCloudSceneMatrix(
        alignment.transform,
        this.modelLoader.renderOrigin,
      ),
      issues: alignment.issues,
    };
  }

  private updatePointCloudSnapshot(
    assetId: string,
    update: Partial<PointCloudSnapshot> & Pick<PointCloudSnapshot, "assetId">,
  ): void;
  private updatePointCloudSnapshot(
    assetId: string,
    update: Partial<PointCloudSnapshot>,
  ): void;
  private updatePointCloudSnapshot(
    assetId: string,
    update: Partial<PointCloudSnapshot>,
  ) {
    const existing = this.snapshot.pointClouds.find(
      (pointCloud) => pointCloud.assetId === assetId,
    );
    if (!existing && !update.assetId) return;

    const next = existing
      ? { ...existing, ...update }
      : (update as PointCloudSnapshot);
    this.updateSnapshot({
      pointClouds: [
        ...this.snapshot.pointClouds.filter(
          (pointCloud) => pointCloud.assetId !== assetId,
        ),
        next,
      ],
      ...(this.models.size === 0 && next.phase === "ready"
        ? { phase: "ready" as const }
        : {}),
    });
  }

  private updateSnapshot(update: Partial<IfcViewerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}

const layerActions: Record<LayerVisibility, string> = {
  show: "Afficher",
  opacity: "Mettre en transparence",
  hide: "Masquer",
};

const layerTargets: Record<Exclude<BimLayerTarget["kind"], "model">, string> = {
  storey: "un niveau",
  unassigned: "les éléments hors niveau",
  class: "une classe",
  element: "un élément",
};

function layerVisibilityLabel(
  mode: LayerVisibility,
  target: BimLayerTarget,
  fileName = "une maquette",
) {
  const what = target.kind === "model" ? fileName : layerTargets[target.kind];
  return `${layerActions[mode]} ${what}`;
}
