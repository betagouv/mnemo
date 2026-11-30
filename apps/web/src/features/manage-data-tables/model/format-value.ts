import type { ElementValue } from "@mnemo/ifc-viewer-adapter";

const numberFormat = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 2,
});

/** Display a value in French. An absent value is empty. */
export function formatValue(value: ElementValue) {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  return typeof value === "number" ? numberFormat.format(value) : value;
}
