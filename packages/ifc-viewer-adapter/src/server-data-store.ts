import {
  comparePropertyValues,
  PropertyValueType,
  QuantityType,
  RelationshipGraphBuilder,
} from "@ifc-lite/data";
import {
  createSyntheticDataStore,
  REL_TYPE_MAP,
  SpatialHierarchyBuilder,
  type IfcDataStore,
} from "@ifc-lite/parser";
import type { DataModel, EntityMetadata } from "@ifc-lite/server-client";

type ServerModel = {
  entities: ReadonlyMap<number, EntityMetadata>;
  materials: DataModel["materials"];
  classifications: DataModel["classifications"];
};
const serverModels = new WeakMap<IfcDataStore, ServerModel>();

/** The server links the sets of an IfcTypeObject with an edge of its own. */
const propertyRelations = new Set([
  "IFCRELDEFINESBYPROPERTIES",
  "TYPEHASPROPERTYSETS",
]);

const placementRelations = new Set([
  "IFCRELAGGREGATES",
  "IFCRELCONTAINEDINSPATIALSTRUCTURE",
]);

/** Spatial nodes, and elements placed in them even without geometry of their own. */
function placedIds({ spatialHierarchy, relationships }: DataModel) {
  const ids = new Set(spatialHierarchy.nodes.map((node) => node.entity_id));
  for (const { rel_type, relating_id, related_id } of relationships)
    if (placementRelations.has(rel_type.toUpperCase()))
      ids.add(relating_id).add(related_id);
  return ids;
}

function quantityType(value: string): QuantityType {
  const normalized = value.replace(/^IfcQuantity/i, "").toLowerCase();
  switch (normalized) {
    case "area":
      return QuantityType.Area;
    case "volume":
      return QuantityType.Volume;
    case "count":
      return QuantityType.Count;
    case "weight":
      return QuantityType.Weight;
    case "time":
      return QuantityType.Time;
    case "number":
      return QuantityType.Number;
    default:
      return QuantityType.Length;
  }
}

/** What the server knows of a model beyond the store, or undefined for a parsed file. */
export function getServerModel(store: IfcDataStore) {
  return serverModels.get(store);
}

export function getServerEntity(store: IfcDataStore, expressId: number) {
  return getServerModel(store)?.entities.get(expressId);
}

