import { z } from "zod";

/** How the 3D scene is drawn: authored colours, white elements (`grayscale`), or lit with sky and shadows. */
export const renderStyleSchema = z.enum(["color", "grayscale", "realistic"]);
export type RenderStyle = z.infer<typeof renderStyleSchema>;

/** The sharpness of the 3D render, traded against the work of the graphics card. */
export const displayQualitySchema = z.enum(["fluid", "balanced", "detailed"]);
export type DisplayQuality = z.infer<typeof displayQualitySchema>;

/** What fills the surfaces cut by a section: one flat tone, or the renderer's diagonal hatch. */
export const sectionCapStyleSchema = z.enum(["solid", "hatched"]);
export type SectionCapStyle = z.infer<typeof sectionCapStyleSchema>;

export const MIN_ISOLATION_CONTEXT_OPACITY = 0.01;
export const MAX_ISOLATION_CONTEXT_OPACITY = 0.5;
const isolationContextOpacitySchema = z
  .number()
  .min(MIN_ISOLATION_CONTEXT_OPACITY)
  .max(MAX_ISOLATION_CONTEXT_OPACITY);

export const userSettingsSchema = z.object({
  renderStyle: renderStyleSchema,
  displayQuality: displayQualitySchema,
  /** Thin dark lines between neighbouring elements. */
  separationLines: z.boolean(),
  /** Darkened corners and contact areas; the realistic style always has it. */
  contactShading: z.boolean(),
  /** Fill of the surfaces cut by a section plane or box. */
  sectionCaps: z.boolean(),
  sectionCapStyle: sectionCapStyleSchema,
  /** Leaves the voids cut in walls and slabs (IfcOpeningElement) out of the scene and of the explorer. */
  hideOpenings: z.boolean(),
  /** Leaves the rooms (IfcSpace) out of the scene and of the explorer. */
  hideSpaces: z.boolean(),
  /** Keeps what an isolation leaves out as a transparent context instead of removing it. */
  isolationContext: z.boolean(),
  /** Opacity of that context, from 0 (invisible) to 1 (opaque). */
  isolationContextOpacity: isolationContextOpacitySchema,
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

/** The viewer as it looks without any saved setting. */
export const defaultUserSettings: UserSettings = {
  renderStyle: "color",
  displayQuality: "detailed",
  separationLines: true,
  contactShading: false,
  sectionCaps: true,
  sectionCapStyle: "solid",
  hideOpenings: true,
  hideSpaces: false,
  isolationContext: true,
  isolationContextOpacity: MIN_ISOLATION_CONTEXT_OPACITY,
};

/** Reads a stored document: a setting that is absent or no longer known takes its default. */
export const storedUserSettingsSchema = z.object({
  renderStyle: renderStyleSchema.catch(defaultUserSettings.renderStyle),
  displayQuality: displayQualitySchema.catch(
    defaultUserSettings.displayQuality,
  ),
  separationLines: z.boolean().catch(defaultUserSettings.separationLines),
  contactShading: z.boolean().catch(defaultUserSettings.contactShading),
  sectionCaps: z.boolean().catch(defaultUserSettings.sectionCaps),
  sectionCapStyle: sectionCapStyleSchema.catch(
    defaultUserSettings.sectionCapStyle,
  ),
  hideOpenings: z.boolean().catch(defaultUserSettings.hideOpenings),
  hideSpaces: z.boolean().catch(defaultUserSettings.hideSpaces),
  isolationContext: z.boolean().catch(defaultUserSettings.isolationContext),
  isolationContextOpacity: isolationContextOpacitySchema.catch(
    defaultUserSettings.isolationContextOpacity,
  ),
});
