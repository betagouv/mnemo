import type {
  Renderer,
  RenderOptions,
  SectionCapStyleOptions,
} from "@ifc-lite/renderer";
import type {
  DisplayQuality,
  RenderStyle,
  SectionCapStyle,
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

type Scene = ReturnType<Renderer["getScene"]>;
type ElementColor = [number, number, number, number];

/** The black and white style paints the elements in this colour. */
export const whiteElement: ElementColor = [1, 1, 1, 1];

/** The renderer's own separation lines: thin and half strength. */
const thinLines = { quality: "low", intensity: 0.5, radius: 1 } as const;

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

/**
 * The fill of each cut surface style. The renderer completes a style with its
 * own defaults, a diagonal ink hatch on paper: the hatched style is that one.
 */
const sectionCapStyles: Record<SectionCapStyle, SectionCapStyleOptions> = {
  solid: { pattern: "solid", fillColor: [0.2, 0.2, 0.22, 1] },
  hatched: {},
};

/** Device pixels drawn per CSS pixel, at most: the screen's own ratio caps it too. */
const maxPixelRatios: Record<DisplayQuality, number> = {
  fluid: 0.75,
  balanced: 1,
  detailed: 2,
};

/**
 * Black and white shows white elements; the canvas filter desaturates what
 * keeps its colour (glazing, filter colours).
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
      separationLines: { enabled: settings.separationLines, ...thinLines },
    },
  };
}

/** The realistic style shades contact areas at full resolution. */
function contactShadingQuality(settings: RenderStyleSettings) {
  if (settings.renderStyle === "realistic") return "high";
  return settings.contactShading ? "low" : "off";
}

/**
 * The elements the black and white style paints white: those authored opaque.
 * A colour override is drawn opaque, so glazing keeps its own colour, which the
 * canvas filter desaturates.
 */
export function opaqueElementIds(scene: Scene, elementIds: Iterable<number>) {
  const opaque = new Set<number>();
  for (const id of elementIds) {
    const alpha = scene.getMeshDataPieceList?.(id)?.[0]?.color[3] ?? 1;
    if (alpha >= 0.99) opaque.add(id);
  }
  return opaque;
}

/** The CSS filter that shows the canvas, and its captures, in this style. */
export function renderStyleFilter(style: RenderStyle) {
  return style === "grayscale" ? "grayscale(1)" : "none";
}

export function sectionCapStyleOptions(style: SectionCapStyle) {
  return sectionCapStyles[style];
}

export function maxPixelRatio(quality: DisplayQuality) {
  return maxPixelRatios[quality];
}
