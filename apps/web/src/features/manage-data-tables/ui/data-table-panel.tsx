"use client";

import type { DataTablesController } from "../model/use-data-tables";
import { DataTableEditor } from "./data-table-editor";
import { DataTableList } from "./data-table-list";

export function DataTablePanel({
  controller,
  canManage,
  selectedCount,
}: {
  controller: DataTablesController;
  canManage: boolean;
  selectedCount: number;
}) {
  if (!controller.readyModels.length)
    return (
      <p className="p-4">
        Chargez une maquette IFC pour créer un tableau de données.
      </p>
    );
  const { draft } = controller;
  return draft ? (
    <DataTableEditor
      canManage={canManage}
      controller={controller}
      draft={draft}
      selectedCount={selectedCount}
    />
  ) : (
    <DataTableList controller={controller} />
  );
}
