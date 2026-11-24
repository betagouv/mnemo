"use client";

import { useState, useTransition } from "react";
import type {
  DataTableDefinition,
  SavedDataTable,
} from "@mnemo/contracts/data-tables";
import { deleteDataTable, saveDataTable } from "@/server/data-tables/actions";

export function useSavedDataTables(
  projectId: string,
  initial: SavedDataTable[],
) {
  const [tables, setTables] = useState(initial);
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function save(
    input: {
      target: SavedDataTable | null;
      name: string;
      definition: DataTableDefinition;
    },
    onSaved: (table: SavedDataTable) => void,
  ) {
    startTransition(async () => {
      setError(null);
      try {
        const { target, name, definition } = input;
        const result = await saveDataTable({
          projectId,
          target: target
            ? { id: target.id, version: target.version }
            : undefined,
          name,
          definition,
        });
        if (!result.table) {
          setError(result.error);
          return;
        }
        const saved = result.table;
        setTables((current) => [
          saved,
          ...current.filter((table) => table.id !== saved.id),
        ]);
        onSaved(saved);
      } catch {
        setError("Enregistrement impossible. Vérifiez votre connexion.");
      }
    });
  }

  function remove({ id, version }: SavedDataTable, onRemoved: () => void) {
    startTransition(async () => {
      setError(null);
      try {
        const result = await deleteDataTable({ projectId, id, version });
        if (result.error) {
          setError(result.error);
          return;
        }
        setTables((current) => current.filter((table) => table.id !== id));
        onRemoved();
      } catch {
        setError("Suppression impossible. Vérifiez votre connexion.");
      }
    });
  }

  return { tables, busy, error, save, remove };
}
