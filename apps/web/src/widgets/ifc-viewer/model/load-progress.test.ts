import {
  createEmptyViewerSnapshot,
  type IfcViewerSnapshot,
} from "@mnemo/ifc-viewer-adapter";
import { describe, expect, it } from "vitest";

import { describeLoadProgress } from "./load-progress";

const sources = ["a", "b", "c"].map((assetId) => ({
  assetId,
  fileName: `${assetId}.ifc`,
  processing: { engine: "rust" as const, serverBaseUrl: "" },
}));

type Model = IfcViewerSnapshot["models"][number];

function snapshot(
  phase: IfcViewerSnapshot["phase"],
  models: Partial<Model>[],
  parserPercent: number | null = null,
): IfcViewerSnapshot {
  return {
    ...createEmptyViewerSnapshot(),
    phase,
    parserPercent,
    models: models.map((model) => ({
      assetId: "",
      fileName: "",
      phase: "processing",
      meshCount: 0,
      percent: null,
      entityCount: null,
      message: null,
      ...model,
    })),
  };
}

describe("load progress", () => {
  it("shows nothing once the project is loaded", () => {
    expect(describeLoadProgress(sources, snapshot("ready", []))).toBeNull();
  });

  it("starts on the first file while the 3D view is prepared", () => {
    const progress = describeLoadProgress(
      sources,
      snapshot("initializing", []),
    );

    expect(progress?.current).toBe(0);
    expect(progress?.steps.map((step) => step.state)).toEqual([
      "active",
      "pending",
      "pending",
    ]);
    expect(progress?.steps[0]?.detail).toBe("Préparation de la vue 3D…");
  });

  it("follows the file being loaded and its share of geometry", () => {
    const progress = describeLoadProgress(
      sources,
      snapshot("processing", [
        { assetId: "a", phase: "ready" },
        { assetId: "b", phase: "processing", percent: 42 },
      ]),
    );

    expect(progress?.current).toBe(1);
    expect(progress?.steps).toMatchObject([
      { state: "done", percent: 100 },
      { state: "active", percent: 42, detail: "Réception de la géométrie" },
      { state: "pending", percent: null },
    ]);
  });

  it("announces the final assembly once all geometry is received", () => {
    const progress = describeLoadProgress(
      sources.slice(0, 1),
      snapshot("processing", [{ assetId: "a", percent: 100 }]),
    );

    expect(progress?.steps[0]?.detail).toBe("Finalisation de l’affichage…");
  });

  it("moves past a failed file", () => {
    const progress = describeLoadProgress(
      sources,
      snapshot("downloading", [
        { assetId: "a", phase: "error" },
        { assetId: "b", phase: "downloading" },
      ]),
    );

    expect(progress?.current).toBe(1);
    expect(progress?.steps[0]?.state).toBe("failed");
    expect(progress?.steps[1]?.detail).toBe("Téléchargement du fichier…");
  });

  it("measures parsing for files the browser processes", () => {
    const progress = describeLoadProgress(
      sources.slice(0, 1),
      snapshot("processing", [{ assetId: "a", meshCount: 12 }], 30),
    );

    expect(progress?.steps[0]).toMatchObject({
      percent: 30,
      detail: "Analyse du fichier",
    });
  });
});
