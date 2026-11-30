import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import type { DataTable } from "../../model/data-table";
import { sheetName, xlsxProcessor } from "./xlsx-processor";

const field = (name: string) => ({
  source: "property" as const,
  set: "Pset",
  name,
});
const sums = (value: number) => ({
  count: 2,
  sums: [null, { value, filled: 2 }, null],
});

const table: DataTable = {
  title: "Pièces: RDC/R+1",
  columns: [
    { id: "1", field: field("Nom"), label: "Nom", unit: null, numeric: false },
    {
      id: "2",
      field: field("Surface"),
      label: "Surface",
      unit: "m²",
      numeric: true,
    },
    {
      id: "3",
      field: { source: "attribute", set: "", name: "Class" },
      label: "Catégorie",
      unit: null,
      numeric: false,
    },
  ],
  lines: [
    {
      kind: "group",
      key: '["RDC"]',
      level: 0,
      columnId: "4",
      columnLabel: "Niveau",
      label: "RDC",
      totals: sums(14.25),
    },
    {
      kind: "row",
      row: { assetId: "a", expressId: 1, values: ["Accueil", 12, "IfcSpace"] },
    },
    {
      kind: "row",
      row: { assetId: "a", expressId: 2, values: ["Local", 2.25, null] },
    },
    { kind: "total", totals: sums(14.25) },
  ],
  totals: sums(14.25),
};

async function read(includeTotals: boolean) {
  const blob = await xlsxProcessor.convert(table, { includeTotals });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  return workbook.worksheets[0]!;
}

describe("Excel export", () => {
  it("writes numbers as numbers, under a frozen header with units", async () => {
    const sheet = await read(true);
    expect(sheet.name).toBe("Pièces RDC R+1");
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      "Nom",
      "Surface (m²)",
      "Catégorie",
    ]);
    const accueil = sheet.getRow(3);
    expect(accueil.getCell(2).value).toBe(12);
    expect(accueil.getCell(2).numFmt).toBe("#,##0.00");
    expect(accueil.getCell(3).value).toBe("Pièces");
    expect(sheet.getRow(4).getCell(3).value).toBeNull();
  });

  it("folds elements under their group, which carries its sums", async () => {
    const sheet = await read(true);
    const group = sheet.getRow(2);
    expect(group.getCell(1).value).toBe("Niveau : RDC (2)");
    expect(group.getCell(2).value).toBe(14.25);
    expect(group.font.bold).toBe(true);
    expect([2, 3, 4, 5].map((row) => sheet.getRow(row).outlineLevel)).toEqual([
      0, 1, 1, 0,
    ]);
    expect(sheet.getRow(5).getCell(1).value).toBe("Total (2)");
    expect(sheet.autoFilter).toBeUndefined();
  });

  it("leaves groups and total out on request, and filters the header", async () => {
    const sheet = await read(false);
    expect(sheet.rowCount).toBe(3);
    expect(sheet.getRow(2).getCell(1).value).toBe("Accueil");
    expect(sheet.autoFilter).toBeDefined();
  });

  it("names a sheet within Excel's limits", () => {
    expect(sheetName("a".repeat(40))).toHaveLength(31);
    expect(sheetName("  ")).toBe("Tableau");
  });
});
