import { describe, expect, it } from "vitest";
import {
  maxPixelRatio,
  renderStyleFilter,
  renderStyleOptions,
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

  it("names every default again so that leaving the realistic style turns its effects off", () => {
    for (const renderStyle of ["color", "grayscale"] as const) {
      expect(renderStyleOptions({ ...plain, renderStyle })).toEqual({
        environment: {},
        sunShadows: { enabled: false },
        visualEnhancement: {
          contactShading: { quality: "off" },
          separationLines: { enabled: true },
        },
      });
    }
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

  it("draws fewer pixels as the quality goes down", () => {
    expect(maxPixelRatio("detailed")).toBe(2);
    expect(maxPixelRatio("balanced")).toBe(1);
    expect(maxPixelRatio("fluid")).toBe(0.75);
  });
});
