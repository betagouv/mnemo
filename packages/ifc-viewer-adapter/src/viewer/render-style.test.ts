import { describe, expect, it } from "vitest";
import {
  maxPixelRatio,
  opaqueElementIds,
  renderStyleFilter,
  renderStyleOptions,
  sectionCapStyleOptions,
} from "./render-style";

const plain = {
  renderStyle: "color",
  separationLines: true,
  contactShading: false,
} as const;

describe("render style", () => {
  it("lights the realistic style with a sky, soft sun shadows and full contact shading", () => {
    const options = renderStyleOptions({ ...plain, renderStyle: "realistic" });
    expect(options.environment.skyEnabled).toBe(true);
    expect(options.sunShadows).toEqual({ enabled: true, sunAngleDeg: 2 });
    expect(options.visualEnhancement.contactShading?.quality).toBe("high");
  });

  it("names every default again so that leaving a style turns its effects off", () => {
    expect(renderStyleOptions(plain)).toEqual({
      environment: {},
      sunShadows: { enabled: false },
      visualEnhancement: {
        contactShading: { quality: "off" },
        separationLines: {
          enabled: true,
          quality: "low",
          intensity: 0.5,
          radius: 1,
        },
      },
    });
  });

  it("lights the black and white style like the colour one, without lines when they are off", () => {
    const { environment, sunShadows, visualEnhancement } = renderStyleOptions({
      ...plain,
      renderStyle: "grayscale",
      separationLines: false,
    });
    expect(environment).toEqual({});
    expect(sunShadows).toEqual({ enabled: false });
    expect(visualEnhancement.separationLines).toEqual({
      enabled: false,
      quality: "low",
      intensity: 0.5,
      radius: 1,
    });
  });

  it("paints white the elements authored opaque, and leaves glazing its colour", () => {
    const alphas = new Map([
      [1, 1],
      [2, 0.4],
    ]);
    const scene = {
      getMeshDataPieceList: (id: number) =>
        alphas.has(id)
          ? [{ color: [0.2, 0.3, 0.4, alphas.get(id)!] }]
          : undefined,
    } as unknown as Parameters<typeof opaqueElementIds>[0];

    // Element 3 is drawn as instances only: no piece tells its colour.
    expect([...opaqueElementIds(scene, [1, 2, 3])]).toEqual([1, 3]);
  });

  it("turns separation lines off and contact shading on when asked", () => {
    const { visualEnhancement } = renderStyleOptions({
      renderStyle: "color",
      separationLines: false,
      contactShading: true,
    });
    expect(visualEnhancement.separationLines?.enabled).toBe(false);
    expect(visualEnhancement.contactShading?.quality).toBe("low");
  });

  it("desaturates the grayscale style only", () => {
    expect(renderStyleFilter("grayscale")).toBe("grayscale(1)");
    expect(renderStyleFilter("color")).toBe("none");
    expect(renderStyleFilter("realistic")).toBe("none");
  });

  it("fills the solid cut surfaces with one dark tone, without a pattern", () => {
    expect(sectionCapStyleOptions("solid")).toEqual({
      pattern: "solid",
      fillColor: [0.2, 0.2, 0.22, 1],
    });
  });

  it("leaves the hatched cut surfaces to the renderer's own hatch", () => {
    expect(sectionCapStyleOptions("hatched")).toEqual({});
  });

  it("draws fewer pixels as the quality goes down", () => {
    expect(maxPixelRatio("detailed")).toBe(2);
    expect(maxPixelRatio("balanced")).toBe(1);
    expect(maxPixelRatio("fluid")).toBe(0.75);
  });
});