/** Adapt IFC-Lite's decoded server model to the same store used by the BIM tree. */
export function createServerDataStore(
  data: DataModel,
  schema: string,
  fileSize: number,
  totalEntityCount = data.entities.columns.count,
  lengthUnitScale?: number,
): IfcDataStore {
  const version: IfcDataStore["schemaVersion"] =
    schema === "IFC2X3" || schema === "IFC4X3" || schema === "IFC5"
      ? schema
      : "IFC4";
  const columns = data.entities.columns;
  // Avoid duplicating millions of STEP primitives from the columnar server
  // model into a second JS Map. The viewer indexes only renderable and placed
  // entities; detailed metadata remains available in the server model.
  const placed = placedIds(data);
  const entities: Array<{
    expressId: number;
    type: string;
    globalId: string;
    name: string;
    hasGeometry: boolean;
  }> = [];
  for (let index = 0; index < columns.count; index += 1) {
    const expressId = columns.expressId[index];
    const hasGeometry = Boolean(columns.hasGeometry[index]);
    if (!hasGeometry && !placed.has(expressId)) continue;
    entities.push({
      expressId,
      type: columns.typeName[index] ?? "IfcEntity",
      globalId: columns.globalId[index] ?? "",
      name: columns.name[index] ?? "",
      hasGeometry,
    });
  }
  const store = createSyntheticDataStore({
    schemaVersion: version,
    fileSize,
    entityCount: totalEntityCount,
    entities,
  });
  store.lengthUnitScale = lengthUnitScale;
  serverModels.set(store, {
    entities: new Map(
      entities.map(({ expressId }) => [
        expressId,
        data.entities.get(expressId)!,
      ]),
    ),
    materials: data.materials,
    classifications: data.classifications,
  });
  const psets = new Map<number, ReturnType<IfcDataStore["getProperties"]>>();
  const qsets = new Map<number, ReturnType<IfcDataStore["getQuantities"]>>();
  const relationships = new RelationshipGraphBuilder();
  for (const rel of data.relationships) {
    const relation =
      REL_TYPE_MAP[rel.rel_type.toUpperCase() as keyof typeof REL_TYPE_MAP];
    if (relation !== undefined)
      relationships.addEdge(
        rel.relating_id,
        rel.related_id,
        relation,
        rel.rel_id ?? 0,
      );
    if (!propertyRelations.has(rel.rel_type.toUpperCase())) continue;
    const pset = data.propertySets.get(rel.relating_id);
    if (pset) {
      const sets = psets.get(rel.related_id) ?? [];
      sets.push({
        name: pset.pset_name,
        globalId: "",
        properties: pset.properties.map((property) => {
          const raw = property.property_value;
          const type = property.property_type;
          const value =
            type === "boolean"
              ? raw === "true"
              : type === "integer" || type === "real" || type === "number"
                ? Number(raw)
                : raw;
          return {
            name: property.property_name,
            type:
              type === "boolean"
                ? PropertyValueType.Boolean
                : type === "integer"
                  ? PropertyValueType.Integer
                  : type === "real" || type === "number"
                    ? PropertyValueType.Real
                    : PropertyValueType.String,
            value,
            dataType: property.data_type,
            values: property.values,
          };
        }),
      });
      psets.set(rel.related_id, sets);
    }
    const qset = data.quantitySets.get(rel.relating_id);
    if (qset) {
      const sets = qsets.get(rel.related_id) ?? [];
      sets.push({
        name: qset.qset_name,
        globalId: "",
        quantities: qset.quantities.map((quantity) => ({
          name: quantity.quantity_name,
          type: quantityType(quantity.quantity_type),
          value: quantity.quantity_value,
        })),
      });
      qsets.set(rel.related_id, sets);
    }
  }
  store.properties.getForEntity = (id) => psets.get(id) ?? [];
  store.properties.getPropertyValue = (id, setName, name) =>
    psets
      .get(id)
      ?.find((set) => set.name === setName)
      ?.properties.find((property) => property.name === name)?.value ?? null;
  store.properties.findByProperty = (name, operator, value, setName) =>
    [...psets]
      .filter(([, sets]) =>
        sets.some(
          (set) =>
            (!setName || set.name === setName) &&
            set.properties.some(
              (property) =>
                property.name === name &&
                comparePropertyValues(property.value, operator, value),
            ),
        ),
      )
      .map(([id]) => id);
  store.quantities.getForEntity = (id) => qsets.get(id) ?? [];
  store.quantities.getQuantityValue = (id, setName, name) =>
    qsets
      .get(id)
      ?.find((set) => set.name === setName)
      ?.quantities.find((quantity) => quantity.name === name)?.value ?? null;
  store.relationships = relationships.build();

  store.spatialHierarchy = buildSpatialHierarchy(store, data);
  return store;
}

/**
 * The server only lists direct containment: spaces and the parts of an element, such
 * as the members of a curtain wall, have no storey there. IFC-Lite's builder applies
 * the parser's own rules, so both engines agree.
 */
function buildSpatialHierarchy(store: IfcDataStore, data: DataModel) {
  const hierarchy = new SpatialHierarchyBuilder().buildFromCache(
    store.entities,
    store.relationships,
  );
  // Elevations need the IFC source, so the server provides them.
  for (const { entity_id, elevation } of data.spatialHierarchy.nodes)
    if (elevation !== undefined && hierarchy?.byStorey.has(entity_id))
      hierarchy.storeyElevations.set(entity_id, elevation);
  return hierarchy;
}
