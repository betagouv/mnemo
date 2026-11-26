"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import { useState } from "react";
import {
  dataTableFieldKey,
  type DataTableDefinition,
} from "@mnemo/contracts/data-tables";

import { moveColumn, withColumns } from "../model/definition-edits";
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
  const { classes, fields, update } = controller;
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
            Cliquez sur l’en-tête d’une colonne pour la trier ; son menu permet
            de la renommer, de la regrouper ou de la totaliser.
          </p>
          {columns.length ? (
            <ol className={styles.columnList}>
              {columns.map((column, index) => {
                const count = filled.get(dataTableFieldKey(column.field)) ?? 0;
                return (
                  <li className={styles.columnItem} key={column.id}>
                    <span className={styles.columnName}>
                      {column.label}
                      <small>
                        {count
                          ? fieldOrigin(column.field)
                          : `${fieldOrigin(column.field)} · aucune valeur`}
                      </small>
                    </span>
                    <Button
                      disabled={!index}
                      iconId="fr-icon-arrow-up-s-line"
                      onClick={() =>
                        update(moveColumn(definition, column.id, -1))
                      }
                      priority="tertiary no outline"
                      size="small"
                      title={`Déplacer ${column.label} vers la gauche`}
                    />
                    <Button
                      disabled={index === columns.length - 1}
                      iconId="fr-icon-arrow-down-s-line"
                      onClick={() =>
                        update(moveColumn(definition, column.id, 1))
                      }
                      priority="tertiary no outline"
                      size="small"
                      title={`Déplacer ${column.label} vers la droite`}
                    />
                    <Button
                      iconId="fr-icon-close-line"
                      onClick={() =>
                        update(
                          withColumns(
                            definition,
                            columns.filter(({ id }) => id !== column.id),
                          ),
                        )
                      }
                      priority="tertiary no outline"
                      size="small"
                      title={`Retirer ${column.label}`}
                    />
                  </li>
                );
              })}
            </ol>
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
