import { z } from "zod";

export const bimFilterQuerySchema = z.object({
  ifcClasses: z.array(z.string().regex(/^Ifc[A-Za-z0-9]{1,80}$/)).max(200),
  storeys: z
    .array(
      z.object({
        assetId: z.uuid(),
        storeyId: z.number().int().positive().max(2147483647),
      }),
    )
    .max(500),
});
/** A rule without class or storey applies to every element of the targeted models. */
export const bimFilterRuleSchema = z.object({
  id: z.uuid(),
  enabled: z.boolean(),
  action: z.enum(["isolate", "hide", "color"]),
  query: bimFilterQuerySchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export const bimFilterGroupSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    assetIds: z.array(z.uuid()).max(500),
    rules: z.array(bimFilterRuleSchema),
  })
  .superRefine((group, context) => {
    if (new Set(group.assetIds).size !== group.assetIds.length)
      context.addIssue({
        code: "custom",
        message: "Maquettes ciblées dupliquées.",
      });
    if (group.enabled && !group.assetIds.length)
      context.addIssue({
        code: "custom",
        message: "Choisissez une maquette pour activer la vue filtrée.",
      });
    if (
      group.rules.some((rule) =>
        rule.query.storeys.some(
          (level) => !group.assetIds.includes(level.assetId),
        ),
      )
    )
      context.addIssue({
        code: "custom",
        message: "Chaque niveau doit appartenir à une maquette ciblée.",
      });
  });
/**
 * The values ticked in a preset; storeys go by name to hold for every model.
 * An `all…` flag takes every value of the models loaded at that moment.
 */
export const bimFilterSelectionSchema = z.object({
  allStoreys: z.boolean().optional(),
  allAssets: z.boolean().optional(),
  allClasses: z.boolean().optional(),
  storeyNames: z.array(z.string().min(1).max(255)).max(500),
  assetIds: z.array(z.uuid()).max(500),
  ifcClasses: z.array(z.string().regex(/^Ifc[A-Za-z0-9]{1,80}$/)).max(200),
});
/** One selection per action, computed from the loaded models, never stored as rules. */
export const bimFilterPresetsSchema = z.object({
  isolate: bimFilterSelectionSchema,
  color: bimFilterSelectionSchema,
  hide: bimFilterSelectionSchema,
});
export const bimFilterSettingsSchema = z
  .object({
    groups: z.array(bimFilterGroupSchema),
    presets: bimFilterPresetsSchema.optional(),
  })
  .superRefine(({ groups }, context) => {
    const ids = [
      ...groups.map((group) => group.id),
      ...groups.flatMap((group) => group.rules.map((rule) => rule.id)),
    ];
    if (new Set(ids).size !== ids.length)
      context.addIssue({
        code: "custom",
        message: "Identifiants de filtres dupliqués.",
      });
  });
export const saveBimFiltersSchema = z.object({
  projectId: z.uuid(),
  version: z.number().int().min(0).max(2147483646),
  settings: bimFilterSettingsSchema,
});
export type BimFilterQuery = z.infer<typeof bimFilterQuerySchema>;
export type BimFilterRule = z.infer<typeof bimFilterRuleSchema>;
export type BimFilterSelection = z.infer<typeof bimFilterSelectionSchema>;
export type BimFilterPresets = z.infer<typeof bimFilterPresetsSchema>;
export type BimFilterPresetAction = keyof BimFilterPresets;
export type BimFilterGroup = z.infer<typeof bimFilterGroupSchema>;
export type BimFilterSettings = z.infer<typeof bimFilterSettingsSchema>;
export type SaveBimFiltersInput = z.infer<typeof saveBimFiltersSchema>;
export type SavedBimFilters = SaveBimFiltersInput;

export function hasBimFilterCriteria(query: BimFilterQuery) {
  return query.ifcClasses.length + query.storeys.length > 0;
}

export function retargetBimFilterGroup(
  group: BimFilterGroup,
  assetIds: string[],
): BimFilterGroup {
  return {
    ...group,
    assetIds,
    enabled: group.enabled && assetIds.length > 0,
    rules: group.rules.map((rule) => {
      const query = {
        ...rule.query,
        storeys: rule.query.storeys.filter((level) =>
          assetIds.includes(level.assetId),
        ),
      };
      return {
        ...rule,
        query,
        // A rule that loses its last storey must not start matching everything.
        enabled:
          rule.enabled &&
          (hasBimFilterCriteria(query) || !hasBimFilterCriteria(rule.query)),
      };
    }),
  };
}

export function removeBimFilterAsset(
  settings: BimFilterSettings,
  assetId: string,
): BimFilterSettings {
  const withoutAsset = (selection: BimFilterSelection) => ({
    ...selection,
    assetIds: selection.assetIds.filter((id) => id !== assetId),
  });
  return {
    ...settings,
    presets: settings.presets && {
      isolate: withoutAsset(settings.presets.isolate),
      color: withoutAsset(settings.presets.color),
      hide: withoutAsset(settings.presets.hide),
    },
    groups: settings.groups.map((group) =>
      retargetBimFilterGroup(
        group,
        group.assetIds.filter((id) => id !== assetId),
      ),
    ),
  };
}
