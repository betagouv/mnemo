import type { ColumnDefinition } from "@ifc-lite/lists";
import {
  dataTableFieldKey,
  type DataTableField,
} from "@mnemo/contracts/data-tables";

import {
  ifcAttributeSet,
  type ElementListProvider,
} from "./element-list-provider";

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

/** Every field that has a value for this element. */
export function elementFields(
  provider: ElementListProvider,
  id: number,
): DataTableField[] {
  const attributes = builtInAttributes
    .filter(({ read }) => read(provider, id))
    .map(({ name }) => attributeField(name));
  // An element inherits the sets of its type, which may repeat its own fields.
  const sets = new Map(
    [...propertyFields(provider, id), ...quantityFields(provider, id)].map(
      (field) => [dataTableFieldKey(field), field],
    ),
  );
  return [...attributes, ...contextFields(provider, id), ...sets.values()];
}

function attributeField(name: string): DataTableField {
  return { source: "attribute", set: "", name };
}

function contextFields(
  provider: ElementListProvider,
  id: number,
): DataTableField[] {
  const fields: { field: DataTableField; filled: boolean }[] = [
    {
      field: { source: "location", set: "", name: "Storey" },
      filled: provider.getStoreyName(id) !== "",
    },
    {
      field: { source: "location", set: "", name: "Building" },
      filled: provider.getBuildingName(id) !== "",
    },
    {
      field: { source: "model", set: "", name: "" },
      filled: provider.getModelName() !== "",
    },
    {
      field: { source: "material", set: "", name: "" },
      filled: provider.getMaterialNames(id).length > 0,
    },
    {
      field: { source: "classification", set: "", name: "" },
      filled: provider.getClassifications(id).length > 0,
    },
  ];
  return fields.filter(({ filled }) => filled).map(({ field }) => field);
}

function propertyFields(
  provider: ElementListProvider,
  id: number,
): DataTableField[] {
  return [
    ...provider.getPropertySets(id),
    ...provider.getTypePropertySets(id),
  ].flatMap((set) =>
    set.properties
      .filter(
        ({ name, value }) => hasValue(value) && !isBuiltIn(set.name, name),
      )
      .map(({ name }) =>
        set.name === ifcAttributeSet
          ? attributeField(name)
          : { source: "property" as const, set: set.name, name },
      ),
  );
}

function quantityFields(
  provider: ElementListProvider,
  id: number,
): DataTableField[] {
  return [
    ...provider.getQuantitySets(id),
    ...provider.getTypeQuantitySets(id),
  ].flatMap((set) =>
    set.quantities
      .filter(({ value }) => hasValue(value))
      .map(({ name }) => ({
        source: "quantity" as const,
        set: set.name,
        name,
      })),
  );
}

function isBuiltIn(set: string, name: string) {
  return set === ifcAttributeSet && builtInAttributeNames.has(name);
}

function hasValue(value: unknown) {
  return value !== null && value !== undefined && value !== "";
}

/** The IFC-Lite list column that reads a field. */
export function listColumn(field: DataTableField): ColumnDefinition {
  const id = dataTableFieldKey(field);
  const { source, set, name } = field;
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
