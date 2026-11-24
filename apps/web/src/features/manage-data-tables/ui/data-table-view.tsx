"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import Button from "@codegouvfr/react-dsfr/Button";
import dynamic from "next/dynamic";
import type { ElementReference } from "@mnemo/ifc-viewer-adapter";

import type { DataTable } from "../model/data-table";
import type { DataTablesController } from "../model/use-data-tables";
import { DataTableExport } from "./data-table-export";
import styles from "./data-table.module.css";

/** The grid is heavy and the viewer opens without it. */
const DataTableGrid = dynamic(() =>
  import("./data-table-grid").then((module) => module.DataTableGrid),
);

export function DataTableView({
  controller,
  fileName,
  selectedElements,
  onSelect,
  onShowSelection,
  onClose,
}: {
  controller: DataTablesController;
  /** Suggested name of the exported file, without extension. */
  fileName: string;
  selectedElements: readonly ElementReference[];
  onSelect: (element: ElementReference) => void;
  onShowSelection: () => void;
  onClose: () => void;
}) {
  const { draft, table, error } = controller;
  return (
    <section
      aria-label="Tableau de données"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-[var(--background-default-grey)]"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default-grey)] px-4 py-3">
        <div>
          <h2 className="mb-0 text-base">{draft?.name}</h2>
          <span
            className="text-xs text-[var(--text-mention-grey)]"
            role="status"
          >
            {table ? countLabel(table.totals.count) : "Calcul du tableau…"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!selectedElements.length}
            iconId="fr-icon-focus-3-line"
            onClick={onShowSelection}
            priority="tertiary no outline"
            size="small"
          >
            Voir en 3D
          </Button>
          <Button onClick={onClose} priority="secondary" size="small">
            Fermer
          </Button>
        </div>
      </header>
      {error ? (
        <Alert className="m-4" description={error} severity="error" small />
      ) : null}
      {table ? (
        <DataTableContent
          onSelect={onSelect}
          selectedElements={selectedElements}
          table={table}
        />
      ) : (
        <div className="flex-1" />
      )}
      {table ? (
        <DataTableExport fileName={fileName} key={fileName} table={table} />
      ) : null}
    </section>
  );
}

function countLabel(count: number) {
  return `${count.toLocaleString("fr-FR")} élément${count > 1 ? "s" : ""}`;
}

function DataTableContent({
  table,
  selectedElements,
  onSelect,
}: {
  table: DataTable;
  selectedElements: readonly ElementReference[];
  onSelect: (element: ElementReference) => void;
}) {
  if (!table.columns.length)
    return (
      <p className={`${styles.placeholder} flex-1`}>
        Choisissez une catégorie, puis les propriétés à afficher.
      </p>
    );
  if (!table.totals.count)
    return (
      <p className={`${styles.placeholder} flex-1`}>
        Aucun élément ne correspond. Vérifiez les catégories, les maquettes et
        les filtres.
      </p>
    );
  return (
    <DataTableGrid
      onSelect={onSelect}
      selectedElements={selectedElements}
      table={table}
    />
  );
}
