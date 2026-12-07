"use client";
import type { IfcViewerController } from "@mnemo/ifc-viewer-adapter";
import type { BimFilterControls } from "@/features/filter-bim-model";
import type { ViewerActiveModifier } from "./viewer-active-modifiers";

/** Resets one active modifier; the display history makes each reset undoable. */
export function useViewerReset(
  getViewer: () => IfcViewerController | null,
  hiddenCloudIds: ReadonlySet<string>,
  showCloud: (id: string, visible: boolean) => void,
  resetBimFilters: BimFilterControls["resetVisuals"],
) {
  return (modifier: ViewerActiveModifier) => {
    const viewer = getViewer();
    if (!viewer) return;
    if (modifier.reset === "section") {
      viewer.hideSection();
    } else if (modifier.reset === "selection-isolation") {
      viewer.clearSelectionIsolation();
    } else if (modifier.reset === "bcf-viewpoint") {
      viewer.clearBcfViewpoint();
    } else if (modifier.reset === "visual") {
      const first = resetBimFilters();
      if (!first) return;
      // Each redo removes the filters again and returns its own restoration.
      let restoration = first;
      viewer.recordDisplayChange({
        label: "Retirer les filtres",
        undo: () => restoration.undo(),
        redo: () => {
          restoration = resetBimFilters() ?? restoration;
        },
      });
    } else {
      viewer.groupDisplayChanges("Rétablir la visibilité des fichiers", () => {
        viewer.resetLayerVisibility();
        for (const id of hiddenCloudIds) showCloud(id, true);
      });
    }
  };
}
