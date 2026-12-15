import type { Renderer, Vec3 } from "@ifc-lite/renderer";

import { panDeltaPerPixel, seatTargetAtDepthOf } from "./navigation-anchor";

type SceneInteractionsHost = {
  canvas: HTMLCanvasElement;
  renderer: Renderer;
  onPick: (x: number, y: number, additive: boolean) => void;
  /** What a gesture started at this canvas point holds on to: the surface under the cursor, or the ground. */
  findAnchor?: (x: number, y: number) => Promise<Vec3 | null>;
  getCursor?: () => string;
};

type Move = (deltaX: number, deltaY: number) => void;
/** A gesture waiting for its anchor: its movement adds up until the pick answers. */
type AwaitedMove = { deltaX: number; deltaY: number; move: Move };
/**
 * The notches of one wheel gesture share the anchor found under its first one:
 * a zoom keeps it under the cursor. The gesture lasts while the cursor stays
 * there and nothing else moves the camera.
 */
type WheelGesture = {
  x: number;
  y: number;
  anchor: Vec3 | null;
  awaited: AwaitedMove | null;
  /** The view the last notch left, null before the first one is applied. */
  viewProjection: Float32Array | null;
};
type WheelNotch = Pick<WheelEvent, "deltaY" | "shiftKey">;

/** A wheel zoom has no end event: it lasts until the wheel has rested this long. */
const wheelRestMs = 150;
/** A drag starts, and a wheel gesture ends, once the cursor has travelled this far. */
const cursorSlackPx = 4;

/** Owns canvas gestures; BIM selection is delegated to the scene controller. */
export class SceneInteractions {
  private mode: "orbit" | "pan" | null = null;
  private pointerId: number | null = null;
  private moved = false;
  private startX = 0;
  private startY = 0;
  private x = 0;
  private y = 0;
  private dragMove: Move | null = null;
  private dragAnchor: Vec3 | null = null;
  private awaited: AwaitedMove | null = null;
  private wheel: WheelGesture | null = null;
  private lastWheelTime = Number.NEGATIVE_INFINITY;

  constructor(private readonly host: SceneInteractionsHost) {}

  /** True during a drag, and during a wheel zoom until the wheel rests. */
  get isInteracting() {
    return (
      this.mode !== null || performance.now() - this.lastWheelTime < wheelRestMs
    );
  }

  /** What the gesture in progress holds on to, once found. */
  get anchor() {
    if (this.mode !== null) return this.dragAnchor;
    const wheeling = performance.now() - this.lastWheelTime < wheelRestMs;
    return wheeling ? (this.wheel?.anchor ?? null) : null;
  }

  attach() {
    const { canvas } = this.host;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  detach() {
    this.awaited = null;
    this.wheel = null;
    this.dragMove = null;
    this.dragAnchor = null;
    this.mode = null;
    this.pointerId = null;
    const { canvas } = this.host;
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointercancel", this.onPointerUp);
    canvas.removeEventListener("wheel", this.onWheel);
    canvas.removeEventListener("contextmenu", this.onContextMenu);
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if (this.pointerId !== null) return;
    this.flushAwaited();
    this.wheel = null;

    this.pointerId = event.pointerId;
    this.mode =
      event.button === 1 || event.button === 2 || event.shiftKey
        ? "pan"
        : "orbit";
    this.x = event.clientX;
    this.y = event.clientY;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.moved = false;
    this.dragMove = null;
    this.dragAnchor = null;
    this.host.canvas.setPointerCapture(event.pointerId);
    this.host.canvas.style.cursor = "grabbing";
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (!this.mode || event.pointerId !== this.pointerId) return;

    const deltaX = event.clientX - this.x;
    const deltaY = event.clientY - this.y;
    this.x = event.clientX;
    this.y = event.clientY;
    if (!this.moved) {
      const travelled =
        Math.abs(event.clientX - this.startX) +
        Math.abs(event.clientY - this.startY);
      if (travelled <= cursorSlackPx) return;
      this.moved = true;
      this.dragMove =
        this.mode === "orbit" ? this.startOrbit() : this.startPan();
    }
    if (this.awaited) {
      this.awaited.deltaX += deltaX;
      this.awaited.deltaY += deltaY;
      return;
    }
    this.dragMove?.(deltaX, deltaY);
    this.host.renderer.requestRender();
  };

  /** Turns around the anchor, or around the camera target when there is none. */
  private startOrbit(): Move {
    const camera = this.host.renderer.getCamera();
    const orbit: Move = (deltaX, deltaY) => camera.orbit(deltaX, deltaY, false);
    this.awaitAnchor(this.startX, this.startY, orbit, (anchor) => {
      this.dragAnchor = anchor;
      camera.setOrbitCenter(anchor);
    });
    return orbit;
  }

  /** Slides the scene so that the anchor stays under the cursor. */
  private startPan(): Move {
    const camera = this.host.renderer.getCamera();
    const viewportHeightPx = this.host.canvas.getBoundingClientRect().height;
    const pan: Move = (deltaX, deltaY) => {
      const scale = panDeltaPerPixel(camera, viewportHeightPx);
      camera.pan(deltaX * scale, deltaY * scale, false);
    };
    // An orthographic image moves the same at every depth.
    if (camera.getProjectionMode() === "perspective")
      this.awaitAnchor(this.startX, this.startY, pan, (anchor) => {
        this.dragAnchor = anchor;
        if (anchor) seatTargetAtDepthOf(camera, anchor);
      });
    return pan;
  }

  /**
   * Holds `move` back until the anchor under a client point is known, then
   * hands it to `seat` and replays the movement. The camera stays still while
   * picking so that the hit belongs to the original cursor ray.
   */
  private awaitAnchor(
    clientX: number,
    clientY: number,
    move: Move,
    seat: (anchor: Vec3 | null) => void,
  ) {
    if (!this.host.findAnchor) return null;
    const bounds = this.host.canvas.getBoundingClientRect();
    const camera = this.host.renderer.getCamera();
    const viewProjection = camera.getViewProjMatrix().m.slice();
    const awaited: AwaitedMove = { deltaX: 0, deltaY: 0, move };
    this.awaited = awaited;
    void this.host
      .findAnchor(clientX - bounds.left, clientY - bounds.top)
      .catch(() => null)
      .then((anchor) => {
        if (this.awaited !== awaited) return;
        // Camera commands and resizes can supersede the gesture during readback.
        const currentProjection = camera.getViewProjMatrix().m;
        if (
          viewProjection.some(
            (value, index) => value !== currentProjection[index],
          )
        ) {
          this.awaited = null;
          return;
        }
        seat(anchor);
        this.flushAwaited();
      });
    return awaited;
  }

  private flushAwaited() {
    const awaited = this.awaited;
    if (!awaited) return;
    this.awaited = null;
    awaited.move(awaited.deltaX, awaited.deltaY);
    this.host.renderer.requestRender();
  }

  private readonly onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== this.pointerId) return;

