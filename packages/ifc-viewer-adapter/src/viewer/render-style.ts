import type { RenderOptions } from "@ifc-lite/renderer";
import type {
  DisplayQuality,
  RenderStyle,
  UserSettings,
} from "@mnemo/contracts/user-settings";

type RenderStyleOptions = Required<
  Pick<RenderOptions, "environment" | "sunShadows" | "visualEnhancement">
>;
type LightingOptions = Pick<RenderStyleOptions, "environment" | "sunShadows">;
export type RenderStyleSettings = Pick<
  UserSettings,
  "renderStyle" | "separationLines" | "contactShading"
>;

/** The renderer's default rig: flat studio light on the background colour. */
const studioLight: LightingOptions = {
  environment: {},
  sunShadows: { enabled: false },
};

/**
 * A clear afternoon: a warm sun, low enough to model the facades, over a blue
 * ambient that keeps the shaded sides readable (viewer space, Y up). The
 * shadows have the soft edge of a slightly hazy sky.
 */
const daylight: LightingOptions = {
  environment: {
    skyEnabled: true,
    sunDirection: [-0.45, 0.72, 0.52],
    sunColor: [1.0, 0.95, 0.84],
    sunIntensity: 0.82,
    skyColor: [0.4, 0.5, 0.66],
    groundColor: [0.3, 0.26, 0.2],
    ambientIntensity: 0.36,
    fillIntensity: 0.06,
    sunSoftness: 0.05,
    exposure: 0.95,
  },
  sunShadows: { enabled: true, sunAngleDeg: 2 },
};

/** Device pixels drawn per CSS pixel, at most: the screen's own ratio caps it too. */
const maxPixelRatios: Record<DisplayQuality, number> = {
  fluid: 0.75,
  balanced: 1,
  detailed: 2,
};

/**
 * Grayscale is the colour render desaturated on display, at no GPU cost.
 * The renderer keeps the last value of an omitted option, so every effect is
 * named, on or off.
 */
export function renderStyleOptions(
  settings: RenderStyleSettings,
): RenderStyleOptions {
  const realistic = settings.renderStyle === "realistic";
  return {
    ...(realistic ? daylight : studioLight),
    visualEnhancement: {
      contactShading: {
        quality: contactShadingQuality(settings),
      },
      separationLines: { enabled: settings.separationLines },
    },
  };
}

/** The realistic style shades contact areas at full resolution. */
function contactShadingQuality(settings: RenderStyleSettings) {
  if (settings.renderStyle === "realistic") return "high";
  return settings.contactShading ? "low" : "off";
}

/** The CSS filter that shows the canvas, and its captures, in this style. */
export function renderStyleFilter(style: RenderStyle) {
  return style === "grayscale" ? "grayscale(1)" : "none";
}

export function maxPixelRatio(quality: DisplayQuality) {
  return maxPixelRatios[quality];
}
