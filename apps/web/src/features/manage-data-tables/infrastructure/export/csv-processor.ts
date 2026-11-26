import type { ElementValue } from "@mnemo/ifc-viewer-adapter";

import {
  summarySums,
  summaryTitle,
  type DataTable,
  type DataTableLine,
} from "../../model/data-table";
import { formatValue } from "../../model/format-value";
import type {
  DataTableExportOptions,
  DataTableProcessor,
} from "./data-table-processor";

// French Excel expects a semicolon, a decimal comma and a byte order mark.
const delimiter = ";";
const lineBreak = "\r\n";
const byteOrderMark = "﻿";
const maxDecimals = 6;

/** A cell that a spreadsheet would run as a formula, past any invisible character. */
const formulaStart = /^[\p{Cf}\p{Z}]*[=+\-@\t\r]/u;

/** Property values come from the IFC file: neutralise formulas (CWE-1236). */
function textCell(text: string) {
  const safe = formulaStart.test(text) ? `'${text}` : text;
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function numberCell(value: number) {
  return String(Number(value.toFixed(maxDecimals))).replace(".", ",");
}

function cell(value: ElementValue) {
  return typeof value === "number"
    ? numberCell(value)
    : textCell(formatValue(value));
}

function header({ columns }: DataTable) {
  return columns.map(({ label, unit }) =>
    textCell(unit ? `${label} (${unit})` : label),
  );
}

function lineCells(line: DataTableLine) {
  if (line.kind === "row") return line.row.values.map(cell);
  const [firstSum, ...otherSums] = summarySums(line).map((sum) =>
    sum ? numberCell(sum.value) : "",
  );
  const title = summaryTitle(line);
  return [textCell(firstSum ? `${title} = ${firstSum}` : title), ...otherSums];
}

export function toCsv(
  table: DataTable,
  { includeTotals }: DataTableExportOptions,
) {
  // Without elements, the groups are the content of the table.
  const content = table.lines.some((line) => line.kind === "row")
    ? "row"
    : "group";
  const lines = table.lines.filter(
    (line) => includeTotals || line.kind === content,
  );
  return [header(table), ...lines.map(lineCells)]
    .map((cells) => cells.join(delimiter))
    .join(lineBreak);
}

export const csvProcessor: DataTableProcessor = {
  id: "csv",
  label: "CSV (Excel)",
  extension: "csv",
  convert: async (table, options) =>
    new Blob([byteOrderMark, toCsv(table, options)], {
      type: "text/csv;charset=utf-8",
    }),
};
