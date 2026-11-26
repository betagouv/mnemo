import type {
  DataTableColumn,
  DataTableDefinition,
} from "@mnemo/contracts/data-tables";

type Changes = Partial<DataTableDefinition>;

export const maxGroups = 3;

/** New columns, without the groups, sort and totals of the removed ones. */
export function withColumns(
  definition: DataTableDefinition,
  columns: DataTableColumn[],
): Changes {
  const ids = new Set(columns.map(({ id }) => id));
  const groupBy = definition.groupBy.filter((id) => ids.has(id));
  const { sort } = definition;
  return {
    columns,
    groupBy,
    showElements: definition.showElements || !groupBy.length,
    sort: sort && ids.has(sort.columnId) ? sort : null,
    totals: definition.totals.filter((id) => ids.has(id)),
  };
}

export function moveColumn(
  { columns }: DataTableDefinition,
  id: string,
  offset: -1 | 1,
): Changes {
  const index = columns.findIndex((column) => column.id === id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= columns.length) return {};
  const next = [...columns];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return { columns: next };
}

/** Groups keep the order in which they were chosen, outermost first. */
export function withGroups(
  { groupBy, showElements }: DataTableDefinition,
  ids: readonly string[],
): Changes {
  const kept = groupBy.filter((id) => ids.includes(id));
  const added = ids.filter((id) => !groupBy.includes(id));
  const next = [...kept, ...added].slice(0, maxGroups);
  // Without groups, hiding the elements would leave an empty table.
  return { groupBy: next, showElements: showElements || !next.length };
}

export function toggleGroup(definition: DataTableDefinition, id: string) {
  const { groupBy } = definition;
  return withGroups(
    definition,
    groupBy.includes(id)
      ? groupBy.filter((item) => item !== id)
      : [...groupBy, id],
  );
}

export function toggleTotal({ totals }: DataTableDefinition, id: string) {
  return {
    totals: totals.includes(id)
      ? totals.filter((item) => item !== id)
      : [...totals, id],
  };
}

/** A click on a column header sorts it up, then down, then not at all. */
export function nextSort({ sort }: DataTableDefinition, id: string): Changes {
  if (sort?.columnId !== id)
    return { sort: { columnId: id, direction: "asc" } };
  return {
    sort: sort.direction === "asc" ? { columnId: id, direction: "desc" } : null,
  };
}
