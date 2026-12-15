import { Camera, type Renderer } from "@ifc-lite/renderer";
import { describe, expect, it, vi } from "vitest";

import { SceneInteractions } from "./scene-interactions";

type Point = { x: number; y: number; z: number };

function createOrbitHarness() {
  const listeners = new Map<string, EventListener>();
  const camera = new Camera();
  camera.setPosition(10, 8, 12);
  camera.setTarget(0, 0, 0);
  const setOrbitCenter = vi.spyOn(camera, "setOrbitCenter");
  let resolvePick!: (point: Point | null) => void;
  let rejectPick!: (error: Error) => void;
  const pick = new Promise<Point | null>((resolve, reject) => {
    resolvePick = resolve;
    rejectPick = reject;
  });
  const findAnchor = vi.fn(() => pick);
  const onPick = vi.fn();
  const canvas = {
    style: {},
    addEventListener: (name: string, listener: EventListener) =>
      listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
    setPointerCapture: () => undefined,
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({
      left: 10,
      top: 20,
      width: 800,
      height: 600,
    }),
  } as unknown as HTMLCanvasElement;
  const interactions = new SceneInteractions({
    canvas,
    renderer: {
      getCamera: () => camera,
      requestRender: () => undefined,
    } as unknown as Renderer,
    onPick,
    findAnchor,
  });
  interactions.attach();
  return {
    camera,
    interactions,
    findAnchor,
    setOrbitCenter,
    onPick,
    resolvePick,
    rejectPick,
    dispatch(type: string, event: object = {}) {
      listeners.get(type)?.({
        type,
        button: 0,
        pointerId: 1,
        clientX: 110,
        clientY: 140,
        preventDefault: () => undefined,
        ...event,
      } as unknown as Event);
    },
  };
}

