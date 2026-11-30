"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import Tooltip from "@codegouvfr/react-dsfr/Tooltip";
import { move } from "@dnd-kit/helpers";
import { DragDropProvider } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { useState } from "react";
import {
  dataTableFieldKey,
  type DataTableColumn,
  type DataTableDefinition,
} from "@mnemo/contracts/data-tables";

import {
  moveColumn,
  toggleTotal,
  withColumns,
} from "../model/definition-edits";
import { fieldGroup, fieldLabel, fieldOrigin } from "../model/field-labels";
import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

const maxResults = 150;

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function DataTableColumns({
  controller,
  definition,
  onClose,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const { classes, fields, table, update } = controller;
  const numericIds = new Set(
    table?.columns.filter(({ numeric }) => numeric).map(({ id }) => id),
  );
  const { columns, ifcClasses } = definition;
  const elementCount = classes
    .filter(({ ifcClass }) => ifcClasses.includes(ifcClass))
    .reduce((total, { count }) => total + count, 0);
  const filled = new Map(
    fields.map(({ field, filled }) => [dataTableFieldKey(field), filled]),
  );
  const shown = new Set(columns.map(({ field }) => dataTableFieldKey(field)));
  const words = normalize(search).split(/\s+/).filter(Boolean);
  const candidates = fields
    .filter(({ field }) => !shown.has(dataTableFieldKey(field)))
    .map((item) => ({
      ...item,
      label: fieldLabel(item.field),
      origin: fieldOrigin(item.field),
    }))
    .filter(({ label, origin }) => {
      const text = normalize(`${label} ${origin}`);
      return words.every((word) => text.includes(word));
    })
    .toSorted(
      (left, right) =>
        right.filled - left.filled ||
        left.label.localeCompare(right.label, "fr"),
    );
  const groups = Map.groupBy(candidates.slice(0, maxResults), ({ field }) =>
    fieldGroup(field),
  );

  return (
    <aside aria-labelledby="data-table-columns" className={styles.drawer}>
      <header className={styles.drawerHeader}>
        <h3 className={styles.heading} id="data-table-columns">
          Colonnes
        </h3>
        <Button
          iconId="fr-icon-close-line"
          onClick={onClose}
          priority="tertiary no outline"
          size="small"
          title="Fermer le choix des colonnes"
        />
      </header>
      <div className={styles.drawerBody}>
        <section aria-label="Colonnes affichées">
          <p className={styles.hint}>
            Glissez les colonnes pour changer leur ordre. Σ affiche la somme
            d’une colonne de nombres. Cliquez sur l’en-tête d’une colonne pour
            la trier ; son menu permet aussi de la renommer ou de la regrouper.
          </p>
          {columns.length ? (
            <DragDropProvider
              onDragEnd={(event) => {
                if (!event.canceled) update({ columns: move(columns, event) });
              }}
            >
              <ol className={styles.columnList}>
                {columns.map((column, index) => (
                  <SortableColumn
                    column={column}
                    filled={filled.get(dataTableFieldKey(column.field)) ?? 0}
                    index={index}
                    numeric={numericIds.has(column.id)}
                    summed={definition.totals.includes(column.id)}
                    onToggleSum={() =>
                      update(toggleTotal(definition, column.id))
                    }
                    isFirst={!index}
                    isLast={index === columns.length - 1}
                    key={column.id}
                    onMove={(offset) =>
                      update(moveColumn(definition, column.id, offset))
                    }
                    onRemove={() =>
                      update(
                        withColumns(
                          definition,
                          columns.filter(({ id }) => id !== column.id),
                        ),
                      )
                    }
                  />
                ))}
              </ol>
            </DragDropProvider>
          ) : (
            <p className={styles.hint}>Aucune colonne pour l’instant.</p>
          )}
        </section>
        <section aria-labelledby="data-table-add-column">
          <h4 className={styles.subheading} id="data-table-add-column">
            Ajouter une propriété
          </h4>
          <Input
            className="mb-2"
            hideLabel
            label="Rechercher une propriété"
            nativeInputProps={{
              placeholder: "Rechercher : surface, feu, matériau…",
              type: "search",
              value: search,
              onChange: (event) => setSearch(event.target.value),
            }}
          />
          {!ifcClasses.length ? (
            <p className={styles.hint}>
              Choisissez d’abord une catégorie d’éléments.
            </p>
          ) : !candidates.length ? (
            <p className={styles.hint} role="status">
              Aucune propriété ne correspond.
            </p>
          ) : (
            [...groups].map(([group, items]) => (
              <div className="mb-3" key={group}>
                <p className={styles.groupName}>{group}</p>
                <ul className={styles.fieldList}>
                  {items.map(({ field, filled: count, label, origin }) => (
                    <li key={dataTableFieldKey(field)}>
                      <button
                        className={styles.fieldButton}
                        onClick={() =>
                          update(
                            withColumns(definition, [
                              ...columns,
                              { id: crypto.randomUUID(), field, label },
                            ]),
                          )
                        }
                        aria-label={`Ajouter ${label} (${origin}), renseigné pour ${count.toLocaleString("fr-FR")} éléments sur ${elementCount.toLocaleString("fr-FR")}`}
                        title={`Ajouter ${label} (${origin})`}
                        type="button"
                      >
                        <span
                          aria-hidden="true"
                          className="fr-icon-add-line fr-icon--sm"
                        />
                        <span className={styles.columnName}>
                          {label}
                          {field.set ? <small>{field.set}</small> : null}
                        </span>
                        <small className={styles.fill}>
                          {count.toLocaleString("fr-FR")} /{" "}
                          {elementCount.toLocaleString("fr-FR")}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
          {candidates.length > maxResults ? (
            <p className={styles.hint}>
              {candidates.length - maxResults} autres propriétés : affinez la
              recherche.
            </p>
          ) : null}
        </section>
      </div>
    </aside>
  );
}

/** A column of the table, moved by dragging its handle or with its arrows. */
function SortableColumn({
  column,
  index,
  filled,
  numeric,
  summed,
  isFirst,
  isLast,
  onToggleSum,
  onMove,
  onRemove,
}: {
  column: DataTableColumn;
  index: number;
  filled: number;
  /** Only a column of numbers has a sum. */
  numeric: boolean;
  summed: boolean;
  onToggleSum: () => void;
  isFirst: boolean;
  isLast: boolean;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { ref, handleRef, isDragSource } = useSortable({
    id: column.id,
    index,
  });
  const origin = fieldOrigin(column.field);
  return (
    <li
      className={styles.columnItem}
      data-dragging={isDragSource || undefined}
      ref={ref}
    >
      <button
        aria-label={`Déplacer ${column.label}`}
        className={`ri-draggable fr-icon--sm ${styles.dragHandle}`}
        ref={handleRef}
        title="Glisser pour déplacer, ou Espace puis flèches"
        type="button"
      />
      <span className={styles.columnName}>
        {column.label}
        <small>{filled ? origin : `${origin} · aucune valeur`}</small>
      </span>
      <Tooltip
        kind="hover"
        title={
          !numeric
            ? "Seules les colonnes de nombres ont une somme."
            : summed
              ? "La somme s’affiche sur chaque groupe et sur la ligne Total. Cliquez pour la masquer."
              : "Afficher la somme de cette colonne sur chaque groupe et sur la ligne Total."
        }
      >
        <button
          aria-label={`Somme de ${column.label}`}
          aria-pressed={summed}
          className={styles.sumToggle}
          disabled={!numeric}
          onClick={onToggleSum}
          type="button"
        >
          Σ
        </button>
      </Tooltip>
      {/* The arrows do what the handle does, for those who cannot drag. */}
      <Button
        disabled={isFirst}
        iconId="fr-icon-arrow-up-s-line"
        onClick={() => onMove(-1)}
        priority="tertiary no outline"
        size="small"
        title={`Déplacer ${column.label} vers la gauche`}
      />
      <Button
        disabled={isLast}
        iconId="fr-icon-arrow-down-s-line"
        onClick={() => onMove(1)}
        priority="tertiary no outline"
        size="small"
        title={`Déplacer ${column.label} vers la droite`}
      />
      <Button
        iconId="fr-icon-close-line"
        onClick={onRemove}
        priority="tertiary no outline"
        size="small"
        title={`Retirer ${column.label}`}
      />
    </li>
  );
}
