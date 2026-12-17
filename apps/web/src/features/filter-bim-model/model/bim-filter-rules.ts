import type { IfcVisualPlan } from "@mnemo/ifc-viewer-adapter";
import type {
  BimFilterSettings,
  BimFilterRule,
} from "@mnemo/contracts/bim-filters";
import type { BimFilterViewer } from "./viewer-target";
import {
  queryForBimFilterModel,
  type BimFilterModel,
} from "./bim-filter-model";
import {
  countActiveBimFilterPresets,
  readBimFilterPresets,
  hasBimFilterSelection,
  resolveBimFilterSelection,
} from "./bim-filter-presets";

export type { BimFilterRule } from "@mnemo/contracts/bim-filters";
export type BimFilterDraft = Omit<BimFilterRule, "id" | "enabled">;
export const bimFilterActionLabels = {
  isolate: "Isoler",
  hide: "Masquer",
  color: "Colorier",
} as const;

function rgbaFromHex(hex: string): [number, number, number, number] {
  const [r, g, b] = [1, 3, 5].map(
    (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
  );
  return [r, g, b, 1];
}

export function buildBimFilterPlan(
  settings: BimFilterSettings,
  models: readonly BimFilterModel[],
  viewer: Pick<BimFilterViewer, "findBimIds">,
  base: IfcVisualPlan,
): IfcVisualPlan {
  const hiddenIds = new Set(base.hiddenIds ?? []);
  const colors = Array.from(base.colors ?? []);
  const isolated = new Map<string, Set<number>>();
  let ruleCount = 0;
  // Presets come first: the colour of a custom rule wins over theirs.
  const presets = readBimFilterPresets(settings);
  ruleCount += countActiveBimFilterPresets(settings);
  for (const group of resolveBimFilterSelection(presets.hide, models, viewer))
    for (const id of group.ids) hiddenIds.add(id);
  for (const group of resolveBimFilterSelection(presets.color, models, viewer))
    colors.push({ ids: group.ids, color: rgbaFromHex(group.color) });
  if (hasBimFilterSelection(presets.isolate)) {
    // A preset isolates across the whole project: a model without a match shows nothing.
    for (const model of models)
      if (model.catalog) isolated.set(model.assetId, new Set());
    const focused = new Set(
      resolveBimFilterSelection(presets.isolate, models, viewer).flatMap(
        (group) => group.ids,
      ),
    );
    for (const model of models) {
      if (!model.catalog) continue;
      const kept = isolated.get(model.assetId);
      for (const id of viewer.findBimIds({}, model.assetId))
        if (focused.has(id)) kept?.add(id);
    }
  }
  for (const group of settings.groups) {
    if (!group.enabled || !group.assetIds.length) continue;
    for (const rule of group.rules) {
      if (!rule.enabled) continue;
      ruleCount += 1;
      const ids: number[] = [];
      for (const model of models) {
        if (!model.catalog || !group.assetIds.includes(model.assetId)) continue;
        const query = queryForBimFilterModel(rule.query, model.assetId);
        const matches = query ? viewer.findBimIds(query, model.assetId) : [];
        for (const id of matches) ids.push(id);
        if (rule.action === "isolate") {
          let focused = isolated.get(model.assetId);
          if (!focused) {
            focused = new Set();
            isolated.set(model.assetId, focused);
          }
          for (const id of matches) focused.add(id);
        }
      }
      if (rule.action === "hide") for (const id of ids) hiddenIds.add(id);
      if (rule.action === "color")
        colors.push({ ids, color: rgbaFromHex(rule.color) });
    }
  }
  let focusIds = base.focusIds ? new Set(base.focusIds) : null;
  if (isolated.size) {
    const baseline = focusIds;
    focusIds = new Set<number>();
    for (const model of models) {
      if (!model.catalog) continue;
      const ids =
        isolated.get(model.assetId) ?? viewer.findBimIds({}, model.assetId);
      for (const id of ids) if (!baseline || baseline.has(id)) focusIds.add(id);
    }
  }
  return {
    ...base,
    focusIds,
    hiddenIds,
    colors,
    // The isolation context is the account's setting, kept by the viewer.
    showContext: undefined,
    contextOpacity: undefined,
    label: ruleCount
      ? `${ruleCount} filtre${ruleCount > 1 ? "s" : ""} actif${ruleCount > 1 ? "s" : ""}`
      : base.label,
  };
}
