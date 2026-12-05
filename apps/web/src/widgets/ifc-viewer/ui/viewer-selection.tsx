"use client";
import { useState } from "react";
import Button from "@codegouvfr/react-dsfr/Button";
import type {
  IfcViewerController,
  IfcViewerSnapshot,
} from "@mnemo/ifc-viewer-adapter";
import { IfcElementProperties } from "@/entities/ifc-element";
import styles from "./viewer-selection.module.css";
export function ViewerSelection({
  snapshot,
  getViewer,
  modelName,
  canCreateBcf,
  onCreateBcf,
}: {
  snapshot: IfcViewerSnapshot;
  getViewer: () => IfcViewerController | null;
  modelName: string | null;
  canCreateBcf: boolean;
  onCreateBcf: (trigger: HTMLButtonElement) => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const selection = snapshot.selection;
  const viewer = getViewer();
  if (snapshot.selectionPhase === "error")
    return (
      <aside className={styles.root} aria-label="Erreur de sélection">
        <div className="flex items-center justify-between gap-2 p-3">
          <p className="mb-0 text-sm" role="alert">
            {snapshot.selectionMessage ??
              "Les propriétés n’ont pas pu être lues."}
          </p>
          <Button
            size="small"
            priority="tertiary no outline"
            iconId="fr-icon-close-line"
            title="Fermer l’erreur de sélection"
            onClick={() => viewer?.selectEntity(null)}
          />
        </div>
      </aside>
    );
  if (!selection && snapshot.selectionPhase === "loading")
    return (
      <aside className={styles.root} aria-label="Chargement de la sélection">
        <p className="m-0 p-3 text-sm" role="status">
          Lecture des propriétés…
        </p>
      </aside>
    );
  if (!selection || !snapshot.activeModelId) return null;
  const element = viewer?.getBimElement(
    snapshot.activeModelId,
    selection.expressId,
  );
  const selectionCount = snapshot.selectedElements.length;
  const elementName = selection.name || `Élément #${selection.expressId}`;
  const selectionHidden =
    snapshot.selectedElements.length > 0 &&
    snapshot.selectedElements.every(
      (element) =>
        viewer?.getLayerVisibility(element.assetId, {
          kind: "element",
          expressId: element.expressId,
        }) === "hide",
    );
  const storey = snapshot.catalog?.storeys.find(
    (storey) => storey.expressId === element?.storeyId,
  );
  return (
    <aside
      className={styles.root}
      data-expanded={detailsOpen || undefined}
      aria-label="Élément sélectionné"
    >
      <div className={styles.header}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="mb-1 text-xs text-[var(--text-mention-grey)]">
              {selectionCount > 1 ? "Dernier sélectionné : " : ""}
              {selection.ifcClass}
              {storey ? ` · ${storey.name}` : ""}
              {selectionCount > 1 ? ` · ${elementName}` : ""}
            </p>
            <h2
              className={`${styles.title} mb-2 text-base`}
              title={selectionCount > 1 ? undefined : selection.name}
            >
              {selectionCount > 1
                ? `${selectionCount} éléments sélectionnés`
                : elementName}
            </h2>
          </div>
          <Button
            size="small"
            priority="tertiary no outline"
            iconId="fr-icon-close-line"
            title="Effacer la sélection"
            onClick={() => viewer?.selectEntity(null)}
          />
        </div>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Actions de la sélection"
        >
          {canCreateBcf && selection.globalId ? (
            <Button
              size="small"
              priority="secondary"
              iconId="fr-icon-chat-3-line"
              title="Créer une remarque"
              onClick={(event) => onCreateBcf(event.currentTarget)}
            />
          ) : null}
          <Button
            size="small"
            priority="secondary"
            iconId="fr-icon-focus-3-line"
            onClick={() => viewer?.frameSelection()}
          >
            Cadrer
          </Button>
          <Button
            size="small"
            priority={
              snapshot.selectionIsolationActive ? "primary" : "secondary"
            }
            nativeButtonProps={{
              "aria-pressed": snapshot.selectionIsolationActive,
            }}
            onClick={() => {
              if (snapshot.selectionIsolationActive)
                viewer?.clearSelectionIsolation();
              else viewer?.isolateSelection();
            }}
          >
            {snapshot.selectedElements.some(
              (element) => element.assetId !== snapshot.activeModelId,
            )
              ? "Isoler dans cette maquette"
              : "Isoler"}
          </Button>
          <Button
            size="small"
            priority={selectionHidden ? "primary" : "secondary"}
            nativeButtonProps={{ "aria-pressed": selectionHidden }}
            onClick={() => {
              for (const element of snapshot.selectedElements)
                viewer?.setLayerVisibility(
                  element.assetId,
                  { kind: "element", expressId: element.expressId },
                  selectionHidden ? "show" : "hide",
                );
            }}
          >
            Masquer
          </Button>
        </div>
        <Button
          className={styles.propertiesToggle}
          size="small"
          priority="tertiary no outline"
          iconId={
            detailsOpen
              ? "fr-icon-arrow-up-s-line"
              : "fr-icon-arrow-down-s-line"
          }
          iconPosition="right"
          nativeButtonProps={{ "aria-expanded": detailsOpen }}
          onClick={() => setDetailsOpen(!detailsOpen)}
        >
          Propriétés
        </Button>
      </div>
      {detailsOpen ? (
        <section
          className={styles.properties}
          aria-label="Propriétés de l’élément"
        >
          <IfcElementProperties element={selection} modelName={modelName} />
        </section>
      ) : null}
    </aside>
  );
}
