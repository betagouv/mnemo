import { QuantityType } from "@ifc-lite/data";
import type { ColumnDefinition } from "@ifc-lite/lists";
import { extractProjectUnits, ProjectUnits } from "@ifc-lite/parser";
import {
  dataTableFieldKey,
  type DataTableField,
} from "@mnemo/contracts/data-tables";

import {
  createElementListProvider,
  ifcAttributeSet,
  type ElementListProvider,
} from "./element-list-provider";
import type { LoadedIfcModel } from "./ifc-model-loader";
import { getServerModel } from "./server-data-store";

export type ElementValue = string | number | boolean | null;

export type ElementReference = { assetId: string; expressId: number };

export type ElementQuery = {
  ifcClasses: readonly string[];
  /** Null reads every loaded model. */
  assetIds: readonly string[] | null;
  /** Restrict the rows to these elements, such as the scene selection. */
  elements?: readonly ElementReference[];
};

export type ElementClass = { ifcClass: string; count: number };

/** A value that the queried elements can display. */
export type ElementField = {
  field: DataTableField;
  /** Number of elements that have a value. */
  filled: number;
};

export type ElementRow = ElementReference & { values: ElementValue[] };

export type ElementTable = {
  /** In the order of the requested fields. */
  columns: { numeric: boolean; unit: string | null }[];
  rows: ElementRow[];
};

type ElementModel = Pick<LoadedIfcModel, "assetId" | "store" | "bimIndex">;

type ElementTableHost = {
  models: () => Iterable<ElementModel>;
  modelName: (assetId: string) => string;
};

type IndexedModel = {
  assetId: string;
  provider: ElementListProvider;
  units: ProjectUnits;
  idsByClass: Map<string, number[]>;
};

const builtInAttributes: {
  name: string;
  read: (provider: ElementListProvider, id: number) => string;
}[] = [
  { name: "Name", read: (provider, id) => provider.getEntityName(id) },
  { name: "LongName", read: (provider, id) => provider.getEntityLongName(id) },
  {
    name: "ObjectType",
    read: (provider, id) => provider.getEntityObjectType(id),
  },
  { name: "Tag", read: (provider, id) => provider.getEntityTag(id) },
  {
    name: "Description",
    read: (provider, id) => provider.getEntityDescription(id),
  },
  {
    name: "PredefinedType",
    read: (provider, id) => provider.getEntityPredefinedType(id),
  },
  { name: "GlobalId", read: (provider, id) => provider.getEntityGlobalId(id) },
  { name: "Class", read: (provider, id) => provider.getEntityTypeName(id) },
];
const builtInAttributeNames = new Set(
  builtInAttributes.map((attribute) => attribute.name),
);

/** Spatial structure is a column of the elements, never a row. Spaces are elements. */
const structuralClasses = new Set([
  "IfcProject",
  "IfcSite",
  "IfcBuilding",
  "IfcBuildingStorey",
]);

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

/**
 * Reads the elements of the loaded models as a table: which classes and fields exist,
 * then the value of each field. Values come from IFC-Lite lists.
 */
export class ElementTables {
  private readonly indexes = new WeakMap<ElementModel, IndexedModel>();

  constructor(private readonly host: ElementTableHost) {}

  classes(assetIds: ElementQuery["assetIds"]): ElementClass[] {
    const counts = new Map<string, number>();
    for (const { idsByClass } of this.queriedModels(assetIds))
      for (const [ifcClass, ids] of idsByClass)
        counts.set(ifcClass, (counts.get(ifcClass) ?? 0) + ids.length);
    return [...counts].map(([ifcClass, count]) => ({ ifcClass, count }));
  }

  /**
   * Every element is read on purpose. IFC-Lite's `discoverColumns` stops at the first
   * 50 elements of a class and misses sparse properties, such as a heritage status
   * that only a few hundred columns carry. A full scan takes tens of milliseconds.
   */
  fields(query: ElementQuery): ElementField[] {
    const fields = new Map<string, ElementField>();
    const count = (field: DataTableField) => {
      const key = dataTableFieldKey(field);
      const known = fields.get(key);
      if (known) known.filled += 1;
      else fields.set(key, { field, filled: 1 });
    };
    for (const model of this.queriedModels(query.assetIds))
      for (const id of queriedIds(model, query))
        for (const field of elementFields(model.provider, id)) count(field);
    return [...fields.values()];
  }

  async read(
    query: ElementQuery,
    fields: readonly DataTableField[],
  ): Promise<ElementTable> {
    const { executeList } = await import("@ifc-lite/lists");
    const columns = fields.map(listColumn);
    const units = fields.map(() => new Set<string | null>());
    const rows = this.queriedModels(query.assetIds).flatMap((model) => {
      const result = executeList(
        {
          id: "",
          name: "",
          createdAt: 0,
          updatedAt: 0,
          entityTypes: [],
          groups: [],
          columns,
          expressIdsByModel: { [model.assetId]: queriedIds(model, query) },
        },
        model.provider,
        model.assetId,
      );
      const conversions = result.columns.map((column) =>
        columnUnit(column, model.units),
      );
      if (result.rows.length)
        conversions.forEach(({ symbol }, index) => units[index]!.add(symbol));
      return result.rows.map(({ entityId, values }) => ({
        assetId: model.assetId,
        expressId: entityId,
        values: values.map((value, index) =>
          tableValue(value, conversions[index]!.scale),
        ),
      }));
    });
    return {
      columns: fields.map((_, index) => {
        const numeric = isNumericColumn(rows, index);
        const [unit, ...others] = units[index]!;
        return {
          numeric,
          unit: numeric && !others.length ? (unit ?? null) : null,
        };
      }),
      rows,
    };
  }

