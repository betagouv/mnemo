import { QuantityType } from "@ifc-lite/data";
import type { ColumnDefinition } from "@ifc-lite/lists";
import {
  extractProjectUnits,
  ProjectUnits,
  type IfcDataStore,
} from "@ifc-lite/parser";

import { getServerModel } from "../loading/server-data-store";

const quantityMeasures = new Map<number, string>([
  [QuantityType.Length, "IFCLENGTHMEASURE"],
  [QuantityType.Area, "IFCAREAMEASURE"],
  [QuantityType.Volume, "IFCVOLUMEMEASURE"],
  [QuantityType.Weight, "IFCMASSMEASURE"],
  [QuantityType.Time, "IFCTIMEMEASURE"],
]);

/** Files mix millimetres and metres: these units are always shown in metres. */
const metricSymbols = new Set(["m", "m²", "m³"]);
const defaultUnits = ProjectUnits.empty();

export type ColumnUnit = {
  symbol: string | null;
  /** Factor from the unit of the file. */
  scale: number;
};

export function projectUnits(store: IfcDataStore) {
  if (!getServerModel(store))
    return extractProjectUnits(store.source, store.entityIndex);
  // The server sends the length unit only; areas and volumes are metric in practice.
  return new ProjectUnits(
    new Map([
      ["LENGTHUNIT", { symbol: "m", siScale: store.lengthUnitScale ?? 1 }],
    ]),
    null,
  );
}

export function columnUnit(
  { quantityType, dataType }: ColumnDefinition,
  units: ProjectUnits,
): ColumnUnit {
  const measure =
    quantityType === undefined ? dataType : quantityMeasures.get(quantityType);
  const declared = measure ? units.unitForMeasure(measure) : null;
  if (!measure || !declared) return { symbol: null, scale: 1 };
  const standardSymbol = defaultUnits.unitForMeasure(measure)?.symbol;
  return standardSymbol && metricSymbols.has(standardSymbol)
    ? { symbol: standardSymbol, scale: declared.siScale }
    : { symbol: declared.symbol, scale: 1 };
}
