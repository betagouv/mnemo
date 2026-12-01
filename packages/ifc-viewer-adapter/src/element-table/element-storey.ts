import type { IfcDataStore } from "@ifc-lite/parser";

/** The storey of an element. Furniture is often contained in a space of the storey. */
export function elementStorey({ spatialHierarchy }: IfcDataStore, id: number) {
  if (!spatialHierarchy) return undefined;
  const { elementToContainer, elementToStorey } = spatialHierarchy;
  const storey = elementToStorey.get(id);
  if (storey !== undefined) return storey;
  const container = elementToContainer?.get(id);
  return container === undefined ? undefined : elementToStorey.get(container);
}
