"use client";

import { useEffect, useMemo, useState } from "react";
import {
  dataTableFieldKey,
  type DataTableDefinition,
  type DataTableField,
  type SavedDataTable,
} from "@mnemo/contracts/data-tables";
import type {
  ElementTable,
  IfcViewerSnapshot,
} from "@mnemo/ifc-viewer-adapter";

import { buildDataTable, dataTableFields } from "./data-table";
import {
  createDefinition,
  type DataTableTemplate,
} from "./data-table-templates";
import { formatValue } from "./format-value";
import { useSavedDataTables } from "./use-saved-data-tables";
import type { DataTableViewer } from "./viewer-target";

type Draft = {
  name: string;
  definition: DataTableDefinition;
  saved: SavedDataTable | null;
};

/** The whole models, or only the elements selected in the scene. Never saved. */
export type DataTableScope = "all" | "selection";

const maxSuggestions = 200;

type Computed = { definition: DataTableDefinition; elements: ElementTable };

export function useDataTables({
  getViewer,
  projectId,
  initial,
  snapshot,
  active,
}: {
  getViewer: () => DataTableViewer | null;
  projectId: string;
  initial: SavedDataTable[];
  snapshot: Pick<IfcViewerSnapshot, "models" | "selectedElements">;
  /** Nothing is read from the models while the tool is closed. */
  active: boolean;
}) {
  const library = useSavedDataTables(projectId, initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [scope, setScope] = useState<DataTableScope>("all");
  const [computed, setComputed] = useState<Computed | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readyModels = useMemo(
    () => snapshot.models.filter((model) => model.phase === "ready"),
    [snapshot.models],
  );
  // Snapshots change on every scene event; the elements only with the loaded models.
  const readyKey = active
    ? readyModels.map((model) => model.assetId).join(" ")
    : "";
  const definition = draft?.definition ?? null;
  const ifcClasses = definition?.ifcClasses;
  const assetIds = definition?.assetIds ?? null;

  const classes = useMemo(
    () =>
      readyKey
        ? (getViewer()?.elementTables.classes(assetIds) ?? []).toSorted(
            (left, right) => right.count - left.count,
          )
        : [],
    [getViewer, readyKey, assetIds],
  );
  const fields = useMemo(
    () =>
      readyKey && ifcClasses
        ? (getViewer()?.elementTables.fields({ ifcClasses, assetIds }) ?? [])
        : [],
    [getViewer, readyKey, ifcClasses, assetIds],
  );
  const selection = scope === "selection" ? snapshot.selectedElements : null;
  const selectionKey = selection
    ?.map(({ assetId, expressId }) => `${assetId}:${expressId}`)
    .join(" ");

  useEffect(() => {
    const viewer = getViewer();
    if (!definition || !viewer || !readyKey) return;
    let stale = false;
    const elements = selectionKey
      ?.split(" ")
      .filter(Boolean)
      .map((key) => {
        const [assetId, expressId] = key.split(":");
        return { assetId: assetId!, expressId: Number(expressId) };
      });
    viewer.elementTables
      .read(
        {
          ifcClasses: definition.ifcClasses,
          assetIds: definition.assetIds,
          elements,
        },
        dataTableFields(definition),
      )
      .then((read) => {
        if (stale) return;
        setComputed({ definition, elements: read });
        setError(null);
      })
      .catch((cause: unknown) => {
        if (stale) return;
        console.error("Data table failed", cause);
        setError("Le tableau n’a pas pu être calculé. Réessayez.");
      });
    return () => {
      stale = true;
    };
  }, [getViewer, readyKey, definition, selectionKey]);

  const storeys = useMemo(
    () => [
      ...new Set(
        readyModels
          .flatMap((model) => model.catalog?.storeys ?? [])
          .toSorted(
            (left, right) => (left.elevation ?? 0) - (right.elevation ?? 0),
          )
          .map((storey) => storey.name),
      ),
    ],
    [readyModels],
  );
  const title = draft?.name ?? "";
  const table = useMemo(
    () => (computed ? buildDataTable({ title, storeys, ...computed }) : null),
    [computed, storeys, title],
  );

  /** Distinct values of a field, to suggest in a filter. */
  function valuesOf(field: DataTableField) {
    if (!computed) return [];
    const key = dataTableFieldKey(field);
    const index = dataTableFields(computed.definition).findIndex(
      (item) => dataTableFieldKey(item) === key,
    );
    if (index < 0) return [];
    const values = computed.elements.rows.map((row) =>
      formatValue(row.values[index]!),
    );
    return [...new Set(values)].filter(Boolean).slice(0, maxSuggestions);
  }

  function start(next: Draft) {
    setComputed(null);
    setError(null);
    setScope("all");
    setDraft(next);
  }

  function create(template: DataTableTemplate | null) {
    const available = template
      ? (getViewer()?.elementTables.fields({
          ifcClasses: template.ifcClasses,
          assetIds: null,
        }) ?? [])
      : [];
    start({
      name: template?.name ?? "Nouveau tableau",
      definition: createDefinition(template, available),
      saved: null,
    });
  }

  function open(saved: SavedDataTable) {
    start({ name: saved.name, definition: saved.definition, saved });
  }

  function update(changes: Partial<DataTableDefinition>) {
    setDraft(
      (current) =>
        current && {
          ...current,
          definition: { ...current.definition, ...changes },
        },
    );
  }

  function save(name: string, asCopy: boolean, onSaved: () => void) {
    if (!draft) return;
    library.save(
      {
        target: asCopy ? null : draft.saved,
        name,
        definition: draft.definition,
      },
      (saved) => {
        setDraft({ name: saved.name, definition: saved.definition, saved });
        onSaved();
      },
    );
  }

  return {
    library,
    draft,
    changed:
      draft !== null &&
      JSON.stringify(draft.definition) !==
        JSON.stringify(draft.saved?.definition),
    classes,
    fields,
    readyModels,
    table: draft ? table : null,
    error,
    scope,
    setScope,
    valuesOf,
    create,
    open,
    update,
    save,
    remove: () => {
      if (draft?.saved) library.remove(draft.saved, () => setDraft(null));
    },
    close: () => setDraft(null),
  };
}

export type DataTablesController = ReturnType<typeof useDataTables>;
