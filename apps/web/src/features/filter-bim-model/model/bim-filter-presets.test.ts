import { describe, expect, it } from "vitest";
import type { IfcBimQuery } from "@mnemo/ifc-viewer-adapter";
import type { BimFilterModel } from "./bim-filter-model";
import {
  listBimFilterPresetOptions,
  readBimFilterPresets,
  resolveBimFilterSelection,
} from "./bim-filter-presets";

const storey = (expressId: number, name: string) => ({
  expressId,
  name,
  elementCount: 1,
  elevation: 0,
});
const type = (ifcClass: string) => ({ ifcClass, elementCount: 1 });
// Model "a": wall 1 on RDC, door 2 on R+1, slab 3 on no level.
// Model "b": wall 101 on its own RDC.
const models = [
  {
    assetId: "a",
    fileName: "a.ifc",
    catalog: {
      types: [type("IfcWall"), type("IfcDoor"), type("IfcSlab")],
      storeys: [storey(10, "RDC"), storey(11, "R+1")],
      unassignedCount: 1,
    },
  },
  {
    assetId: "b",
    fileName: "b.ifc",
    catalog: {
      types: [type("IfcWall")],
      storeys: [storey(10, "RDC")],
      unassignedCount: 0,
    },
  },
] as BimFilterModel[];
const elements = [
  { id: 1, assetId: "a", ifcClass: "IfcWall", storeyId: 10 },
  { id: 2, assetId: "a", ifcClass: "IfcDoor", storeyId: 11 },
  { id: 3, assetId: "a", ifcClass: "IfcSlab", storeyId: null },
  { id: 101, assetId: "b", ifcClass: "IfcWall", storeyId: 10 },
];
const viewer = {
  findBimIds: (query: IfcBimQuery, assetId?: string | null) =>
    elements
      .filter(
        (element) =>
          element.assetId === assetId &&
          (!query.ifcClasses?.length ||
            query.ifcClasses.includes(element.ifcClass)) &&
          (!query.storeyIds?.length ||
            (element.storeyId !== null &&
              query.storeyIds.includes(element.storeyId))),
      )
      .map((element) => element.id),
};
const noSelection = { storeyNames: [], assetIds: [], ifcClasses: [] };
const idsOf = (selection: Parameters<typeof resolveBimFilterSelection>[0]) =>
  resolveBimFilterSelection(selection, models, viewer).map(
    (group) => group.ids,
  );

describe("BIM filter tabs", () => {
  it("selects nothing while no value is ticked", () =>
    expect(idsOf(noSelection)).toEqual([]));
  it("follows a level by its name across the loaded models", () =>
    expect(idsOf({ ...noSelection, storeyNames: ["RDC"] })).toEqual([
      [1, 101],
    ]));
  it("adds up the values of every list, from the model to the class", () =>
    expect(
      idsOf({
        storeyNames: ["R+1"],
        assetIds: ["b"],
        ifcClasses: ["IfcSlab"],
      }),
    ).toEqual([[101], [2], [3]]));
  it("gives the elements outside every level their own cream colour", () => {
    const groups = resolveBimFilterSelection(
      { ...noSelection, allStoreys: true },
      models,
      viewer,
    );
    expect(groups.map((group) => group.ids)).toEqual([[3], [1, 101], [2]]);
    expect(groups[0].color).toBe("#f3ead7");
    expect(groups[1].color).not.toBe(groups[2].color);
  });
  it("takes every value at once only when colouring", () => {
    const all = { ...noSelection, allClasses: true, ifcClasses: ["IfcDoor"] };
    const presets = readBimFilterPresets({
      groups: [],
      presets: { isolate: all, color: all, hide: all },
    });
    expect(presets.color.allClasses).toBe(true);
    expect(presets.isolate).toEqual({
      ...noSelection,
      ifcClasses: ["IfcDoor"],
    });
    expect(presets.hide).toEqual({ ...noSelection, ifcClasses: ["IfcDoor"] });
  });
  it("keeps one distinct colour per value beyond the hand-picked palette", () => {
    const many = [
      {
        ...models[0],
        catalog: {
          ...models[0].catalog!,
          storeys: Array.from({ length: 40 }, (_, index) =>
            storey(index + 1, `N${index}`),
          ),
        },
      },
    ] as BimFilterModel[];
    const colors = listBimFilterPresetOptions(many).storeys.map(
      (option) => option.color,
    );
    expect(new Set(colors).size).toBe(40);
    expect(colors.every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
  });
});
