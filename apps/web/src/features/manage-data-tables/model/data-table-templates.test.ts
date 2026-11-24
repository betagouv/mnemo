import { dataTableDefinitionSchema } from "@mnemo/contracts/data-tables";
import type { ElementField } from "@mnemo/ifc-viewer-adapter";
import { describe, expect, it } from "vitest";

import { createDefinition, dataTableTemplates } from "./data-table-templates";

const template = (id: string) =>
  dataTableTemplates.find((item) => item.id === id)!;

const storey: ElementField = {
  field: { source: "location", set: "", name: "Storey" },
  filled: 10,
};

describe("data table templates", () => {
  it("finds a value under the name that the file uses", () => {
    const { columns, groupBy, totals } = createDefinition(template("rooms"), [
      storey,
      {
        field: {
          source: "property",
          set: "Données d'identification",
          name: "Nom",
        },
        filled: 10,
      },
      {
        field: { source: "quantity", set: "GSA", name: "GSA BIM Area" },
        filled: 9,
      },
    ]);
    expect(columns.map(({ label, field }) => [label, field.name])).toEqual([
      ["Niveau", "Storey"],
      ["Nom", "Nom"],
      ["Surface", "GSA BIM Area"],
    ]);
    expect(groupBy).toEqual([columns[0]!.id]);
    expect(totals).toEqual([columns[2]!.id]);
  });

  it("keeps the most filled match", () => {
    const { columns } = createDefinition(template("doors"), [
      {
        field: { source: "quantity", set: "Rare", name: "Width" },
        filled: 1,
      },
      {
        field: {
          source: "quantity",
          set: "Pset_BaseQuantities",
          name: "Width",
        },
        filled: 458,
      },
    ]);
    expect(columns.find(({ label }) => label === "Largeur")!.field.set).toBe(
      "Pset_BaseQuantities",
    );
  });

  it("shows the expected properties that the file lacks", () => {
    const { columns } = createDefinition(template("doors"), [storey]);
    expect(columns.map(({ label }) => label)).toEqual([
      "Niveau",
      "Résistance au feu",
      "Acoustique",
    ]);
  });

  it("creates definitions that can be saved", () => {
    for (const item of [null, ...dataTableTemplates])
      expect(
        dataTableDefinitionSchema.safeParse(createDefinition(item, [storey]))
          .success,
      ).toBe(true);
  });
});
