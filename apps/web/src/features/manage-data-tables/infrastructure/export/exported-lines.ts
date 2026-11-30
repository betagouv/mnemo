import type { DataTable } from "../../model/data-table";
import type { DataTableExportOptions } from "./data-table-processor";

/**
 * The lines every format writes. Without totals, the group lines go too, unless
 * the table shows no element: its groups are then its content.
 */
export function exportedLines(
  table: DataTable,
  { includeTotals }: DataTableExportOptions,
) {
  const content = table.lines.some((line) => line.kind === "row")
    ? "row"
    : "group";
  return table.lines.filter((line) => includeTotals || line.kind === content);
}
