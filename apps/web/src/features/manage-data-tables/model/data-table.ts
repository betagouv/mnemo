import type {
  DataTableColumn,
  DataTableDefinition,
  DataTableField,
  DataTableFilter,
} from "@mnemo/contracts/data-tables";
import { dataTableFieldKey } from "@mnemo/contracts/data-tables";
import type {
  ElementRow,
  ElementTable,
  ElementValue,
} from "@mnemo/ifc-viewer-adapter";

import { formatValue } from "./format-value";

export type DataTableViewColumn = {
  id: string;
  label: string;
  unit: string | null;
  numeric: boolean;
};

/** `filled` tells how many elements the sum covers, which may be fewer than the rows. */
export type DataTableSum = { value: number; filled: number };

export type DataTableTotals = {
  count: number;
  /** One entry per column, null when the column is not totalled. */
  sums: (DataTableSum | null)[];
};

export type DataTableLine =
  | { kind: "row"; row: ElementRow }
  | {
      kind: "group";
      /** 0 for the outermost group. */
      level: number;
      columnLabel: string;
      label: string;
      totals: DataTableTotals;
      /** No line of the group follows: its sums are shown here. */
      closed: boolean;
    }
  | { kind: "subtotal"; level: number; label: string; totals: DataTableTotals }
  | { kind: "total"; totals: DataTableTotals };

export type DataTableSummaryLine = Exclude<DataTableLine, { kind: "row" }>;

/** A computed table. The preview and every export processor read this structure. */
export type DataTable = {
  title: string;
  columns: DataTableViewColumn[];
  lines: DataTableLine[];
  totals: DataTableTotals;
};

export const emptyGroupLabel = "Non renseigné";

/** The fields to read for a definition, without duplicates. */
export function dataTableFields({
  columns,
  filters,
}: Pick<DataTableDefinition, "columns" | "filters">): DataTableField[] {
  const fields = [...columns, ...filters].map(({ field }) => field);
  return [
    ...new Map(
      fields.map((field) => [dataTableFieldKey(field), field]),
    ).values(),
  ];
}

/** The part of a definition that these fields can show, until the others are read. */
export function readableDefinition(
  definition: DataTableDefinition,
  fields: readonly DataTableField[],
): DataTableDefinition {
  const known = new Set(fields.map(dataTableFieldKey));
  const isKnown = ({ field }: { field: DataTableField }) =>
    known.has(dataTableFieldKey(field));
  const columns = definition.columns.filter(isKnown);
  const ids = new Set(columns.map(({ id }) => id));
  const { sort } = definition;
  return {
    ...definition,
    columns,
    filters: definition.filters.filter(isKnown),
    groupBy: definition.groupBy.filter((id) => ids.has(id)),
    sort: sort && ids.has(sort.columnId) ? sort : null,
    totals: definition.totals.filter((id) => ids.has(id)),
  };
}

export function buildDataTable({
  title,
  definition,
  fields,
  elements,
  storeys,
}: {
  title: string;
  definition: DataTableDefinition;
  /** The fields read in `elements`, including every field of the definition. */
  fields: readonly DataTableField[];
  elements: ElementTable;
  /** Storey names from bottom to top. */
  storeys: readonly string[];
}): DataTable {
  const indexes = new Map(
    fields.map((field, index) => [dataTableFieldKey(field), index]),
  );
  const indexOf = (field: DataTableField) =>
    indexes.get(dataTableFieldKey(field))!;
  const matching = elements.rows.filter((row) =>
    definition.filters.every((filter) =>
      matchesFilter(row.values[indexOf(filter.field)]!, filter),
    ),
  );
  const rows = matching.map((row) => ({
    ...row,
    values: definition.columns.map(
      (column) => row.values[indexOf(column.field)]!,
    ),
  }));
  const columns = definition.columns.map(({ id, label, field }) => ({
    id,
    label,
    ...elements.columns[indexOf(field)]!,
  }));
  const totalled = columns.map(
    (column) => column.numeric && definition.totals.includes(column.id),
  );
  const sorted = sortRows(rows, definition, storeys);
  const totals = sumRows(sorted, totalled);
  const groups = definition.groupBy.map((id) => {
    const index = definition.columns.findIndex((column) => column.id === id);
    return { index, label: definition.columns[index]!.label };
  });
  const { showElements } = definition;
  return {
    title,
    columns,
    lines: [
      ...(groups.length || showElements
        ? groupLines(sorted, groups, { totalled, showElements })
        : []),
      { kind: "total", totals },
    ],
    totals,
  };
}

function groupLines(
  rows: ElementRow[],
  [group, ...innerGroups]: { index: number; label: string }[],
  options: { totalled: boolean[]; showElements: boolean },
  level = 0,
): DataTableLine[] {
  if (!group)
    return options.showElements
      ? rows.map((row) => ({ kind: "row", row }))
      : [];
  return [...groupRows(rows, group.index)].flatMap(([label, members]) => {
    const totals = sumRows(members, options.totalled);
    const lines = groupLines(members, innerGroups, options, level + 1);
    const closed = !lines.length;
    const hasSums = totals.sums.some((sum) => sum !== null);
    return [
      {
        kind: "group" as const,
        level,
        columnLabel: group.label,
        label,
        totals,
        closed,
      },
      ...lines,
      ...(hasSums && !closed
        ? [{ kind: "subtotal" as const, level, label, totals }]
        : []),
    ];
  });
}

