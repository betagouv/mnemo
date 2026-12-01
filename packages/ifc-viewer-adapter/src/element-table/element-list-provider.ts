import {
  PropertyValueType,
  RelationshipType,
  type PropertySet,
  type QuantitySet,
  type SpatialNode,
} from "@ifc-lite/data";
import type { ListDataProvider } from "@ifc-lite/lists";
import {
  extractAllEntityAttributes,
  extractAllMaterialsOnDemand,
  extractClassificationsOnDemand,
  extractPropertiesOnDemand,
  extractQuantitiesOnDemand,
  extractTypePropertiesOnDemand,
  extractTypeQuantitiesOnDemand,
  type IfcDataStore,
  type MaterialInfo,
} from "@ifc-lite/parser";

import { elementStorey } from "./element-storey";
import { getServerModel } from "../loading/server-data-store";

export type ElementListProvider = ListDataProvider &
  Required<
    Pick<
      ListDataProvider,
      | "getBuildingName"
      | "getClassifications"
      | "getEntityLongName"
      | "getEntityPredefinedType"
      | "getMaterialNames"
      | "getModelName"
      | "getStoreyName"
      | "getTypePropertySets"
      | "getTypeQuantitySets"
    >
  >;

/** The values whose origin depends on the engine that read the file. */
type EngineProvider = Pick<
  ElementListProvider,
  | "getClassifications"
  | "getEntityDescription"
  | "getEntityLongName"
  | "getEntityObjectType"
  | "getEntityPredefinedType"
  | "getEntityTag"
  | "getMaterialNames"
  | "getPropertySets"
  | "getQuantitySets"
  | "getTypePropertySets"
  | "getTypeQuantitySets"
>;

/**
 * Attributes that IFC-Lite lists have no column for, such as IfcDoor.OverallWidth,
 * are exposed as a property set of this name.
 */
export const ifcAttributeSet = "mnemo:ifc-attributes";

const lengthAttributes = new Set([
  "OverallHeight",
  "OverallWidth",
  "RiserHeight",
  "TreadLength",
]);

function attributeSet(
  attributes: ReturnType<typeof extractAllEntityAttributes>,
): PropertySet {
  return {
    name: ifcAttributeSet,
    globalId: "",
    properties: attributes.map(({ name, value }) => ({
      name,
      value,
      type:
        typeof value === "number"
          ? PropertyValueType.Real
          : PropertyValueType.String,
      dataType: lengthAttributes.has(name)
        ? "IFCPOSITIVELENGTHMEASURE"
        : undefined,
    })),
  };
}

function materialNames({
  name,
  layers = [],
  constituents = [],
  profiles = [],
  materials = [],
}: MaterialInfo) {
  const members = [
    ...layers.map((layer) => layer.materialName),
    ...constituents.map((constituent) => constituent.materialName),
    ...profiles.map((profile) => profile.materialName),
    ...materials.map((material) => material.name),
  ];
  return (members.length ? members : [name]).filter(
    (member): member is string => Boolean(member),
  );
}

/** Read spatial names, which both engines resolve through the store. */
function spatialNames(store: IfcDataStore) {
  const { spatialHierarchy } = store;
  const nameOf = (id: number | undefined) =>
    id === undefined ? "" : store.entities.getName(id);
  /** The building of every spatial node, storeys and spaces included. */
  const buildings = new Map<number, number>();
  const visit = (node: SpatialNode, parentBuilding?: number) => {
    const building = spatialHierarchy?.byBuilding.has(node.expressId)
      ? node.expressId
      : parentBuilding;
    if (building !== undefined) buildings.set(node.expressId, building);
    for (const child of node.children) visit(child, building);
  };
  if (spatialHierarchy) visit(spatialHierarchy.project);
  return {
    getStoreyName: (id: number) => nameOf(elementStorey(store, id)),
    getBuildingName: (id: number) => {
      // Elements can be contained in the building itself, outside any storey.
      const node =
        elementStorey(store, id) ??
        spatialHierarchy?.elementToContainer?.get(id) ??
        id;
      return nameOf(buildings.get(node));
    },
  };
}

