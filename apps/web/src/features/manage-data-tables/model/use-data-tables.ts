"use client";

import { useEffect, useMemo, useState } from "react";
import {
  dataTableFieldKey,
  type DataTableDefinition,
  type DataTableField,
  type SavedDataTable,
} from "@mnemo/contracts/data-tables";
import type {
  ElementReference,
  ElementTable,
  IfcViewerSnapshot,
} from "@mnemo/ifc-viewer-adapter";

import {
  buildDataTable,
  dataTableFields,
  readableDefinition,
} from "./data-table";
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

type ReadElements = { fields: DataTableField[]; elements: ElementTable };

/** The same text for the same fields, whatever their order in the table. */
function fieldsKeyOf(definition: DataTableDefinition) {
  return JSON.stringify(
    dataTableFields(definition)
      .map((field) => ({ key: dataTableFieldKey(field), field }))
      .toSorted((left, right) => (left.key < right.key ? -1 : 1))
      .map(({ field }) => field),
  );
}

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
  /** The panel is open. Nothing is read from the models while no table needs it. */
  active: boolean;
}) {
  const library = useSavedDataTables(projectId, initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The open table covers the scene; it can be set aside to look at the model. */
  const [shown, setShown] = useState(false);
  // Frozen when the scope is chosen: clicking a row changes the scene selection.
  const [selection, setSelection] = useState<
    readonly ElementReference[] | null
  >(null);
  const [read, setRead] = useState<ReadElements | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readyModels = useMemo(
    () => snapshot.models.filter((model) => model.phase === "ready"),
    [snapshot.models],
  );
  // Snapshots change on every scene event; the elements only with the loaded models.
  const readyKey =
    active || draft ? readyModels.map((model) => model.assetId).join(" ") : "";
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
  // Filters, sorting, groups and names apply to the elements already read.
  const fieldsKey = definition ? fieldsKeyOf(definition) : null;

  useEffect(() => {
    const viewer = getViewer();
    if (!ifcClasses || fieldsKey === null || !viewer || !readyKey) return;
    let stale = false;
    const fields = JSON.parse(fieldsKey) as DataTableField[];
    viewer.elementTables
      .read({ ifcClasses, assetIds, elements: selection ?? undefined }, fields)
      .then((elements) => {
        if (stale) return;
        setRead({ fields, elements });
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
  }, [getViewer, readyKey, ifcClasses, assetIds, fieldsKey, selection]);

  const storeys = useMemo(
    () => (readyKey ? (getViewer()?.elementTables.storeys() ?? []) : []),
    [getViewer, readyKey],
  );
  const title = draft?.name ?? "";
  const table = useMemo(
    () =>
      read && definition
        ? buildDataTable({
            title,
            storeys,
            definition: readableDefinition(definition, read.fields),
            ...read,
          })
        : null,
    [read, definition, storeys, title],
  );

  /** Distinct values of a field, to suggest in a filter. */
  function valuesOf(field: DataTableField) {
    if (!read) return [];
    const key = dataTableFieldKey(field);
    const index = read.fields.findIndex(
      (item) => dataTableFieldKey(item) === key,
    );
    if (index < 0) return [];
    const values = read.elements.rows.map((row) =>
      formatValue(row.values[index]!),
    );
    return [...new Set(values)].filter(Boolean).slice(0, maxSuggestions);
  }

  function start(next: Draft) {
    setRead(null);
    setError(null);
    setSelection(null);
    setDraft(next);
    setShown(true);
  }

  function setScope(scope: DataTableScope) {
    setSelection(scope === "selection" ? snapshot.selectedElements : null);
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

  function rename(name: string) {
    setDraft((current) => current && { ...current, name });
  }

  /** A copy keeps the current settings under a new name. */
  function save(asCopy = false) {
    if (!draft) return;
    library.save(
      {
        target: asCopy ? null : draft.saved,
        name: asCopy ? `${draft.name} (copie)`.slice(0, 160) : draft.name,
        definition: draft.definition,
      },
      (saved) =>
        setDraft({ name: saved.name, definition: saved.definition, saved }),
    );
  }

  return {
    library,
    draft,
    changed:
      draft !== null &&
      (draft.name !== draft.saved?.name ||
        JSON.stringify(draft.definition) !==
          JSON.stringify(draft.saved.definition)),
    shown: draft !== null && shown,
    show: () => setShown(true),
    hide: () => setShown(false),
    /** The table waits for its first read. */
    loading: draft !== null && !read && !error,
    classes,
    fields,
    readyModels,
    models: snapshot.models,
    table,
    error,
    /** Null reads every element. */
    selection,
    setScope,
    valuesOf,
    create,
    open,
    update,
    rename,
    save,
    remove: (onRemoved?: () => void) => {
      if (draft?.saved)
        library.remove(draft.saved, () => {
          setDraft(null);
          onRemoved?.();
        });
    },
    close: () => setDraft(null),
  };
}

export type DataTablesController = ReturnType<typeof useDataTables>;
