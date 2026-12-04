import { EntityExtractor, type IfcDataStore } from "@ifc-lite/parser";

/** IfcSite.ObjectPlacement, the same slot in IFC2X3 and IFC4. */
const objectPlacementIndex = 5;
/** IfcLocalPlacement(PlacementRelTo, RelativePlacement). */
const placementRelToIndex = 0;
const relativePlacementIndex = 1;
/** IfcAxis2Placement3D(Location, …) and IfcCartesianPoint(Coordinates). */
const locationIndex = 0;
const coordinatesIndex = 0;
/** Guards against a cyclic placement chain in a malformed file. */
const maximumPlacementDepth = 32;

/**
 * Height of the first IfcSite's origin in the authored coordinates, in metres.
 * Placement axes are assumed vertical, as they are for sites and buildings.
 * The IFC-Lite server reports the same value as its `site_transform`.
 */
export function readSiteHeight(store: IfcDataStore): number | null {
  try {
    return readFirstSiteHeight(store);
  } catch {
    // An unreadable placement only leaves the site height unknown.
    return null;
  }
}

function readFirstSiteHeight(store: IfcDataStore) {
  const siteId = store.entityIndex?.byType?.get("IFCSITE")?.[0];
  if (siteId === undefined || !store.source?.length) return null;
  const extractor = new EntityExtractor(store.source);
  const attributes = (id: unknown) => {
    const ref = typeof id === "number" ? store.entityIndex.byId.get(id) : null;
    return ref ? (extractor.extractEntity(ref)?.attributes ?? null) : null;
  };
  let placementId = attributes(siteId)?.[objectPlacementIndex];
  let height = 0;
  for (let depth = 0; placementId != null; depth += 1) {
    if (depth === maximumPlacementDepth) return null;
    const placement = attributes(placementId);
    const axis = attributes(placement?.[relativePlacementIndex]);
    const point = attributes(axis?.[locationIndex]);
    const coordinates = point?.[coordinatesIndex];
    if (!Array.isArray(coordinates)) return null;
    const z = coordinates[2] ?? 0;
    if (typeof z !== "number" || !Number.isFinite(z)) return null;
    height += z;
    placementId = placement?.[placementRelToIndex];
  }
  return height * (store.lengthUnitScale ?? 1);
}
