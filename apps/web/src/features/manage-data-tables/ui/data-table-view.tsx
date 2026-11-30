"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import Button from "@codegouvfr/react-dsfr/Button";
import { useState } from "react";
import type { ElementReference } from "@mnemo/ifc-viewer-adapter";

import type { DataTablesController } from "../model/use-data-tables";
import { createConfirmation } from "./confirmation";
import { DataTableColumns } from "./data-table-columns";
import { DataTableGrid } from "./data-table-grid";
import { DataTableHeader } from "./data-table-header";
import { useFilterEditor } from "./data-table-filters";
import { DataTableToolbar } from "./data-table-toolbar";
import styles from "./data-table.module.css";

const useViewConfirmation = createConfirmation("data-table-confirm");

export function DataTableView({
  controller,
  canManage,
  fileName,
  selectedElements,
  onSelect,
  onShowScene,
  onClose,
}: {
  controller: DataTablesController;
  canManage: boolean;
  /** Suggested name of the exported file, without extension. */
  fileName: string;
  selectedElements: readonly ElementReference[];
  onSelect: (element: ElementReference) => void;
  /** Set the table aside to look at the model, framing the selection if any. */
  onShowScene: () => void;
  /** The table was closed: the list of tables comes back. */
  onClose: () => void;
}) {
  const [columnsOpen, setColumnsOpen] = useState(false);
  const confirmation = useViewConfirmation();
  const { draft, table, error, library, loading } = controller;
  const filterEditor = useFilterEditor(controller, draft?.definition);
  if (!draft) return null;
  const { definition } = draft;

  function close() {
    const leave = () => {
      controller.close();
      onClose();
    };
    if (controller.changed && canManage)
      confirmation.ask({
        title: "Fermer sans enregistrer ?",
        message:
          "Les réglages de ce tableau n’ont pas été enregistrés dans le dossier. Ils seront perdus.",
        confirmLabel: "Fermer sans enregistrer",
        onConfirm: leave,
      });
    else leave();
  }

  function remove() {
    confirmation.ask({
      title: "Supprimer ce tableau ?",
      message: `« ${draft!.name} » sera retiré des tableaux du dossier pour tous ses membres. Les maquettes ne changent pas.`,
      confirmLabel: "Supprimer",
      onConfirm: () => controller.remove(onClose),
    });
  }

  return (
    <section
      aria-label="Tableau de données"
      className="absolute inset-0 z-30 flex min-h-0 flex-col overflow-clip bg-[var(--background-default-grey)]"
    >
      <DataTableHeader
        canManage={canManage}
        controller={controller}
        fileName={fileName}
        selectedCount={selectedElements.length}
        onClose={close}
        onRemove={remove}
        onShowScene={onShowScene}
      />
      <DataTableToolbar
        columnsOpen={columnsOpen}
        controller={controller}
        definition={definition}
        filterEditor={filterEditor}
        selectedCount={selectedElements.length}
        onToggleColumns={() => setColumnsOpen((open) => !open)}
      />
      {error || library.error ? (
        <Alert
          className="mx-4 mt-3"
          description={error ?? library.error ?? ""}
          severity="error"
          small
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {loading ? (
            <p className={styles.placeholder} role="status">
              Lecture des maquettes…
            </p>
          ) : !table ? null : !definition.ifcClasses.length ? (
            <p className={styles.placeholder}>
              Choisissez au moins une catégorie d’éléments.
            </p>
          ) : !table.columns.length ? (
            <div className={styles.placeholder}>
              <p>Ce tableau n’a pas encore de colonne.</p>
              {columnsOpen ? (
                <p>Ajoutez des propriétés depuis le panneau « Colonnes ».</p>
              ) : (
                <Button
                  iconId="fr-icon-layout-column-line"
                  onClick={() => setColumnsOpen(true)}
                >
                  Choisir les colonnes
                </Button>
              )}
            </div>
          ) : !table.totals.count ? (
            <p className={styles.placeholder}>
              Aucun élément ne correspond. Vérifiez les catégories, les
              maquettes et les filtres.
            </p>
          ) : (
            <DataTableGrid
              definition={definition}
              selectedElements={selectedElements}
              table={table}
              onChange={controller.update}
              onFilter={filterEditor.add}
              onSelect={onSelect}
            />
          )}
        </div>
        {columnsOpen ? (
          <DataTableColumns
            controller={controller}
            definition={definition}
            onClose={() => setColumnsOpen(false)}
          />
        ) : null}
      </div>
      {filterEditor.element}
      {confirmation.element}
    </section>
  );
}
