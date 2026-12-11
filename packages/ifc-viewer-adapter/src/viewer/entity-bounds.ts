import type { Renderer } from "@ifc-lite/renderer";

type Scene = ReturnType<Renderer["getScene"]>;

/** The box of an element, whether its geometry is drawn as meshes, instances or both. */
export function entityBounds(scene: Scene, id: number) {
  const meshes = scene.getEntityBoundingBox(id);
  const instances = scene.getInstancedEntityBounds(id);
  if (!meshes || !instances) return meshes ?? instances;
  return {
    min: {
      x: Math.min(meshes.min.x, instances.min.x),
      y: Math.min(meshes.min.y, instances.min.y),
      z: Math.min(meshes.min.z, instances.min.z),
    },
    max: {
      x: Math.max(meshes.max.x, instances.max.x),
      y: Math.max(meshes.max.y, instances.max.y),
      z: Math.max(meshes.max.z, instances.max.z),
    },
  };
}
