import type { ElementValue } from "@mnemo/ifc-viewer-adapter";
import { ifcClassLabel } from "@/entities/ifc-element";

import type { DataTableViewColumn } from "./data-table";
import { formatValue } from "./format-value";

/** The text of a cell on screen: IFC classes read as categories. */
export function displayValue(
  { field }: Pick<DataTableViewColumn, "field">,
  value: ElementValue,
) {
  return field.source === "attribute" &&
    field.name === "Class" &&
    typeof value === "string"
    ? ifcClassLabel(value)
    : formatValue(value);
}
