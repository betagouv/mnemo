import type { IfcViewerSnapshot } from "@mnemo/ifc-viewer-adapter";

import type { ViewerIfcSource } from "@/entities/viewer";

export type LoadStepState = "pending" | "active" | "done" | "failed";

export type LoadStep = {
  assetId: string;
  fileName: string;
  state: LoadStepState;
  /** Known share of the file loaded, or null while it cannot be measured. */
  percent: number | null;
  detail: string;
};

export type LoadProgress = {
  steps: LoadStep[];
  /** Index of the file being loaded. */
  current: number;
};

const busyPhases = new Set<IfcViewerSnapshot["phase"]>([
  "initializing",
  "downloading",
  "processing",
]);

function activeDetail(
  model: IfcViewerSnapshot["models"][number] | undefined,
  parserPercent: number | null,
): Pick<LoadStep, "percent" | "detail"> {
  if (!model) return { percent: null, detail: "Préparation de la vue 3D…" };
  if (model.phase === "downloading")
    return { percent: null, detail: "Téléchargement du fichier…" };
  if (model.percent === 100)
    return { percent: 100, detail: "Finalisation de l’affichage…" };
  if (model.percent !== null)
    return { percent: model.percent, detail: "Réception de la géométrie" };
  if (parserPercent !== null && parserPercent < 100)
    return { percent: parserPercent, detail: "Analyse du fichier" };
  return {
    percent: null,
    detail: `${model.meshCount.toLocaleString("fr-FR")} maillages reçus`,
  };
}

/** The project's IFC files as load steps, in loading order, while a load runs. */
export function describeLoadProgress(
  sources: readonly ViewerIfcSource[],
  { phase, models, parserPercent }: IfcViewerSnapshot,
): LoadProgress | null {
  if (!busyPhases.has(phase) || !sources.length) return null;
  const byAsset = new Map(models.map((model) => [model.assetId, model]));
  // Files load one after the other: the first unsettled one is in progress.
  const current = Math.max(
    0,
    sources.findIndex((source) => {
      const model = byAsset.get(source.assetId);
      return model?.phase !== "ready" && model?.phase !== "error";
    }),
  );
  const steps = sources.map((source, index): LoadStep => {
    const model = byAsset.get(source.assetId);
    const base = { assetId: source.assetId, fileName: source.fileName };
    if (model?.phase === "ready")
      return { ...base, state: "done", percent: 100, detail: "Chargé" };
    if (model?.phase === "error")
      return {
        ...base,
        state: "failed",
        percent: null,
        detail: "Chargement impossible",
      };
    if (index !== current)
      return { ...base, state: "pending", percent: null, detail: "En attente" };
    return { ...base, state: "active", ...activeDetail(model, parserPercent) };
  });
  return { steps, current };
}
