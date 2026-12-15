"use client";
import type { IfcViewerController } from "@mnemo/ifc-viewer-adapter";
import type { BimFilterControls } from "@/features/filter-bim-model";
import type { ViewerActiveModifier } from "./viewer-active-modifiers";

/**
 * Resets one active modifier, or the whole view as it was when the page
 * loaded. The display history makes each reset undoable.
 */
export function useViewerReset(
  getViewer: () => IfcViewerController | null,
  hiddenCloudIds: ReadonlySet<string>,
  showCloud: (id: string, visible: boolean) => void,
  resetBimFilters: BimFilterControls["resetVisuals"],
) {
  const removeFilters = (viewer: IfcViewerController) => {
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
  };

  const restoreVisibility = (viewer: IfcViewerController) =>
    viewer.groupDisplayChanges("Rétablir la visibilité des fichiers", () => {
      viewer.resetLayerVisibility();
      for (const id of hiddenCloudIds) showCloud(id, true);
    });

  const resetModifier = (modifier: ViewerActiveModifier) => {
    const viewer = getViewer();
    if (!viewer) return;
    if (modifier.reset === "section") viewer.hideSection();
    else if (modifier.reset === "selection-isolation")
      viewer.clearSelectionIsolation();
    else if (modifier.reset === "bcf-viewpoint") viewer.clearBcfViewpoint();
    else if (modifier.reset === "visual") removeFilters(viewer);
    else restoreVisibility(viewer);
  };

  /** Temporary displays go first: leaving them restores the filters beneath. */
  const resetView = () => {
    const viewer = getViewer();
    if (!viewer) return;
    viewer.groupDisplayChanges("Réinitialiser la vue", () => {
      viewer.hideSection();
      viewer.clearSelectionIsolation();
      viewer.clearBcfViewpoint();
      removeFilters(viewer);
      restoreVisibility(viewer);
    });
    viewer.selectEntity(null);
    viewer.fitToView();
  };

  return { resetModifier, resetView };
}
