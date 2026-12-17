import { defaultUserSettings } from "@mnemo/contracts/user-settings";
import type { IfcViewerSnapshot } from "./viewer-types";
import { projectNorth } from "../frame/scene-north";
import { createEmptySectionSnapshot } from "../section/section-controller";
import { emptyDisplayHistory } from "./display-history";

export function createEmptyViewerSnapshot(): IfcViewerSnapshot {
  return {
    phase: "idle",
    parserPercent: null,
    meshCount: 0,
    entityCount: null,
    message: null,
    selection: null,
    selectedElements: [],
    selectionPhase: "idle",
    selectionMessage: null,
    catalog: null,
    processing: { engine: null, cacheKey: null, cacheHit: null },
    models: [],
    activeModelId: null,
    selectionIsolationActive: false,
    bcfViewpointActive: false,
    visualRevision: 0,
    visual: {
      mode: "all",
      label: null,
      matchCount: 0,
      showContext: defaultUserSettings.isolationContext,
      contextOpacity: defaultUserSettings.isolationContextOpacity,
    },
    section: createEmptySectionSnapshot(),
    sectionCapNotice: null,
    sectionCapPolygons: 0,
    pointClouds: [],
    pointCloudOptions: { pointSize: 2 },
    north: projectNorth,
    history: emptyDisplayHistory,
  };
}
