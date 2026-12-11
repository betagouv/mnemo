import {
  DEFAULT_CHUNK_CELL_SIZE,
  type Renderer,
  type RenderOptions,
} from "@ifc-lite/renderer";

/**
 * Renderer settings that keep navigation fluid on large models. IFC-Lite leaves
 * them off in the library and turns them on in its own viewer; the values below
 * are that viewer's defaults unless stated otherwise.
 */
const gpuResidencyBudgetBytes = 2048 * 1024 * 1024;
/** A batch under this projected size draws its simplified index range. */
const lodScreenPx = 48;
/** A batch under this projected radius is skipped while the camera rests. */
const restingRadiusPx = 0.5;
/**
 * Bounds of the same threshold while the camera moves. IFC-Lite uses a fixed
 * 2 px; here it follows the measured frame rate, so that a heavy model on a
 * modest GPU drops more small objects during a movement than a light one.
 */
const minMovingRadiusPx = 2;
const maxMovingRadiusPx = 96;
/** The moving threshold rises above this frame interval (30 images/s)… */
const slowFrameMs = 34;
/** …and comes back down under this one (50 images/s). */
const fastFrameMs = 20;
/** A longer pause is a new gesture, not a slow frame. */
const longestFrameMs = 2_000;

/**
 * Call once, after `renderer.init()` and before any geometry enters the scene:
 * batches are split by 32 m cells so that culling and level of detail act on
 * parts of a building, simplified ranges are built for distant batches, batch
 * vertices take 12 bytes, and GPU buffers of unseen batches are released above
 * the budget.
 */
export function configureLargeModelRendering(renderer: Renderer) {
  const scene = renderer.getScene();
  scene.setSpatialChunking({ cellSize: DEFAULT_CHUNK_CELL_SIZE });
  scene.setGpuResidencyBudget(gpuResidencyBudgetBytes);
  scene.setLodBuildsEnabled(true);
  // The renderer checks its quantized pipelines first; batches built meanwhile stay in f32.
  void renderer.enableQuantizedBatches();
}

/** Rebuilds, within the renderer's time budget, the evicted batches the last frame needed. */
export function restoreEvictedBatches(renderer: Renderer) {
  const scene = renderer.getScene();
  if (!scene.hasResidencyRestoreWork()) return;
  const device = renderer.getGPUDevice();
  const pipeline = renderer.getPipeline();
  if (!device || !pipeline) return;
  if (scene.processResidencyRestores(device, pipeline) > 0)
    renderer.requestRender();
}

type MovementRenderOptions = Pick<
  RenderOptions,
  "contributionCull" | "lod" | "interactionFrameIntervalMs"
>;

/** Adapts the frames of a camera movement to what the device renders in time. */
export class MovementPacing {
  private averageRenderMs = 0;
  private averageIntervalMs = 0;
  private renderIntervalMs = 0;
  private lastRenderTime = 0;
  private movingRadiusPx = minMovingRadiusPx;

  /** Call on every frame of a movement with the time since the previous frame. */
  observeMovement(frameIntervalMs: number) {
    if (frameIntervalMs <= 0 || frameIntervalMs > longestFrameMs) return;
    this.averageIntervalMs = smoothed(
      this.averageIntervalMs,
      frameIntervalMs,
      0.3,
    );
    if (this.averageIntervalMs > slowFrameMs)
      this.movingRadiusPx = Math.min(
        maxMovingRadiusPx,
        this.movingRadiusPx * 1.25,
      );
    else if (this.averageIntervalMs < fastFrameMs)
      this.movingRadiusPx = Math.max(
        minMovingRadiusPx,
        this.movingRadiusPx / 1.05,
      );
  }

  /** True when this frame of a movement comes too soon after the last render. */
  skips(frameTime: number) {
    return (
      this.renderIntervalMs > 0 &&
      frameTime - this.lastRenderTime < this.renderIntervalMs
    );
  }

  /**
   * Caps the cadence of a movement from the cost of recent renders, as the
   * IFC-Lite viewer does: 40 images/s above 14 ms, 30 above 26 ms, free under 10 ms.
   */
  recordRender(frameTime: number, renderMs: number) {
    this.lastRenderTime = frameTime;
    this.averageRenderMs = smoothed(this.averageRenderMs, renderMs, 0.2);
    if (this.averageRenderMs >= 26) this.renderIntervalMs = 33;
    else if (this.averageRenderMs >= 14) {
      if (this.renderIntervalMs !== 33 || this.averageRenderMs < 20)
        this.renderIntervalMs = 25;
    } else if (this.averageRenderMs <= 10) this.renderIntervalMs = 0;
  }

  /** Options of the interactive loop only: captures stay exhaustive and at full detail. */
  get renderOptions(): MovementRenderOptions {
    return {
      contributionCull: {
        pixelRadius: restingRadiusPx,
        interactingPixelRadius: this.movingRadiusPx,
      },
      lod: { screenPx: lodScreenPx },
      interactionFrameIntervalMs: this.renderIntervalMs || undefined,
    };
  }
}

function smoothed(average: number, sample: number, weight: number) {
  return average === 0 ? sample : sample * weight + average * (1 - weight);
}