  private queriedModels(assetIds: ElementQuery["assetIds"]) {
    return [...this.host.models()]
      .filter((model) => !assetIds || assetIds.includes(model.assetId))
      .map((model) => this.index(model));
  }

  private index(model: ElementModel) {
    const known = this.indexes.get(model);
    if (known) return known;
    const index = {
      assetId: model.assetId,
      provider: createElementListProvider(
        model.store,
        this.host.modelName(model.assetId),
      ),
      units: projectUnits(model),
      idsByClass: elementIdsByClass(model),
    };
    this.indexes.set(model, index);
    return index;
  }
}

/** Displayed elements, and placed ones without geometry such as assemblies. */
function elementIdsByClass({ store, bimIndex }: ElementModel) {
  const idsByClass = new Map<string, number[]>();
  const hierarchy = store.spatialHierarchy;
  const ids = new Set([
    ...bimIndex.findIds({}),
    ...(hierarchy?.elementToStorey.keys() ?? []),
    ...(hierarchy?.elementToContainer?.keys() ?? []),
    ...(hierarchy?.bySpace.keys() ?? []),
  ]);
  for (const id of ids) {
    const ifcClass = store.entities.getTypeName(id);
    if (!/^Ifc/.test(ifcClass) || structuralClasses.has(ifcClass)) continue;
    const group = idsByClass.get(ifcClass);
    if (group) group.push(id);
    else idsByClass.set(ifcClass, [id]);
  }
  return idsByClass;
}

function queriedIds(
  { assetId, idsByClass }: IndexedModel,
  { ifcClasses, elements }: ElementQuery,
) {
  const ids = ifcClasses.flatMap((ifcClass) => idsByClass.get(ifcClass) ?? []);
  if (!elements) return ids;
  const selected = new Set(
    elements
      .filter((element) => element.assetId === assetId)
      .map((element) => element.expressId),
  );
  return ids.filter((id) => selected.has(id));
}

function* elementFields(
  provider: ElementListProvider,
  id: number,
): Generator<DataTableField> {
  for (const { name, read } of builtInAttributes)
    if (read(provider, id)) yield { source: "attribute", set: "", name };
  if (provider.getStoreyName(id))
    yield { source: "location", set: "", name: "Storey" };
  if (provider.getBuildingName(id))
    yield { source: "location", set: "", name: "Building" };
  if (provider.getModelName()) yield { source: "model", set: "", name: "" };
  if (provider.getMaterialNames(id).length)
    yield { source: "material", set: "", name: "" };
  if (provider.getClassifications(id).length)
    yield { source: "classification", set: "", name: "" };
  yield* setFields(id, provider);
}

function* setFields(
  id: number,
  provider: ElementListProvider,
): Generator<DataTableField> {
  // An element inherits the sets of its type; its own value wins.
  const seen = new Set<string>();
  const propertySets = [
    ...provider.getPropertySets(id),
    ...provider.getTypePropertySets(id),
  ];
  for (const set of propertySets)
    for (const { name, value } of set.properties) {
      const field = propertyField(set.name, name);
      const key = field && dataTableFieldKey(field);
      if (!key || seen.has(key) || isEmpty(value)) continue;
      seen.add(key);
      yield field;
    }
  const quantitySets = [
    ...provider.getQuantitySets(id),
    ...provider.getTypeQuantitySets(id),
  ];
  for (const set of quantitySets)
    for (const { name, value } of set.quantities) {
      const field = { source: "quantity", set: set.name, name } as const;
      const key = dataTableFieldKey(field);
      if (seen.has(key) || isEmpty(value)) continue;
      seen.add(key);
      yield field;
    }
}

function propertyField(set: string, name: string): DataTableField | null {
  if (set !== ifcAttributeSet) return { source: "property", set, name };
  return builtInAttributeNames.has(name)
    ? null
    : { source: "attribute", set: "", name };
}

function isEmpty(value: unknown) {
  return value === null || value === undefined || value === "";
}

function listColumn({ source, set, name }: DataTableField): ColumnDefinition {
  const id = dataTableFieldKey({ source, set, name });
  if (source === "location")
    return { id, source: "spatial", propertyName: name };
  if (source === "attribute" && !builtInAttributeNames.has(name))
    return {
      id,
      source: "property",
      psetName: ifcAttributeSet,
      propertyName: name,
    };
  return { id, source, psetName: set, propertyName: name };
}

/** The unit that a column is shown in, and the factor from the file's own unit. */
function columnUnit(
  { quantityType, dataType }: ColumnDefinition,
  units: ProjectUnits,
): { symbol: string | null; scale: number } {
  const measure =
    quantityType === undefined ? dataType : quantityMeasures.get(quantityType);
  const declared = measure ? units.unitForMeasure(measure) : null;
  const standard = measure ? defaultUnits.unitForMeasure(measure) : null;
  if (!declared) return { symbol: null, scale: 1 };
  return standard && metricSymbols.has(standard.symbol)
    ? { symbol: standard.symbol, scale: declared.siScale }
    : { symbol: declared.symbol, scale: 1 };
}

function projectUnits({ store }: ElementModel) {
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

/** IFC-Lite lists return booleans as text. */
function tableValue(value: ElementValue, scale: number): ElementValue {
  if (typeof value === "number") return value * scale;
  if (value === "True") return true;
  if (value === "False") return false;
  return value === "" ? null : value;
}

function isNumericColumn(rows: readonly ElementRow[], index: number) {
  let numeric = false;
  for (const { values } of rows) {
    const value = values[index];
    if (value === null || value === undefined) continue;
    if (typeof value !== "number") return false;
    numeric = true;
  }
  return numeric;
}
