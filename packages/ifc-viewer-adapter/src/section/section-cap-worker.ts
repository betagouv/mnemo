import type { MeshData } from "@ifc-lite/geometry";

import { cutSectionCaps } from "./section-cap-computation";
import type { SectionCutPlane } from "./section-cut-plane";

self.onmessage = (
  event: MessageEvent<{ meshes: MeshData[]; planes: SectionCutPlane[] }>,
) => {
  try {
    self.postMessage({
      caps: cutSectionCaps(event.data.meshes, event.data.planes),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "Calcul impossible.",
    });
  }
};