describe("SceneInteractions", () => {
  it.each(["perspective", "orthographic"] as const)(
    "orbits the clicked surface in %s without moving the camera while picking",
    async (projection) => {
      const {
        camera,
        dispatch,
        resolvePick,
        findAnchor,
        onPick,
        interactions,
      } = createOrbitHarness();
      camera.setProjectionMode(projection);
      const pivot = { x: 4, y: 0, z: 3 };
      const start = { ...camera.getPosition() };
      const reference = new Camera();
      reference.setPosition(start.x, start.y, start.z);
      reference.setTarget(0, 0, 0);
      reference.setProjectionMode(projection);
      reference.setOrbitCenter(pivot);
      reference.orbit(35, 25, false);

      dispatch("pointerdown");
      dispatch("pointermove", { clientX: 130, clientY: 150 });
      dispatch("pointermove", { clientX: 145, clientY: 165 });
      expect(camera.getPosition()).toEqual(start);
      expect(findAnchor).toHaveBeenCalledExactlyOnceWith(100, 120);
      resolvePick(pivot);
      await vi.waitFor(() =>
        expect(camera.getPosition().x).toBeCloseTo(reference.getPosition().x),
      );
      expect(camera.getPosition().y).toBeCloseTo(reference.getPosition().y);
      expect(camera.getPosition().z).toBeCloseTo(reference.getPosition().z);
      expect(camera.getTarget()).toEqual(reference.getTarget());
      dispatch("pointerup");
      expect(onPick).not.toHaveBeenCalled();
      interactions.detach();
    },
  );

  it("keeps ordinary clicks and pointer jitter on the selection path", () => {
    const { dispatch, findAnchor, onPick, interactions } = createOrbitHarness();
    dispatch("pointerdown");
    dispatch("pointermove", { clientX: 111, clientY: 141 });
    dispatch("pointerup", { clientX: 111, clientY: 141, ctrlKey: true });
    expect(findAnchor).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledExactlyOnceWith(101, 121, true);
    interactions.detach();
  });

  it.each([{ button: 1 }, { button: 2 }, { shiftKey: true }])(
    "keeps the grabbed point under the cursor while panning for %o",
    async (modifiers) => {
      const { dispatch, resolvePick, setOrbitCenter, interactions, camera } =
        createOrbitHarness();
      camera.setAspect(800 / 600);
      // Much closer than the camera target, 17 m away.
      const grabbed = { x: 7, y: 6, z: 9 };
      const before = camera.projectToScreen(grabbed, 800, 600)!;

      dispatch("pointerdown", modifiers);
      dispatch("pointermove", { clientX: 145, clientY: 160 });
      resolvePick(grabbed);
      await vi.waitFor(() =>
        expect(camera.projectToScreen(grabbed, 800, 600)!.x).toBeCloseTo(
          before.x + 35,
          1,
        ),
      );
      dispatch("pointermove", { clientX: 160, clientY: 130 });

      const after = camera.projectToScreen(grabbed, 800, 600)!;
      expect(after.x).toBeCloseTo(before.x + 50, 1);
      expect(after.y).toBeCloseTo(before.y - 10, 1);
      expect(setOrbitCenter).not.toHaveBeenCalled();
      interactions.detach();
    },
  );

  it("zooms in by a share of what separates the camera from the point under the cursor", async () => {
    const { dispatch, resolvePick, findAnchor, interactions, camera } =
      createOrbitHarness();
    camera.setAspect(800 / 600);
    const surface = { x: 7, y: 6, z: 9 };
    const cursor = camera.projectToScreen(surface, 800, 600)!;
    const wheel = { clientX: cursor.x + 10, clientY: cursor.y + 20 };
    const distance = () => {
      const position = camera.getPosition();
      return Math.hypot(
        surface.x - position.x,
        surface.y - position.y,
        surface.z - position.z,
      );
    };
    const start = distance();

    dispatch("wheel", { ...wheel, deltaY: -100 });
    expect(distance()).toBe(start);
    resolvePick(surface);
    await vi.waitFor(() => expect(distance()).toBeCloseTo(start * 0.9));
    dispatch("wheel", { ...wheel, deltaY: -100 });
    expect(distance()).toBeCloseTo(start * 0.81);

    // The surface stays under the cursor, and one pick serves the gesture.
    const zoomed = camera.projectToScreen(surface, 800, 600)!;
    expect(zoomed.x).toBeCloseTo(cursor.x, 1);
    expect(zoomed.y).toBeCloseTo(cursor.y, 1);
    expect(findAnchor).toHaveBeenCalledOnce();
    interactions.detach();
  });

  it("reports the anchor of a drag from its pick to the release", async () => {
    const { dispatch, resolvePick, setOrbitCenter, interactions } =
      createOrbitHarness();
    const surface = { x: 4, y: 0, z: 3 };
    dispatch("pointerdown");
    dispatch("pointermove", { clientX: 145 });
    expect(interactions.anchor).toBeNull();
    resolvePick(surface);
    await vi.waitFor(() => expect(setOrbitCenter).toHaveBeenCalled());
    expect(interactions.anchor).toEqual(surface);
    dispatch("pointerup");
    expect(interactions.anchor).toBeNull();
    interactions.detach();
  });

  it("reports the anchor of a wheel zoom until the wheel rests", async () => {
    const { dispatch, resolvePick, interactions } = createOrbitHarness();
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const surface = { x: 4, y: 0, z: 3 };
    dispatch("wheel", { deltaY: -100 });
    resolvePick(surface);
    await vi.waitFor(() => expect(interactions.anchor).toEqual(surface));
    now.mockReturnValue(1_151);
    expect(interactions.anchor).toBeNull();
    now.mockRestore();
    interactions.detach();
  });

  it("zooms out by a step that follows the distance to the point under the cursor", async () => {
    const stepTowards = async (surface: Point) => {
      const { dispatch, resolvePick, interactions, camera } =
        createOrbitHarness();
      const start = { ...camera.getPosition() };
      dispatch("wheel", { deltaY: 100 });
      resolvePick(surface);
      await vi.waitFor(() => expect(camera.getPosition()).not.toEqual(start));
      const position = camera.getPosition();
      interactions.detach();
      return Math.hypot(
        position.x - start.x,
        position.y - start.y,
        position.z - start.z,
      );
    };
    // Both on the view axis, a tenth and a half of the way to the target.
    const near = await stepTowards({ x: 9, y: 7.2, z: 10.8 });
    const far = await stepTowards({ x: 5, y: 4, z: 6 });
    expect(far / near).toBeCloseTo(5);
  });

  it("finishes a short drag around the picked point after pointer release", async () => {
    const { dispatch, resolvePick, setOrbitCenter, camera, interactions } =
      createOrbitHarness();
    const start = { ...camera.getPosition() };
    dispatch("pointerdown");
    dispatch("pointermove", { clientX: 145 });
    dispatch("pointerup");
    resolvePick({ x: 4, y: 0, z: 3 });
    await vi.waitFor(() => expect(setOrbitCenter).toHaveBeenCalledOnce());
    expect(camera.getPosition()).not.toEqual(start);
    interactions.detach();
  });

  it.each(["cancel", "detach", "wheel", "new gesture", "camera command"])(
    "ignores a delayed pick after %s",
    async (action) => {
      const { dispatch, resolvePick, setOrbitCenter, camera, interactions } =
        createOrbitHarness();
      dispatch("pointerdown");
      dispatch("pointermove", { clientX: 145 });
      if (action === "cancel") dispatch("pointercancel");
      if (action === "detach") interactions.detach();
      if (action === "wheel") dispatch("wheel", { deltaY: -120 });
      if (action === "new gesture") {
        dispatch("pointerup");
        dispatch("pointerdown", { pointerId: 2 });
      }
      if (action === "camera command") camera.setPosition(20, 30, 40);
      const position = { ...camera.getPosition() };
      resolvePick({ x: 4, y: 0, z: 3 });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(setOrbitCenter).not.toHaveBeenCalled();
      expect(camera.getPosition()).toEqual(position);
      interactions.detach();
    },
  );

  it("counts a wheel zoom as a movement until the wheel rests", () => {
    const { dispatch, interactions } = createOrbitHarness();
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    expect(interactions.isInteracting).toBe(false);

    dispatch("wheel", { deltaY: -120 });
    now.mockReturnValue(1_100);
    expect(interactions.isInteracting).toBe(true);
    now.mockReturnValue(1_151);
    expect(interactions.isInteracting).toBe(false);

    now.mockRestore();
    interactions.detach();
  });

  it.each(["miss", "failure"])(
    "keeps navigation usable after a pick %s",
    async (result) => {
      const {
        dispatch,
        resolvePick,
        rejectPick,
        setOrbitCenter,
        camera,
        interactions,
      } = createOrbitHarness();
      const start = { ...camera.getPosition() };
      dispatch("pointerdown");
      dispatch("pointermove", { clientX: 145 });
      if (result === "miss") resolvePick(null);
      else rejectPick(new Error("Device lost"));
      await vi.waitFor(() => expect(camera.getPosition()).not.toEqual(start));
      // Without an anchor the camera turns around its target, not a stale pivot.
      expect(setOrbitCenter).toHaveBeenCalledExactlyOnceWith(null);
      interactions.detach();
    },
  );

  it("passes Ctrl and Meta clicks to picking as additive selections", () => {
    const listeners = new Map<string, EventListener>();
    const picks: { x: number; y: number; additive: boolean }[] = [];
    const canvas = {
      style: {},
      addEventListener: (name: string, listener: EventListener) =>
        listeners.set(name, listener),
      removeEventListener: (name: string) => listeners.delete(name),
      setPointerCapture: () => undefined,
      hasPointerCapture: () => false,
      getBoundingClientRect: () => ({ left: 10, top: 20 }),
    } as unknown as HTMLCanvasElement;
    const interactions = new SceneInteractions({
      canvas,
      renderer: { requestRender: () => undefined } as unknown as Renderer,
      onPick: (x, y, additive) => picks.push({ x, y, additive }),
    });
    interactions.attach();
    for (const [ctrlKey, metaKey] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const event = {
        button: 0,
        pointerId: 1,
        clientX: 100,
        clientY: 120,
        ctrlKey,
        metaKey,
      };
      listeners.get("pointerdown")?.(event as PointerEvent);
      listeners.get("pointerup")?.({
        ...event,
        type: "pointerup",
      } as PointerEvent);
    }
    expect(picks).toEqual(
      [false, true, true].map((additive) => ({ x: 90, y: 100, additive })),
    );
    interactions.detach();
  });
  it.each(["perspective", "orthographic"] as const)(
    "anchors %s wheel zoom in CSS pixels regardless of drawing-buffer scale",
    (projection) => {
      function zoomAt(pixelRatio: number, x: number, y: number) {
        const listeners = new Map<string, (event: Event) => void>();
        const camera = new Camera();
        camera.setPosition(0, 0, 20);
        camera.setTarget(0, 0, 0);
        camera.setAspect(800 / 600);
        camera.setProjectionMode(projection);
        const canvas = {
          width: 800 * pixelRatio,
          height: 600 * pixelRatio,
          addEventListener: (
            name: string,
            listener: EventListenerOrEventListenerObject,
          ) => {
            if (typeof listener === "function") listeners.set(name, listener);
          },
          removeEventListener: (name: string) => listeners.delete(name),
          getBoundingClientRect: () => ({
            left: 320,
            top: 80,
            width: 800,
            height: 600,
          }),
        } as unknown as HTMLCanvasElement;
        const renderer = {
          getCamera: () => camera,
          requestRender: () => undefined,
        } as unknown as Renderer;
        const interactions = new SceneInteractions({
          canvas,
          renderer,
          onPick: () => undefined,
        });
        interactions.attach();
        listeners.get("wheel")?.({
          clientX: 320 + x,
          clientY: 80 + y,
          deltaY: -120,
          shiftKey: false,
          preventDefault: () => undefined,
        } as WheelEvent);
        interactions.detach();
        return { ...camera.getTarget() };
      }
      for (const [x, y] of [
        [400, 300],
        [200, 150],
        [600, 450],
      ]) {
        const reference = zoomAt(1, x, y);
        for (const ratio of [1.25, 1.5, 2]) {
          const target = zoomAt(ratio, x, y);
          expect(target.x).toBeCloseTo(reference.x);
          expect(target.y).toBeCloseTo(reference.y);
          expect(target.z).toBeCloseTo(reference.z);
        }
      }
      const center = zoomAt(2, 400, 300);
      expect(center.x).toBeCloseTo(0);
      expect(center.y).toBeCloseTo(0);
      expect(zoomAt(2, 200, 150).x).toBeLessThan(0);
      expect(zoomAt(2, 600, 450).x).toBeGreaterThan(0);
    },
  );

  it("uses the visible orthographic zoom to scale a Shift-drag with IFC-Lite's real camera", () => {
    const listeners = new Map<string, (event: Event) => void>();
    const camera = new Camera();
    camera.setPosition(0, 0, 20);
    camera.setTarget(0, 0, 0);
    camera.setProjectionMode("orthographic");
    const canvas = {
      style: {},
      addEventListener: (
        name: string,
        listener: EventListenerOrEventListenerObject,
      ) => {
        if (typeof listener === "function") listeners.set(name, listener);
      },
      removeEventListener: (name: string) => listeners.delete(name),
      setPointerCapture: () => undefined,
      hasPointerCapture: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const renderer = {
      getCamera: () => camera,
      requestRender: () => undefined,
    } as unknown as Renderer;
    const interactions = new SceneInteractions({
      canvas,
      renderer,
      onPick: () => undefined,
    });
    interactions.attach();

    const drag = (pointerId: number) => {
      listeners.get("pointerdown")?.({
        button: 0,
        shiftKey: true,
        clientX: 100,
        clientY: 100,
        pointerId,
      } as PointerEvent);
      listeners.get("pointermove")?.({
        clientX: 140,
        clientY: 100,
        pointerId,
      } as PointerEvent);
      listeners.get("pointerup")?.({
        button: 0,
        pointerId,
        type: "pointerup",
      } as PointerEvent);
    };

    const start = { ...camera.getPosition() };
    drag(1);
    const afterFirstDrag = { ...camera.getPosition() };
    const firstDistance = Math.hypot(
      afterFirstDrag.x - start.x,
      afterFirstDrag.y - start.y,
      afterFirstDrag.z - start.z,
    );
    expect(firstDistance).toBeGreaterThan(0);

    camera.setOrthoSize(camera.getOrthoSize() / 4);
    drag(2);
    const afterZoomedDrag = camera.getPosition();
    const zoomedDistance = Math.hypot(
      afterZoomedDrag.x - afterFirstDrag.x,
      afterZoomedDrag.y - afterFirstDrag.y,
      afterZoomedDrag.z - afterFirstDrag.z,
    );
    expect(zoomedDistance).toBeCloseTo(firstDistance / 4);
    interactions.detach();
  });
});
