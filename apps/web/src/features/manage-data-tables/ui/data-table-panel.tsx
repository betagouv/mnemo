"use client";

import type { DataTablesController } from "../model/use-data-tables";
import { DataTableList } from "./data-table-list";
import styles from "./data-table.module.css";

export function DataTablePanel({
  controller,
  onShow,
}: {
  controller: DataTablesController;
  /** A table was opened or brought back: it takes the place of the panel. */
  onShow: () => void;
}) {
  const { readyModels, models } = controller;
  if (!readyModels.length)
    return (
      <p className={`${styles.hint} p-4`} role="status">
        {models.some(({ phase }) => phase !== "ready" && phase !== "error")
          ? "Chargement de la maquette… Les tableaux seront disponibles ensuite."
          : "Ajoutez une maquette IFC au dossier pour en tirer des tableaux."}
      </p>
    );
  return <DataTableList controller={controller} onShow={onShow} />;
}