function groupRows(rows: readonly ElementRow[], index: number) {
  const groups = new Map<string, ElementRow[]>();
  for (const row of rows) {
    const label = formatValue(row.values[index]!) || emptyGroupLabel;
    const group = groups.get(label);
    if (group) group.push(row);
    else groups.set(label, [row]);
  }
  return groups;
}

export function summaryTitle(line: DataTableSummaryLine) {
  const count = line.totals.count.toLocaleString("fr-FR");
  switch (line.kind) {
    case "group":
      return `${line.columnLabel} : ${line.label} (${count})`;
    case "subtotal":
      return `Sous-total ${line.label} (${count})`;
    case "total":
      return `Total (${count})`;
  }
}

/** The sums to show on a line: an open group leaves them to its subtotal. */
export function summarySums(line: DataTableSummaryLine) {
  return line.kind === "group" && !line.closed
    ? line.totals.sums.map(() => null)
    : line.totals.sums;
}

function sumRows(
  rows: readonly ElementRow[],
  totalled: readonly boolean[],
): DataTableTotals {
  return {
    count: rows.length,
    sums: totalled.map((isTotalled, index) => {
      if (!isTotalled) return null;
      const sum = { value: 0, filled: 0 };
      for (const { values } of rows) {
        const value = values[index];
        if (typeof value !== "number") continue;
        sum.value += value;
        sum.filled += 1;
      }
      return sum;
    }),
  };
}

const collator = new Intl.Collator("fr", {
  numeric: true,
  sensitivity: "base",
});

function compareValues(left: ElementValue, right: ElementValue) {
  if (typeof left === "number" && typeof right === "number")
    return left - right;
  return collator.compare(formatValue(left), formatValue(right));
}

/** Groups first, outermost to innermost, then the chosen column. Empty values stay last. */
function sortRows(
  rows: ElementRow[],
  { columns, groupBy, sort }: DataTableDefinition,
  storeys: readonly string[],
) {
  const criteria = [
    ...groupBy.map((columnId) => ({ columnId, direction: "asc" as const })),
    ...(sort ? [sort] : []),
  ].map(({ columnId, direction }) => {
    const index = columns.findIndex((column) => column.id === columnId);
    return {
      index,
      sign: direction === "asc" ? 1 : -1,
      compare: columnComparator(columns[index]!, storeys),
    };
  });
  return rows.toSorted((left, right) => {
    for (const { index, sign, compare } of criteria) {
      const a = left.values[index]!;
      const b = right.values[index]!;
      if (a === null && b === null) continue;
      if (a === null) return 1;
      if (b === null) return -1;
      const order = compare(a, b) * sign;
      if (order) return order;
    }
    return 0;
  });
}

function columnComparator(
  { field }: DataTableColumn,
  storeys: readonly string[],
) {
  if (field.source !== "location" || field.name !== "Storey")
    return compareValues;
  const ranks = new Map(storeys.map((name, rank) => [name, rank]));
  const rankOf = (value: ElementValue) =>
    ranks.get(String(value)) ?? storeys.length;
  return (left: ElementValue, right: ElementValue) =>
    rankOf(left) - rankOf(right) || compareValues(left, right);
}

function matchesFilter(
  value: ElementValue,
  { operator, value: expected }: DataTableFilter,
) {
  switch (operator) {
    case "empty":
      return value === null;
    case "notEmpty":
      return value !== null;
    case "equals":
      return equalsText(value, expected);
    case "notEquals":
      return !equalsText(value, expected);
    case "contains":
      return formatValue(value)
        .toLocaleLowerCase("fr")
        .includes(expected.trim().toLocaleLowerCase("fr"));
    case "greaterThan":
      return typeof value === "number" && value > parseNumber(expected);
    case "lessThan":
      return typeof value === "number" && value < parseNumber(expected);
  }
}

function equalsText(value: ElementValue, expected: string) {
  if (typeof value === "number")
    return equalsNumber(value, parseNumber(expected));
  return collator.compare(formatValue(value), expected.trim()) === 0;
}

/** A number may be given as it is displayed, or more precisely. */
function equalsNumber(value: number, expected: number) {
  const tolerance = 1e-9 * Math.max(1, Math.abs(expected));
  if (Math.abs(value - expected) <= tolerance) return true;
  const displayed = formatValue(expected);
  return (
    parseNumber(displayed) === expected && formatValue(value) === displayed
  );
}

function parseNumber(text: string) {
  const normalized = text.replace(/\s/g, "").replace(",", ".");
  return normalized ? Number(normalized) : Number.NaN;
}
