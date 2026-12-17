import type {
  BimFilterPresetAction,
  BimFilterPresets,
  BimFilterSelection,
  BimFilterSettings,
} from "@mnemo/contracts/bim-filters";
import type { BimFilterModel } from "./bim-filter-model";
import type { BimFilterViewer } from "./viewer-target";

export const bimFilterPresetActions = ["isolate", "color", "hide"] as const;

export const emptyBimFilterSelection: BimFilterSelection = {
  storeyNames: [],
  assetIds: [],
  ifcClasses: [],
};

const emptyBimFilterPresets: BimFilterPresets = {
  isolate: emptyBimFilterSelection,
  color: emptyBimFilterSelection,
  hide: emptyBimFilterSelection,
};

/** Only colouring takes every value at once: isolating or hiding everything shows nothing useful. */
function pickedValuesOnly(selection: BimFilterSelection): BimFilterSelection {
  return {
    storeyNames: selection.storeyNames,
    assetIds: selection.assetIds,
    ifcClasses: selection.ifcClasses,
  };
}

/** The presets of a project as they apply. */
export function readBimFilterPresets(
  settings: BimFilterSettings,
): BimFilterPresets {
  const presets = settings.presets ?? emptyBimFilterPresets;
  return {
    isolate: pickedValuesOnly(presets.isolate),
    color: presets.color,
    hide: pickedValuesOnly(presets.hide),
  };
}

const palette = [
  "#6a6af4",
  "#009081",
  "#e4794a",
  "#a558a0",
  "#c8aa39",
  "#518fff",
  "#ce0500",
  "#98ab68",
  "#ffbdbd",
  "#865c28",
  "#00ac8c",
  "#d8a0ff",
  "#ffca00",
  "#2a6692",
  "#f66e19",
  "#6c4238",
];

/** The cream white of the elements that belong to no level. */
const noStoreyColor = "#f3ead7";

function hexFromHsl(hue: number, saturation: number, lightness: number) {
  const chroma = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const position = (offset + hue / 30) % 12;
    const value =
      lightness -
      chroma * Math.max(-1, Math.min(position - 3, 9 - position, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * One colour per value. Beyond the hand-picked palette, hues are spread over
 * the wheel and alternate between two lightnesses, so that none repeats.
 */
function distinctColors(count: number): string[] {
  if (count <= palette.length) return palette.slice(0, count);
  return Array.from({ length: count }, (_, index) =>
    hexFromHsl((index * 360) / count, 0.62, index % 2 ? 0.42 : 0.6),
  );
}

export function hasBimFilterSelection(selection: BimFilterSelection) {
  return (
    Boolean(
      selection.allStoreys || selection.allAssets || selection.allClasses,
    ) ||
    selection.storeyNames.length +
      selection.assetIds.length +
      selection.ifcClasses.length >
      0
  );
}

export function countActiveBimFilterPresets(settings: BimFilterSettings) {
  const presets = readBimFilterPresets(settings);
  return bimFilterPresetActions.filter((action) =>
    hasBimFilterSelection(presets[action]),
  ).length;
}

type PresetValue = { value: string; label: string; color: string };

/**
 * What the loaded models offer to a preset, each value with its colour.
 * Storeys go by name, so that a preset follows the models added to or removed
 * from the project.
 */
export function listBimFilterPresetOptions(models: readonly BimFilterModel[]) {
  const storeyNames = new Set<string>();
  const ifcClasses = new Set<string>();
  for (const model of models) {
    for (const storey of model.catalog?.storeys ?? [])
      storeyNames.add(storey.name);
    for (const type of model.catalog?.types ?? [])
      ifcClasses.add(type.ifcClass);
  }
  const loaded = models.filter((model) => model.catalog);
  const colored = (
    values: { value: string; label: string }[],
  ): PresetValue[] => {
    const colors = distinctColors(values.length);
    return values.map((item, index) => ({ ...item, color: colors[index] }));
  };
  return {
    storeys: colored(
      [...storeyNames].map((name) => ({ value: name, label: name })),
    ),
    assets: colored(
      loaded.map((model) => ({ value: model.assetId, label: model.fileName })),
    ),
    ifcClasses: colored(
      [...ifcClasses]
        .sort((left, right) => left.localeCompare(right))
        .map((ifcClass) => ({ value: ifcClass, label: ifcClass })),
    ),
  };
}

type PresetViewer = Pick<BimFilterViewer, "findBimIds">;
type ColoredElements = { ids: number[]; color: string };

/** One list of a preset: the elements of each ticked value. */
type ListMatch = { groups: ColoredElements[] };

function matchList(
  options: PresetValue[],
  takesAll: boolean,
  picked: readonly string[],
  elementIds: (value: string) => number[],
): ListMatch {
  return {
    groups: options
      .filter((option) => takesAll || picked.includes(option.value))
      .map((option) => ({
        ids: elementIds(option.value),
        color: option.color,
      })),
  };
}

function allElementIds(
  models: readonly BimFilterModel[],
  viewer: PresetViewer,
) {
  return models.flatMap((model) =>
    model.catalog ? viewer.findBimIds({}, model.assetId) : [],
  );
}

/**
 * The elements a preset applies to, grouped by colour. Every ticked value
 * adds its elements, whatever its list: a model with class IfcDoor is that
 * model and every door. The last group wins a shared element: a class is more
 * precise than a level, a level than a model.
 */
export function resolveBimFilterSelection(
  selection: BimFilterSelection,
  models: readonly BimFilterModel[],
  viewer: PresetViewer,
): ColoredElements[] {
  if (!hasBimFilterSelection(selection)) return [];
  const options = listBimFilterPresetOptions(models);
  const assets = matchList(
    options.assets,
    selection.allAssets ?? false,
    selection.assetIds,
    (assetId) => viewer.findBimIds({}, assetId),
  );
  const storeys = matchList(
    options.storeys,
    selection.allStoreys ?? false,
    selection.storeyNames,
    (name) =>
      models.flatMap((model) => {
        const storeyIds = (model.catalog?.storeys ?? [])
          .filter((storey) => storey.name === name)
          .map((storey) => storey.expressId);
        return storeyIds.length
          ? viewer.findBimIds({ storeyIds }, model.assetId)
          : [];
      }),
  );
  const classes = matchList(
    options.ifcClasses,
    selection.allClasses ?? false,
    selection.ifcClasses,
    (ifcClass) =>
      models.flatMap((model) =>
        model.catalog
          ? viewer.findBimIds({ ifcClasses: [ifcClass] }, model.assetId)
          : [],
      ),
  );
  const groups = [...assets.groups];
  if (selection.allStoreys) {
    const inStorey = new Set(storeys.groups.flatMap((group) => group.ids));
    groups.push({
      ids: allElementIds(models, viewer).filter((id) => !inStorey.has(id)),
      color: noStoreyColor,
    });
  }
  groups.push(...storeys.groups, ...classes.groups);
  return groups;
}

export type { BimFilterPresetAction };
