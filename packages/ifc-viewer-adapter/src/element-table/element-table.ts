import type {
  ColumnDefinition,
  ListDefinition,
  ListResult,
} from "@ifc-lite/lists";
import type { ProjectUnits } from "@ifc-lite/parser";
import {
  dataTableFieldKey,
  type DataTableField,
} from "@mnemo/contracts/data-tables";

import { elementFields, listColumn } from "./element-fields";
import {
  createElementListProvider,
  type ElementListProvider,
} from "./element-list-provider";
import { columnUnit, projectUnits } from "./element-units";
import type { LoadedIfcModel } from "../loading/ifc-model-loader";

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

type ElementModel = Pick<
  LoadedIfcModel,
  "assetId" | "store" | "bimIndex" | "sceneElevation"
>;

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

/** Spatial structure is a column of the elements, never a row. Spaces are elements. */
const structuralClasses = new Set([
  "IfcProject",
  "IfcSite",
  "IfcBuilding",
  "IfcBuildingStorey",
]);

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

  /** Storey names from bottom to top. Models are compared on the scene's axis. */
  storeys(): string[] {
    const storeys = [...this.host.models()].flatMap(
      ({ bimIndex, sceneElevation }) =>
        bimIndex.catalog.storeys.map(({ name, elevation }) => ({
          name,
          elevation: elevation === null ? null : sceneElevation(elevation),
        })),
    );
    const sorted = storeys.toSorted((left, right) => {
      if (left.elevation === null || right.elevation === null)
        return (
          Number(left.elevation === null) - Number(right.elevation === null)
        );
      return left.elevation - right.elevation;
    });
    return [...new Set(sorted.map(({ name }) => name))];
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
    const parts = this.queriedModels(query.assetIds)
      .map((model) => {
        const { assetId, provider, units } = model;
        const expressIds = queriedIds(model, query);
        const list = executeList(
          elementList(assetId, columns, expressIds),
          provider,
          assetId,
        );
        return readList(list, units);
      })
      .filter((part) => part.rows.length);
    const rows = parts.flatMap((part) => part.rows);
    return {
      columns: fields.map((_, index) =>
        describeColumn(
          rows.map((row) => row.values[index]!),
          parts
            .filter((part) =>
              part.rows.some((row) => row.values[index] !== null),
            )
            .map((part) => part.units[index]!.symbol),
        ),
      ),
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
      units: projectUnits(model.store),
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

/** IFC-Lite saves lists under a name; this one only lives for a read. */
function elementList(
  assetId: string,
  columns: ColumnDefinition[],
  expressIds: number[],
): ListDefinition {
  return {
    id: assetId,
    name: "",
    createdAt: 0,
    updatedAt: 0,
    entityTypes: [],
    groups: [],
    columns,
    expressIdsByModel: { [assetId]: expressIds },
  };
}

function readList({ columns, rows }: ListResult, projectUnits: ProjectUnits) {
  const units = columns.map((column) => columnUnit(column, projectUnits));
  return {
    units,
    rows: rows.map(({ entityId, modelId, values }) => ({
      assetId: modelId,
      expressId: entityId,
      values: values.map((value, index) =>
        tableValue(value, units[index]!.scale),
      ),
    })),
  };
}

/** IFC-Lite lists return booleans as text. */
function tableValue(value: ElementValue, scale: number): ElementValue {
  if (typeof value === "number") return value * scale;
  if (value === "True") return true;
  if (value === "False") return false;
  return value === "" ? null : value;
}

/** A unit is shown only when every model that has values agrees on it. */
function describeColumn(
  values: readonly ElementValue[],
  symbols: readonly (string | null)[],
) {
  const filled = values.filter((value) => value !== null);
  const numeric =
    filled.length > 0 && filled.every((value) => typeof value === "number");
  const [symbol, ...otherSymbols] = new Set(symbols);
  const unit = numeric && !otherSymbols.length ? symbol : null;
  return { numeric, unit: unit ?? null };
}
