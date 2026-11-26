import { describe, expect, it } from "vitest";

import type { DataTable } from "../../model/data-table";
import { csvProcessor, toCsv } from "./csv-processor";

const field = (name: string) => ({
  source: "property" as const,
  set: "Pset",
  name,
});

const table: DataTable = {
  title: "Pièces",
  columns: [
    { id: "1", field: field("Nom"), label: "Nom", unit: null, numeric: false },
    {
      id: "2",
      field: field("Classée"),
      label: "Classée",
      unit: null,
      numeric: false,
    },
    {
      id: "3",
      field: field("Surface"),
      label: "Surface",
      unit: "m²",
      numeric: true,
    },
  ],
  lines: [
    {
      kind: "row",
      row: { assetId: "a", expressId: 1, values: ["Accueil", true, 1234.5] },
    },
    {
      kind: "row",
      row: {
        assetId: "a",
        expressId: 2,
        values: ['Salle "A"; nord', null, 2.1000000000000001],
      },
    },
    {
      kind: "total",
      totals: { count: 2, sums: [null, null, { value: 1236.6, filled: 2 }] },
    },
  ],
  totals: { count: 2, sums: [null, null, { value: 1236.6, filled: 2 }] },
};

function singleCell(value: string | number) {
  const csv = toCsv(
    {
      ...table,
      columns: [table.columns[0]!],
      lines: [
        { kind: "row", row: { assetId: "a", expressId: 1, values: [value] } },
      ],
    },
    { includeTotals: false },
  );
  return csv.split("\r\n")[1];
}

describe("CSV export", () => {
  it("writes what French Excel reads: semicolons, decimal commas and units", () => {
    expect(toCsv(table, { includeTotals: true }).split("\r\n")).toEqual([
      "Nom;Classée;Surface (m²)",
      "Accueil;Oui;1234,5",
      '"Salle ""A""; nord";;2,1',
      "Total (2);;1236,6",
    ]);
  });

  it("leaves totals out on request", () => {
    expect(toCsv(table, { includeTotals: false }).split("\r\n")).toHaveLength(
      3,
    );
  });

  it("keeps the groups of a summary without the totals", () => {
    const totals = {
      count: 2,
      sums: [null, null, { value: 1236.6, filled: 2 }],
    };
    const summary: DataTable = {
      ...table,
      lines: [
        {
          kind: "group",
          key: '["RDC"]',
          level: 0,
          columnId: "1",
          columnLabel: "Niveau",
          label: "RDC",
          totals,
        },
        { kind: "total", totals },
      ],
    };
    expect(toCsv(summary, { includeTotals: false }).split("\r\n")).toEqual([
      "Nom;Classée;Surface (m²)",
      "Niveau : RDC (2);;1236,6",
    ]);
  });

  it("never lets a property value run as a formula", () => {
    expect(singleCell('=HYPERLINK("http://a")')).toBe(
      '"\'=HYPERLINK(""http://a"")"',
    );
    expect(singleCell("​@cmd")).toBe("'​@cmd");
    expect(singleCell("-0.35")).toBe("'-0.35");
    expect(singleCell(-0.35)).toBe("-0,35");
  });

  it("starts with a byte order mark so that accents survive", async () => {
    const blob = await csvProcessor.convert(table, { includeTotals: true });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
