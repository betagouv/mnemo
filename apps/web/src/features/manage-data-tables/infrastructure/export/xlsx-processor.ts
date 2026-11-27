import type { Workbook, Worksheet } from "exceljs";

import {
  summaryTitle,
  type DataTable,
  type DataTableLine,
  type DataTableSummaryLine,
} from "../../model/data-table";
import { displayValue } from "../../model/display-value";
import { formatValue } from "../../model/format-value";
import type {
  DataTableExportOptions,
  DataTableProcessor,
} from "./data-table-processor";
import { exportedLines } from "./exported-lines";

const headerFill = "FFE3E3FD";
const groupFills = ["FFECECFE", "FFF6F6F6", "FFFFFFFF"];
const minWidth = 10;
const maxWidth = 60;

/** Sheet names are limited to 31 characters, without : \ / ? * [ ]. */
export function sheetName(title: string) {
  return (
    title
      .replace(/[:\\/?*[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 31) || "Tableau"
  );
}

/** Whole numbers stay whole; others show two decimals and keep their precision. */
function numberFormats({ columns, lines }: DataTable) {
  return columns.map((_, index) =>
    lines.every((line) => {
      const values =
        line.kind === "row"
          ? [line.row.values[index]]
          : [line.totals.sums[index]?.value];
      return values.every(
        (value) => typeof value !== "number" || Number.isInteger(value),
      );
    })
      ? "#,##0"
      : "#,##0.00",
  );
}

function rowValues(table: DataTable, line: DataTableLine) {
  if (line.kind === "row")
    return line.row.values.map((value, index) =>
      typeof value === "number"
        ? value
        : value === null
          ? null
          : displayValue(table.columns[index]!, value),
    );
  return summaryValues(line);
}

/** The title of a group or of the total, then its sums under their columns. */
function summaryValues(line: DataTableSummaryLine) {
  const values: (string | number | null)[] = line.totals.sums.map(
    (sum) => sum?.value ?? null,
  );
  const title = summaryTitle(line);
  // The title takes the first cell; a sum there joins it as text.
  const first = values[0];
  values[0] =
    typeof first === "number" ? `${title} = ${formatValue(first)}` : title;
  return values;
}

/**
 * Elements sit one level under their innermost group, so that Excel folds each
 * group like the preview does.
 */
function outlineLevel(line: DataTableLine, depth: number) {
  if (line.kind === "group") return line.level;
  return line.kind === "row" ? depth : 0;
}

function fill(argb: string) {
  return {
    type: "pattern" as const,
    pattern: "solid" as const,
    fgColor: { argb },
  };
}

function fitColumns(sheet: Worksheet, table: DataTable, header: string[]) {
  table.columns.forEach((_, index) => {
    const longest = Math.max(
      header[index]!.length,
      ...sheet
        .getColumn(index + 1)
        .values.slice(2)
        .map((value) => String(value ?? "").length),
    );
    sheet.getColumn(index + 1).width = Math.min(
      maxWidth,
      Math.max(minWidth, longest + 2),
    );
  });
}

export function toWorkbook(
  WorkbookClass: new () => Workbook,
  table: DataTable,
  options: DataTableExportOptions,
) {
  const workbook = new WorkbookClass();
  workbook.creator = "Mnemo";
  const sheet = workbook.addWorksheet(sheetName(table.title), {
    views: [{ state: "frozen", ySplit: 1 }],
    properties: {
      outlineProperties: { summaryBelow: false, summaryRight: false },
    },
  });
  const header = table.columns.map(({ label, unit }) =>
    unit ? `${label} (${unit})` : label,
  );
  const headerRow = sheet.addRow(header);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = fill(headerFill);
    cell.border = { bottom: { style: "thin" } };
  });

  const formats = numberFormats(table);
  const lines = exportedLines(table, options);
  const depth = lines.some((line) => line.kind === "group")
    ? Math.max(
        0,
        ...lines.map((line) => (line.kind === "group" ? line.level + 1 : 0)),
      )
    : 0;
  for (const line of lines) {
    const row = sheet.addRow(rowValues(table, line));
    row.outlineLevel = outlineLevel(line, depth);
    table.columns.forEach((_, index) => {
      const cell = row.getCell(index + 1);
      if (typeof cell.value === "number") cell.numFmt = formats[index]!;
    });
    if (line.kind === "row") continue;
    row.font = { bold: true };
    table.columns.forEach((_, index) => {
      const cell = row.getCell(index + 1);
      cell.fill = fill(
        line.kind === "group"
          ? groupFills[Math.min(line.level, groupFills.length - 1)]!
          : headerFill,
      );
      if (line.kind === "total") cell.border = { top: { style: "thin" } };
    });
  }
  // Filters would mix the groups with their elements.
  if (!depth && table.columns.length)
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: table.columns.length },
    };
  fitColumns(sheet, table, header);
  return workbook;
}

export const xlsxProcessor: DataTableProcessor = {
  id: "xlsx",
  label: "Excel (.xlsx)",
  extension: "xlsx",
  async convert(table, options) {
    // Only loaded on export: the library is large.
    const { default: ExcelJS } = await import("exceljs");
    const buffer = await toWorkbook(
      ExcelJS.Workbook,
      table,
      options,
    ).xlsx.writeBuffer();
    return new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  },
};