    const shouldPick =
      event.type !== "pointercancel" &&
      event.button === 0 &&
      this.mode === "orbit" &&
      !this.moved;
    if (event.type === "pointercancel") this.awaited = null;
    if (this.host.canvas.hasPointerCapture(event.pointerId)) {
      this.host.canvas.releasePointerCapture(event.pointerId);
    }
    this.pointerId = null;
    this.mode = null;
    this.dragMove = null;
    this.dragAnchor = null;
    this.host.canvas.style.cursor = this.host.getCursor?.() ?? "grab";
    this.host.renderer.requestRender();

    if (shouldPick) {
      const bounds = this.host.canvas.getBoundingClientRect();
      this.host.onPick(
        event.clientX - bounds.left,
        event.clientY - bounds.top,
        event.ctrlKey || event.metaKey,
      );
    }
  };

  private readonly onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.lastWheelTime = performance.now();

    const gesture = this.wheel;
    const sameCursor =
      gesture !== null &&
      Math.abs(event.clientX - gesture.x) +
        Math.abs(event.clientY - gesture.y) <=
        cursorSlackPx;
    if (
      sameCursor &&
      this.awaited !== null &&
      this.awaited === gesture.awaited
    ) {
      this.awaited.deltaY += event.deltaY;
      return;
    }
    this.flushAwaited();
    if (sameCursor && this.showsView(gesture.viewProjection))
      this.zoom(event, gesture, gesture.anchor);
    else this.startWheel(event);
  };

  private showsView(viewProjection: Float32Array | null) {
    if (!viewProjection) return false;
    const current = this.host.renderer.getCamera().getViewProjMatrix().m;
    return viewProjection.every((value, index) => value === current[index]);
  }

  private startWheel(event: WheelEvent) {
    const camera = this.host.renderer.getCamera();
    const gesture: WheelGesture = {
      x: event.clientX,
      y: event.clientY,
      anchor: null,
      awaited: null,
      viewProjection: null,
    };
    this.wheel = gesture;
    // Only a perspective zoom depends on depth, and Shift asks to travel
    // through the scene at a constant step. A drag keeps its own anchor.
    const approachesAnchor =
      this.mode === null &&
      !event.shiftKey &&
      camera.getProjectionMode() === "perspective";
    const notch: WheelNotch = { deltaY: 0, shiftKey: event.shiftKey };
    if (approachesAnchor)
      gesture.awaited = this.awaitAnchor(
        gesture.x,
        gesture.y,
        (_deltaX, deltaY) =>
          this.zoom({ ...notch, deltaY }, gesture, gesture.anchor),
        (anchor) => {
          gesture.anchor = anchor;
        },
      );
    if (gesture.awaited) gesture.awaited.deltaY = event.deltaY;
    else this.zoom(event, gesture, null);
  }

  /**
   * Zooms on the cursor. With an anchor, each notch covers a share of what
   * separates the camera from it: the closer, the finer.
   */
  private zoom(notch: WheelNotch, cursor: WheelGesture, anchor: Vec3 | null) {
    const camera = this.host.renderer.getCamera();
    const bounds = this.host.canvas.getBoundingClientRect();
    const approached = notch.shiftKey ? null : anchor;
    if (approached) seatTargetAtDepthOf(camera, approached);
    camera.zoom(
      notch.deltaY,
      false,
      cursor.x - bounds.left,
      cursor.y - bounds.top,
      // Cursor coordinates and viewport dimensions must share CSS pixels.
      // The GPU drawing buffer can be larger on HiDPI displays.
      bounds.width,
      bounds.height,
      notch.shiftKey,
      approached ?? undefined,
    );
    cursor.viewProjection = camera.getViewProjMatrix().m.slice();
    this.host.renderer.requestRender();
  }

  private readonly onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
  };
}
