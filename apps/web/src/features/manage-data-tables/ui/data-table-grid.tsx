"use client";

import MuiDsfrThemeProvider from "@codegouvfr/react-dsfr/mui";
import { DataGrid, type GridColDef } from "@mui/x-data-grid";
import { frFR } from "@mui/x-data-grid/locales";
import { useMemo } from "react";
import type { ElementReference } from "@mnemo/ifc-viewer-adapter";

import {
  summarySums,
  summaryTitle,
  type DataTable,
  type DataTableLine,
  type DataTableViewColumn,
} from "../model/data-table";
import { formatValue } from "../model/format-value";
import styles from "./data-table.module.css";

type LineRow = { id: number; line: DataTableLine };

const pageSize = 100;

export function DataTableGrid({
  table,
  selectedElements,
  onSelect,
}: {
  table: DataTable;
  selectedElements: readonly ElementReference[];
  onSelect: (element: ElementReference) => void;
}) {
  const rows = useMemo<LineRow[]>(
    () => table.lines.map((line, id) => ({ id, line })),
    [table.lines],
  );
  const columns = useMemo(
    () =>
      table.columns.map((column, index) => gridColumn(column, index, table)),
    [table],
  );
  const selectedKeys = new Set(selectedElements.map(elementKey));
  return (
    <div className="min-h-0 flex-1">
      <MuiDsfrThemeProvider>
        <DataGrid
          aria-label={table.title}
          className={styles.grid}
          columns={columns}
          density="compact"
          disableColumnFilter
          disableColumnMenu
          disableColumnSorting
          disableRowSelectionOnClick
          getRowClassName={({ row }) => rowClassName(row.line, selectedKeys)}
          initialState={{ pagination: { paginationModel: { pageSize } } }}
          localeText={frFR.components.MuiDataGrid.defaultProps.localeText}
          onRowClick={({ row }) => {
            if (row.line.kind === "row") onSelect(row.line.row);
          }}
          pageSizeOptions={[pageSize]}
          rows={rows}
        />
      </MuiDsfrThemeProvider>
    </div>
  );
}

function elementKey({ assetId, expressId }: ElementReference) {
  return `${assetId}:${expressId}`;
}

function rowClassName(line: DataTableLine, selectedKeys: ReadonlySet<string>) {
  if (line.kind !== "row") return styles[line.kind]!;
  return selectedKeys.has(elementKey(line.row)) ? styles.selected! : "";
}

function gridColumn(
  { id, label, unit, numeric }: DataTableViewColumn,
  index: number,
  { columns, totals }: DataTable,
): GridColDef<LineRow> {
  const firstSum = totals.sums.findIndex((sum) => sum !== null);
  return {
    field: id,
    headerName: unit ? `${label} (${unit})` : label,
    align: numeric ? "right" : "left",
    headerAlign: numeric ? "right" : "left",
    flex: 1,
    minWidth: 120,
    // The label of a subtotal spreads up to the first sum.
    colSpan: (_value, { line }) =>
      line.kind === "row" || index > 0
        ? 1
        : Math.max(firstSum < 0 ? columns.length : firstSum, 1),
    valueGetter: (_value, { line }) => cellText(line, index),
    renderCell: ({ row: { line } }) => <Cell index={index} line={line} />,
  };
}

function Cell({ line, index }: { line: DataTableLine; index: number }) {
  if (line.kind === "row")
    return line.row.values[index] === null ? (
      <span className={styles.empty}>
        <span aria-hidden="true">—</span>
        <span className="fr-sr-only">Non renseigné</span>
      </span>
    ) : (
      cellText(line, index)
    );
  const sum = summarySums(line)[index];
  const isPartial = sum && sum.filled < line.totals.count;
  return (
    <span
      className={styles.sum}
      style={index === 0 ? { paddingInlineStart: indent(line) } : undefined}
    >
      {cellText(line, index)}
      {isPartial ? (
        <small>
          {sum.filled.toLocaleString("fr-FR")} valeurs sur{" "}
          {line.totals.count.toLocaleString("fr-FR")}
        </small>
      ) : null}
    </span>
  );
}

function indent(line: DataTableLine) {
  return "level" in line ? `${line.level * 1.5}rem` : 0;
}

function cellText(line: DataTableLine, index: number) {
  if (line.kind === "row") return formatValue(line.row.values[index]!);
  const sum = summarySums(line)[index];
  const sumText = sum ? formatValue(sum.value) : "";
  if (index > 0) return sumText;
  const title = summaryTitle(line);
  return sumText ? `${title} = ${sumText}` : title;
}
