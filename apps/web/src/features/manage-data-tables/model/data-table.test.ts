import type {
  DataTableDefinition,
  DataTableField,
  DataTableFilter,
} from "@mnemo/contracts/data-tables";
import type { ElementTable, ElementValue } from "@mnemo/ifc-viewer-adapter";
import { describe, expect, it } from "vitest";

import {
  buildDataTable,
  dataTableFields,
  summarySums,
  summaryTitle,
  type DataTable,
} from "./data-table";

const storeyId = "00000000-0000-4000-8000-000000000001";
const serviceId = "00000000-0000-4000-8000-000000000002";
const areaId = "00000000-0000-4000-8000-000000000003";
const filterId = "00000000-0000-4000-8000-000000000004";

const storey: DataTableField = { source: "location", set: "", name: "Storey" };
const service: DataTableField = {
  source: "property",
  set: "Pièce",
  name: "Service",
};
const area: DataTableField = {
  source: "quantity",
  set: "BaseQuantities",
  name: "NetFloorArea",
};

function definition(
  update: Partial<DataTableDefinition> = {},
): DataTableDefinition {
  return {
    ifcClasses: ["IfcSpace"],
    assetIds: null,
    columns: [
      { id: storeyId, field: storey, label: "Niveau" },
      { id: serviceId, field: service, label: "Service" },
      { id: areaId, field: area, label: "Surface" },
    ],
    filters: [],
    groupBy: [],
    showElements: true,
    sort: null,
    totals: [areaId],
    ...update,
  };
}

function elements(...values: ElementValue[][]): ElementTable {
  return {
    columns: [
      { numeric: false, unit: null },
      { numeric: false, unit: null },
      { numeric: true, unit: "m²" },
    ],
    rows: values.map((row, index) => ({
      assetId: "a",
      expressId: index + 1,
      values: row,
    })),
  };
}

const rooms = elements(
  ["R+1", "R&D", 28],
  ["RDC", "Communs", 17.5],
  ["R+1", "Communs", 10],
  ["R+10", null, null],
  ["RDC", "R&D", 12],
);

function build(update: Partial<DataTableDefinition> = {}) {
  return buildDataTable({
    title: "Pièces",
    definition: definition(update),
    elements: rooms,
    storeys: ["RDC", "R+1", "R+10"],
  });
}

function summary({ lines }: DataTable) {
  return lines.map((line) => {
    if (line.kind === "row") return line.row.values.join(" ");
    const sum = summarySums(line)[2];
    return sum ? `${summaryTitle(line)} = ${sum.value}` : summaryTitle(line);
  });
}

function matching(
  filter: Pick<DataTableFilter, "operator" | "value">,
  field = area,
) {
  return build({ filters: [{ id: filterId, field, ...filter }] }).totals.count;
}

describe("data tables", () => {
  it("groups by storey from bottom to top, with subtotals and a total", () => {
    expect(summary(build({ groupBy: [storeyId] }))).toEqual([
      "Niveau : RDC (2)",
      "RDC Communs 17.5",
      "RDC R&D 12",
      "Sous-total RDC (2) = 29.5",
      "Niveau : R+1 (2)",
      "R+1 R&D 28",
      "R+1 Communs 10",
      "Sous-total R+1 (2) = 38",
      "Niveau : R+10 (1)",
      "R+10  ",
      "Sous-total R+10 (1) = 0",
      "Total (5) = 67.5",
    ]);
  });

  it("nests groups and keeps the elements without a value last", () => {
    expect(
      summary(build({ groupBy: [serviceId, storeyId], totals: [] })),
    ).toEqual([
      "Service : Communs (2)",
      "Niveau : RDC (1)",
      "RDC Communs 17.5",
      "Niveau : R+1 (1)",
      "R+1 Communs 10",
      "Service : R&D (2)",
      "Niveau : RDC (1)",
      "RDC R&D 12",
      "Niveau : R+1 (1)",
      "R+1 R&D 28",
      "Service : Non renseigné (1)",
      "Niveau : R+10 (1)",
      "R+10  ",
      "Total (5)",
    ]);
  });

  it("summarises the groups without their elements", () => {
    expect(
      summary(build({ groupBy: [serviceId], showElements: false })),
    ).toEqual([
      "Service : Communs (2) = 27.5",
      "Service : R&D (2) = 40",
      "Service : Non renseigné (1) = 0",
      "Total (5) = 67.5",
    ]);
  });

  it("tells how many elements a sum covers", () => {
    expect(build().totals.sums).toEqual([
      null,
      null,
      { value: 67.5, filled: 4 },
    ]);
  });

  it("sorts inside groups and leaves empty values last in both directions", () => {
    const areas = (direction: "asc" | "desc") =>
      build({ sort: { columnId: areaId, direction } }).lines.flatMap((line) =>
        line.kind === "row" ? [line.row.values[2]] : [],
      );
    expect(areas("asc")).toEqual([10, 12, 17.5, 28, null]);
    expect(areas("desc")).toEqual([28, 17.5, 12, 10, null]);
  });

  it("filters numbers, text and missing values", () => {
    expect(matching({ operator: "greaterThan", value: "17,4" })).toBe(2);
    expect(matching({ operator: "lessThan", value: "12" })).toBe(1);
    expect(matching({ operator: "equals", value: "17,5" })).toBe(1);
    expect(matching({ operator: "empty", value: "" })).toBe(1);
    expect(matching({ operator: "notEmpty", value: "" })).toBe(4);
    expect(matching({ operator: "equals", value: "r+1" }, storey)).toBe(2);
    expect(matching({ operator: "notEquals", value: "R+1" }, storey)).toBe(3);
    expect(matching({ operator: "contains", value: "comm" }, service)).toBe(2);
  });

  it("filters on a field that is not a column", () => {
    const withoutService = definition({
      columns: [
        { id: storeyId, field: storey, label: "Niveau" },
        { id: areaId, field: area, label: "Surface" },
      ],
      filters: [
        { id: filterId, field: service, operator: "equals", value: "R&D" },
      ],
    });
    expect(dataTableFields(withoutService)).toEqual([storey, area, service]);
    const table = buildDataTable({
      title: "Pièces",
      definition: withoutService,
      elements: {
        columns: [
          { numeric: false, unit: null },
          { numeric: true, unit: "m²" },
          { numeric: false, unit: null },
        ],
        rows: [
          { assetId: "a", expressId: 1, values: ["RDC", 12, "R&D"] },
          { assetId: "a", expressId: 2, values: ["RDC", 8, "Communs"] },
        ],
      },
      storeys: [],
    });
    expect(table.totals).toEqual({
      count: 1,
      sums: [null, { value: 12, filled: 1 }],
    });
  });
});
