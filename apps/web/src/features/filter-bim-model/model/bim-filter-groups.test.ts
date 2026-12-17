import { describe, expect, it } from "vitest";
import type {
  BimFilterGroup,
  BimFilterSettings,
} from "@mnemo/contracts/bim-filters";
import {
  countActiveBimFilterGroups,
  duplicateBimFilterGroup,
  haveSameBimFilterEffects,
} from "./bim-filter-groups";

function group(): BimFilterGroup {
  return {
    id: "group",
    name: "Structure",
    enabled: true,
    assetIds: ["a", "b"],
    rules: [
      {
        id: "rule",
        enabled: true,
        action: "color",
        color: "#6a6af4",
        query: { ifcClasses: ["IfcWall"], storeys: [] },
      },
    ],
  };
}
const noSelection = { storeyNames: [], assetIds: [], ifcClasses: [] };

describe("project BIM filter groups", () => {
  it("counts each active view once regardless of its number of targets", () => {
    const settings: BimFilterSettings = {
      groups: [{ ...group(), enabled: false }],
    };
    expect(countActiveBimFilterGroups(settings)).toBe(0);
    settings.groups[0].enabled = true;
    expect(countActiveBimFilterGroups(settings)).toBe(1);
    settings.groups.push(duplicateBimFilterGroup(settings.groups[0]));
    expect(countActiveBimFilterGroups(settings)).toBe(2);
    for (const item of settings.groups)
      for (const rule of item.rules) rule.enabled = false;
    expect(countActiveBimFilterGroups(settings)).toBe(0);
  });
  it("counts each tab that selects something as one more filter", () => {
    const settings: BimFilterSettings = {
      groups: [group()],
      presets: {
        isolate: noSelection,
        color: { ...noSelection, allStoreys: true },
        hide: { ...noSelection, ifcClasses: ["IfcDoor", "IfcWindow"] },
      },
    };
    expect(countActiveBimFilterGroups(settings)).toBe(3);
  });
  it("distinguishes changes to targets from metadata-only changes", () => {
    const previous: BimFilterSettings = { groups: [group()] };
    const next = structuredClone(previous);
    next.groups[0].name = "Renommé";
    expect(haveSameBimFilterEffects(previous, next)).toBe(true);
    next.groups[0].assetIds.push("c");
    expect(haveSameBimFilterEffects(previous, next)).toBe(false);
    next.groups[0].enabled = false;
    previous.groups[0].enabled = false;
    expect(haveSameBimFilterEffects(previous, next)).toBe(true);
    next.presets = {
      isolate: noSelection,
      color: noSelection,
      hide: { ...noSelection, ifcClasses: ["IfcDoor"] },
    };
    expect(haveSameBimFilterEffects(previous, next)).toBe(false);
  });
  it("duplicates targets and criteria with fresh group and child ids", () => {
    const original = group();
    const copy = duplicateBimFilterGroup(original);
    expect(copy.id).not.toBe(original.id);
    expect(copy.rules[0].id).not.toBe(original.rules[0].id);
    expect(copy.assetIds).toEqual(original.assetIds);
    expect(copy.rules[0].query).toEqual(original.rules[0].query);
  });
});
