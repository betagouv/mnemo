import { countActiveBimFilterPresets } from "./bim-filter-presets";
import type {
  BimFilterGroup,
  BimFilterSettings,
} from "@mnemo/contracts/bim-filters";

export function haveSameBimFilterEffects(
  previous: BimFilterSettings,
  next: BimFilterSettings,
) {
  const effects = (settings: BimFilterSettings) =>
    settings.groups
      .filter((group) => group.enabled && group.assetIds.length > 0)
      .flatMap((group) =>
        group.rules
          .filter((rule) => rule.enabled)
          .map(({ action, query, color }) => ({
            assetIds: [...group.assetIds].sort(),
            action,
            query,
            color: action === "color" ? color : null,
          })),
      );
  return (
    JSON.stringify(previous.presets) === JSON.stringify(next.presets) &&
    JSON.stringify(effects(previous)) === JSON.stringify(effects(next))
  );
}
export function countActiveBimFilterGroups(settings: BimFilterSettings) {
  const activeGroups = settings.groups.filter(
    (group) =>
      group.enabled &&
      group.assetIds.length > 0 &&
      group.rules.some((rule) => rule.enabled),
  ).length;
  return activeGroups + countActiveBimFilterPresets(settings);
}
export function duplicateBimFilterGroup(group: BimFilterGroup): BimFilterGroup {
  return {
    ...group,
    id: crypto.randomUUID(),
    name: `${group.name.slice(0, 72)} (copie)`,
    rules: group.rules.map((rule) => ({ ...rule, id: crypto.randomUUID() })),
  };
}
