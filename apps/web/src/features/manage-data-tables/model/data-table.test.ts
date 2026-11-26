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
  distinctLabels,
  readableDefinition,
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
    fields: [storey, service, area],
    elements: rooms,
    storeys: ["RDC", "R+1", "R+10"],
  });
}

function summary({ lines }: DataTable) {
  return lines.map((line) => {
    if (line.kind === "row") return line.row.values.join(" ");
    const sum = line.totals.sums[2];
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
  it("groups by storey from bottom to top, each group carrying its sums", () => {
    expect(summary(build({ groupBy: [storeyId] }))).toEqual([
      "Niveau : RDC (2) = 29.5",
      "RDC Communs 17.5",
      "RDC R&D 12",
      "Niveau : R+1 (2) = 38",
      "R+1 R&D 28",
      "R+1 Communs 10",
      "Niveau : R+10 (1) = 0",
      "R+10  ",
      "Total (5) = 67.5",
    ]);
  });

  it("identifies each group by its path, to fold it", () => {
    const groups = build({ groupBy: [serviceId, storeyId] }).lines.flatMap(
      (line) => (line.kind === "group" ? [[line.level, line.key]] : []),
    );
    expect(groups.slice(0, 3)).toEqual([
      [0, '["Communs"]'],
      [1, '["Communs","RDC"]'],
      [1, '["Communs","R+1"]'],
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

  it("finds a number as it is displayed or as the file computes it", () => {
    const count = (
      values: number[],
      operator: "equals" | "notEquals",
      value: string,
    ) =>
      buildDataTable({
        title: "Pièces",
        definition: definition({
          columns: [{ id: areaId, field: area, label: "Surface" }],
          filters: [{ id: filterId, field: area, operator, value }],
        }),
        fields: [area],
        elements: {
          columns: [{ numeric: true, unit: "m²" }],
          rows: values.map((number, index) => ({
            assetId: "a",
            expressId: index,
            values: [number],
          })),
        },
        storeys: [],
      }).totals.count;
    expect(count([51.994825, 52.1], "equals", "51,99")).toBe(1);
    expect(count([51.994825, 52.1], "notEquals", "51,99")).toBe(1);
    expect(count([0.1 + 0.2], "equals", "0,3")).toBe(1);
    expect(count([51.994825, 51.991], "equals", "51,994825")).toBe(1);
    expect(count([0.0015, 0.002], "equals", "0,0015")).toBe(1);
    expect(count([12], "equals", "")).toBe(0);
  });

  it("shows the fields already read, in any order, until the others are", () => {
    const complete = definition({
      groupBy: [storeyId, serviceId],
      sort: { columnId: serviceId, direction: "asc" },
      filters: [
        { id: filterId, field: service, operator: "notEmpty", value: "" },
      ],
    });
    expect(readableDefinition(complete, [area, service, storey])).toEqual(
      complete,
    );
    const partial = readableDefinition(complete, [area, storey]);
    expect(partial.columns.map(({ id }) => id)).toEqual([storeyId, areaId]);
    expect(partial).toMatchObject({
      filters: [],
      groupBy: [storeyId],
      sort: null,
      totals: [areaId],
    });
    const table = buildDataTable({
      title: "Pièces",
      definition: partial,
      fields: [area, storey],
      elements: {
        columns: [
          { numeric: true, unit: "m²" },
          { numeric: false, unit: null },
        ],
        rows: [{ assetId: "a", expressId: 1, values: [12, "RDC"] }],
      },
      storeys: [],
    });
    expect(table.columns.map(({ unit }) => unit)).toEqual([null, "m²"]);
    expect(table.totals.sums).toEqual([null, { value: 12, filled: 1 }]);
  });

  it("names the Pset of columns that share a name, and only those", () => {
    const height = (set: string) => ({
      source: "property" as const,
      set,
      name: "Hauteur",
    });
    expect(
      distinctLabels([
        { label: "Hauteur", field: height("Cotes") },
        { label: "Hauteur", field: height("Cotes(Type)") },
        { label: "Niveau", field: storey },
      ]),
    ).toEqual(["Hauteur · Cotes", "Hauteur · Cotes(Type)", "Niveau"]);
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
      fields: [storey, area, service],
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