/** Bridge a file parsed in the browser to IFC-Lite lists. */
function parsedProvider(store: IfcDataStore): EngineProvider {
  // Columns read the same element in a row.
  let current: {
    id: number;
    attributes: ReturnType<typeof extractAllEntityAttributes>;
  } | null = null;
  const attributesOf = (id: number) => {
    if (current?.id !== id)
      current = { id, attributes: extractAllEntityAttributes(store, id) };
    return current.attributes;
  };
  const attribute = (id: number, name: string) => {
    const value = attributesOf(id).find((item) => item.name === name)?.value;
    return value === undefined || value === null ? "" : String(value);
  };
  return {
    getEntityDescription: (id) => attribute(id, "Description"),
    getEntityObjectType: (id) => attribute(id, "ObjectType"),
    getEntityTag: (id) => attribute(id, "Tag"),
    getEntityLongName: (id) => attribute(id, "LongName"),
    getEntityPredefinedType: (id) => attribute(id, "PredefinedType"),
    getPropertySets: (id) => [
      ...(extractPropertiesOnDemand(store, id) as PropertySet[]),
      attributeSet(attributesOf(id)),
    ],
    getQuantitySets: (id) =>
      extractQuantitiesOnDemand(store, id) as QuantitySet[],
    getTypePropertySets: (id) =>
      (extractTypePropertiesOnDemand(store, id)?.properties ??
        []) as PropertySet[],
    getTypeQuantitySets: (id) =>
      (extractTypeQuantitiesOnDemand(store, id)?.quantities ??
        []) as QuantitySet[],
    getMaterialNames: (id) =>
      extractAllMaterialsOnDemand(store, id).flatMap(materialNames),
    getClassifications: (id) =>
      extractClassificationsOnDemand(store, id).map((item) => ({
        system: item.system,
        code: item.identification,
        name: item.name,
      })),
  };
}

function groupByElement<T extends { element_id: number }>(items: readonly T[]) {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const group = groups.get(item.element_id);
    if (group) group.push(item);
    else groups.set(item.element_id, [item]);
  }
  return groups;
}

/** Bridge a model read by the IFC-Lite server, which sends fewer attributes. */
function serverProvider(
  store: IfcDataStore,
  server: NonNullable<ReturnType<typeof getServerModel>>,
): EngineProvider {
  const materials = groupByElement(server.materials);
  const classifications = groupByElement(server.classifications);
  const entity = (id: number) => server.entities.get(id);
  const typeOf = (id: number) =>
    store.relationships.getRelated(
      id,
      RelationshipType.DefinesByType,
      "inverse",
    )[0];
  const typeSets = <T>(id: number, read: (typeId: number) => T[]) => {
    const type = typeOf(id);
    return type === undefined ? [] : read(type);
  };
  return {
    getEntityDescription: (id) => entity(id)?.description ?? "",
    getEntityObjectType: (id) => entity(id)?.object_type ?? "",
    getEntityTag: (id) => entity(id)?.tag ?? "",
    getEntityLongName: () => "",
    getEntityPredefinedType: (id) => entity(id)?.predefined_type ?? "",
    getPropertySets: (id) => store.getProperties(id),
    getQuantitySets: (id) => store.getQuantities(id),
    getTypePropertySets: (id) =>
      typeSets(id, (type) => store.getProperties(type)),
    getTypeQuantitySets: (id) =>
      typeSets(id, (type) => store.getQuantities(type)),
    getMaterialNames: (id) =>
      (materials.get(id) ?? []).map((item) => item.material_name),
    getClassifications: (id) =>
      (classifications.get(id) ?? []).map((item) => ({
        system: item.system_name,
        code: item.identification,
        name: item.name,
      })),
  };
}

export function createElementListProvider(
  store: IfcDataStore,
  modelName: string,
): ElementListProvider {
  const server = getServerModel(store);
  return {
    getEntitiesByType: (type) => store.entities.getByType(type),
    getEntityName: (id) => store.entities.getName(id),
    getEntityGlobalId: (id) => store.entities.getGlobalId(id),
    getEntityTypeName: (id) => store.entities.getTypeName(id),
    getModelName: () => modelName,
    ...spatialNames(store),
    ...(server ? serverProvider(store, server) : parsedProvider(store)),
  };
}
