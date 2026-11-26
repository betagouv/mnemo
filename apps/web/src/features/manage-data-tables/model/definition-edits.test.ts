import type { DataTableDefinition } from "@mnemo/contracts/data-tables";
import { describe, expect, it } from "vitest";

import {
  moveColumn,
  nextSort,
  toggleGroup,
  withColumns,
  withGroups,
} from "./definition-edits";

const [a, b, c, d] = ["a", "b", "c", "d"].map((letter) =>
  `00000000-0000-4000-8000-00000000000${letter}`.slice(-36),
) as [string, string, string, string];
const column = (id: string) => ({
  id,
  label: id,
  field: { source: "attribute" as const, set: "", name: id },
});

const definition: DataTableDefinition = {
  ifcClasses: ["IfcSpace"],
  assetIds: null,
  columns: [column(a), column(b), column(c)],
  filters: [],
  groupBy: [a],
  showElements: false,
  sort: { columnId: a, direction: "asc" },
  totals: [c],
};

describe("data table edits", () => {
  it("drops the groups, sort and totals of a removed column", () => {
    expect(withColumns(definition, [column(b), column(c)])).toEqual({
      columns: [column(b), column(c)],
      groupBy: [],
      showElements: true,
      sort: null,
      totals: [c],
    });
  });

  it("moves a column within bounds only", () => {
    expect(moveColumn(definition, b, -1).columns?.map(({ id }) => id)).toEqual([
      b,
      a,
      c,
    ]);
    expect(moveColumn(definition, c, 1)).toEqual({});
  });

  it("keeps groups in their order and at most three", () => {
    expect(withGroups(definition, [d, c, b, a]).groupBy).toEqual([a, d, c]);
    expect(toggleGroup(definition, a)).toEqual({
      groupBy: [],
      showElements: true,
    });
  });

  it("sorts up, then down, then not at all", () => {
    expect(nextSort(definition, a).sort).toEqual({
      columnId: a,
      direction: "desc",
    });
    expect(
      nextSort({ ...definition, sort: { columnId: a, direction: "desc" } }, a)
        .sort,
    ).toBeNull();
    expect(nextSort(definition, b).sort).toEqual({
      columnId: b,
      direction: "asc",
    });
  });
});
