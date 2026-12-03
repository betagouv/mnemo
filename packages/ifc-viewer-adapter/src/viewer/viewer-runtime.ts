import { GeometryProcessor } from "@ifc-lite/geometry";
import {
  extractEntityAttributesOnDemand,
  extractPropertiesOnDemand,
  extractQuantitiesOnDemand,
  IfcParser,
  type IfcDataStore,
} from "@ifc-lite/parser";
import { Renderer } from "@ifc-lite/renderer";
import {
  createPointCloudCopcStream,
  createPointCloudStream,
} from "@mnemo/point-cloud-viewer-adapter";

import { createIfcBimIndex } from "../loading/bim-index";
import { browserIfcModelCache } from "../loading/ifc-model-cache";
import { createIfcServerGeometryClient } from "../loading/server-geometry";
import { getServerEntity } from "../loading/server-data-store";
import type { IfcElementDetails, IfcViewerRuntime } from "./viewer-types";

function readElementDetails(
  store: IfcDataStore,
  expressId: number,
): IfcElementDetails | null {
  if (!store.entityIndex.byId.has(expressId)) return null;

  const serverEntity = getServerEntity(store, expressId);
  if (serverEntity) {
    return {
      expressId,
      globalId: serverEntity.global_id ?? "",
      ifcClass: serverEntity.type_name,
      name: serverEntity.name ?? "",
      description: serverEntity.description ?? "",
      objectType: serverEntity.object_type ?? "",
      tag: serverEntity.tag ?? "",
      propertySets: store.getProperties(expressId).map((set) => ({
        name: set.name,
        globalId: set.globalId,
        values: set.properties.map((property) => ({
          name: property.name,
          type: property.type,
          value: property.value,
          values: property.values,
          dataType: property.dataType,
        })),
      })),
      quantitySets: store.getQuantities(expressId).map((set) => ({
        name: set.name,
        globalId: set.globalId,
        values: set.quantities.map((quantity) => ({
          name: quantity.name,
          type: quantity.type,
          value: quantity.value,
        })),
      })),
    };
  }
  const attributes = extractEntityAttributesOnDemand(store, expressId);

  return {
    expressId,
    globalId: attributes.globalId || store.entities.getGlobalId(expressId),
    ifcClass:
      store.entities.getTypeName(expressId) ||
      store.getEntity(expressId)?.type ||
      "IfcEntity",
    name: attributes.name || store.entities.getName(expressId),
    description: attributes.description,
    objectType: attributes.objectType,
    tag: attributes.tag,
    propertySets: extractPropertiesOnDemand(store, expressId).map((set) => ({
      name: set.name,
      globalId: set.globalId,
      values: set.properties.map((property) => ({
        name: property.name,
        type: property.type,
        value: property.value,
        values: property.values,
        dataType: property.dataType,
      })),
    })),
    quantitySets: extractQuantitiesOnDemand(store, expressId).map((set) => ({
      name: set.name,
      globalId: set.globalId,
      values: set.quantities.map((quantity) => ({
        name: quantity.name,
        type: quantity.type,
        value: quantity.value,
      })),
    })),
  };
}

export function createDefaultRuntime(): IfcViewerRuntime {
  return {
    createRenderer: (canvas) => new Renderer(canvas),
    createGeometryProcessor: () => new GeometryProcessor(),
    createParser: () => new IfcParser(),
    createServerClient: (serverBaseUrl, cacheEntry) => {
      const cache = cacheEntry && browserIfcModelCache();
      return createIfcServerGeometryClient(
        serverBaseUrl,
        cache && cacheEntry ? { cache, entry: cacheEntry } : undefined,
      );
    },
    readElementDetails,
    createBimIndex: createIfcBimIndex,
    createPointCloudStream,
    createPointCloudCopcStream,
    fetch: globalThis.fetch.bind(globalThis),
    requestFrame: globalThis.requestAnimationFrame.bind(globalThis),
    cancelFrame: globalThis.cancelAnimationFrame.bind(globalThis),
    createResizeObserver: (callback) => new ResizeObserver(callback),
  };
}
