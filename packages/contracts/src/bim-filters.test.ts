import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  bimFilterSettingsSchema,
  removeBimFilterAsset,
  type BimFilterSettings,
} from "./bim-filters";
function settings(): BimFilterSettings {
  return {
    groups: [
      {
        id: randomUUID(),
        name: "Structure",
        assetIds: [randomUUID()],
        enabled: false,
        rules: [
          {
            id: randomUUID(),
            enabled: true,
            action: "color",
            color: "#123abc",
            query: { ifcClasses: ["IfcWall"], storeys: [] },
          },
        ],
      },
    ],
  };
}
describe("BIM filter contracts", () => {
  it("accepts named parents and independently enabled children", () =>
    expect(bimFilterSettingsSchema.safeParse(settings()).success).toBe(true));
  it("drops the isolation context that older documents stored", () => {
    const stored = { ...settings(), showContext: false, contextOpacity: 0.3 };
    expect(Object.keys(bimFilterSettingsSchema.parse(stored))).toEqual([
      "groups",
    ]);
  });
  it("rejects duplicate ids across all groups and children", () => {
    const input = settings();
    input.groups.push({ ...input.groups[0], id: randomUUID() });
    expect(bimFilterSettingsSchema.safeParse(input).success).toBe(false);
  });
  it("validates names and colors", () => {
    const input = settings(),
      group = input.groups[0],
      rule = group.rules[0];
    for (const invalid of [
      { ...input, groups: [{ ...group, name: " " }] },
      {
        ...input,
        groups: [{ ...group, rules: [{ ...rule, color: "url(evil)" }] }],
      },
    ])
      expect(bimFilterSettingsSchema.safeParse(invalid).success).toBe(false);
  });
  it("accepts an active rule without criteria: it takes every element", () => {
    const input = settings();
    input.groups[0].rules[0].query = { ifcClasses: [], storeys: [] };
    expect(bimFilterSettingsSchema.safeParse(input).success).toBe(true);
  });
  it("removes a deleted model from the tabs and keeps their other values", () => {
    const input = settings();
    const assetId = input.groups[0].assetIds[0];
    const selection = {
      storeyNames: ["RDC"],
      assetIds: [assetId],
      ifcClasses: ["IfcDoor"],
    };
    input.presets = { isolate: selection, color: selection, hide: selection };
    expect(bimFilterSettingsSchema.safeParse(input).success).toBe(true);
    const output = removeBimFilterAsset(input, assetId);
    expect(output.presets?.hide).toEqual({ ...selection, assetIds: [] });
  });
});

it("rejects levels from models outside a group and duplicate targets", () => {
  const input = settings();
  const group = input.groups[0];
  group.rules[0].query.storeys = [{ assetId: randomUUID(), storeyId: 42 }];
  expect(bimFilterSettingsSchema.safeParse(input).success).toBe(false);
  group.rules[0].query.storeys = [];
  group.assetIds.push(group.assetIds[0]);
  expect(bimFilterSettingsSchema.safeParse(input).success).toBe(false);
});

it("retains definitions and disables emptied groups and level-only rules", () => {
  const input = settings();
  const group = input.groups[0];
  group.enabled = true;
  group.rules[0].query = {
    ifcClasses: [],
    storeys: [{ assetId: group.assetIds[0], storeyId: 42 }],
  };
  const output = removeBimFilterAsset(input, group.assetIds[0]);
  expect(output.groups[0]).toMatchObject({
    id: group.id,
    enabled: false,
    assetIds: [],
  });
  expect(output.groups[0].rules[0]).toMatchObject({
    id: group.rules[0].id,
    enabled: false,
    query: { ifcClasses: [], storeys: [] },
  });
  expect(bimFilterSettingsSchema.parse(output)).toEqual(output);
  expect(input.groups[0].assetIds).toHaveLength(1);
});
