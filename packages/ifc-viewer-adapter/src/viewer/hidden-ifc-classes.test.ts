import type { IfcDataStore } from "@ifc-lite/parser";
import type { FederationRegistry } from "@ifc-lite/renderer";
import { describe, expect, it } from "vitest";

import { HiddenIfcClasses } from "./hidden-ifc-classes";

const classes = new Map([
  [1, "IfcWall"],
  [2, "IfcOpeningElement"],
  [3, "IfcSpace"],
  [4, "IFCOPENINGSTANDARDCASE"],
]);

function setup(meshIds = new Set([1, 2, 3, 4])) {
  const store = {
    entities: { getTypeName: (id: number) => classes.get(id) },
  } as unknown as IfcDataStore;
  const federation = {
    fromGlobalId: (id: number) => ({ modelId: "a", expressId: id }),
  } as unknown as FederationRegistry;
  const models = new Map([["a", { store, meshIds }]]);
  return { hidden: new HiddenIfcClasses(models, federation), meshIds };
}

describe("IFC classes hidden by the account's settings", () => {
  it("hides nothing until a setting asks for it", () => {
    const { hidden } = setup();
    expect(hidden.apply({ hideOpenings: false, hideSpaces: false })).toBe(
      false,
    );
    expect([...hidden.hiddenIds]).toEqual([]);
    expect(hidden.hides("IfcOpeningElement")).toBe(false);
  });

  it("hides the openings, whatever the spelling of their class, and keeps the rooms", () => {
    const { hidden } = setup();
    expect(hidden.apply({ hideOpenings: true, hideSpaces: false })).toBe(true);
    expect([...hidden.hiddenIds]).toEqual([2, 4]);
    expect(hidden.hides("IfcOpeningElement")).toBe(true);
    expect(hidden.hides("IfcSpace")).toBe(false);
  });

  it("hides the rooms alone", () => {
    const { hidden } = setup();
    hidden.apply({ hideOpenings: false, hideSpaces: true });
    expect([...hidden.hiddenIds]).toEqual([3]);
  });

  it("shows the elements again when the setting is turned off", () => {
    const { hidden } = setup();
    hidden.apply({ hideOpenings: true, hideSpaces: true });
    expect(hidden.apply({ hideOpenings: false, hideSpaces: false })).toBe(true);
    expect([...hidden.hiddenIds]).toEqual([]);
  });

  it("reports no change when the same classes are asked again", () => {
    const { hidden } = setup();
    hidden.apply({ hideOpenings: true, hideSpaces: false });
    expect(hidden.apply({ hideOpenings: true, hideSpaces: false })).toBe(false);
  });

  it("hides the elements of a model that loads after the setting", () => {
    const { hidden, meshIds } = setup(new Set([1]));
    hidden.apply({ hideOpenings: true, hideSpaces: false });
    meshIds.add(2);
    hidden.rebuild();
    expect([...hidden.hiddenIds]).toEqual([2]);
  });
});
