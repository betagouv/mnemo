"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import { useState } from "react";
import {
  dataTableFieldKey,
  type DataTableColumn,
  type DataTableDefinition,
} from "@mnemo/contracts/data-tables";
import { MultiSelect } from "@/shared/ui/multi-select";

import { fieldLabel, fieldOrigin } from "../model/field-labels";
import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

export function DataTableColumns({
  controller,
  definition,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
}) {
  const { classes, fields, table, update } = controller;
  const { columns } = definition;
  const elementCount = classes
    .filter(({ ifcClass }) => definition.ifcClasses.includes(ifcClass))
    .reduce((total, { count }) => total + count, 0);
  const filledCounts = new Map(
    fields.map(({ field, filled }) => [dataTableFieldKey(field), filled]),
  );

  function choose(keys: string[]) {
    const kept = columns.filter(({ field }) =>
      keys.includes(dataTableFieldKey(field)),
    );
    const known = new Set(columns.map(({ field }) => dataTableFieldKey(field)));
    const added = fields
      .filter(({ field }) => {
        const key = dataTableFieldKey(field);
        return keys.includes(key) && !known.has(key);
      })
      .map(({ field }) => ({
        id: crypto.randomUUID(),
        field,
        label: fieldLabel(field),
      }));
    // A column whose value no element has is not an option: keep it.
    const unavailable = columns.filter(
      ({ field }) => !filledCounts.has(dataTableFieldKey(field)),
    );
    setColumns([...new Set([...kept, ...unavailable, ...added])]);
  }

  function setColumns(next: DataTableColumn[]) {
    const ids = new Set(next.map(({ id }) => id));
    const { showElements, sort, totals } = definition;
    const groupBy = definition.groupBy.filter((id) => ids.has(id));
    const order = new Map(columns.map(({ id }, index) => [id, index]));
    update({
      columns: next.toSorted(
        (left, right) =>
          (order.get(left.id) ?? columns.length) -
          (order.get(right.id) ?? columns.length),
      ),
      groupBy,
      showElements: showElements || !groupBy.length,
      sort: sort && ids.has(sort.columnId) ? sort : null,
      totals: totals.filter((id) => ids.has(id)),
    });
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...columns];
    const [moved] = next.splice(index, 1);
    next.splice(index + offset, 0, moved!);
    update({ columns: next });
  }

  return (
    <div className={styles.section}>
      <MultiSelect
        label="Ajouter ou retirer des propriétés"
        onChange={choose}
        options={fields
          .map(({ field, filled }) => ({
            value: dataTableFieldKey(field),
            label: `${fieldLabel(field)} · ${fieldOrigin(field)}`,
            detail: `${filled.toLocaleString("fr-FR")} / ${elementCount.toLocaleString("fr-FR")}`,
          }))
          .toSorted((left, right) =>
            left.label.localeCompare(right.label, "fr"),
          )}
        placeholder="Rechercher une propriété"
        value={columns.map(({ field }) => dataTableFieldKey(field))}
      />
      {columns.length ? (
        <ol className={styles.columns}>
          {columns.map((column, index) => (
            <ColumnRow
              column={column}
              filled={filledCounts.get(dataTableFieldKey(column.field)) ?? 0}
              key={column.id}
              numeric={
                table?.columns.find(({ id }) => id === column.id)?.numeric ??
                false
              }
              onMoveDown={
                index < columns.length - 1 ? () => move(index, 1) : undefined
              }
              onMoveUp={index ? () => move(index, -1) : undefined}
              onRemove={() =>
                setColumns(columns.filter(({ id }) => id !== column.id))
              }
              onRename={(label) =>
                update({
                  columns: columns.map((item) =>
                    item.id === column.id ? { ...item, label } : item,
                  ),
                })
              }
              onToggleTotal={() =>
                update({
                  totals: definition.totals.includes(column.id)
                    ? definition.totals.filter((id) => id !== column.id)
                    : [...definition.totals, column.id],
                })
              }
              total={definition.totals.includes(column.id)}
            />
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function ColumnRow({
  column,
  filled,
  numeric,
  total,
  onMoveUp,
  onMoveDown,
  onRemove,
  onRename,
  onToggleTotal,
}: {
  column: DataTableColumn;
  filled: number;
  numeric: boolean;
  total: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRemove: () => void;
  onRename: (label: string) => void;
  onToggleTotal: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { label } = column;
  return (
    <li className={styles.column}>
      {editing ? (
        <ColumnName
          label={label}
          onCancel={() => setEditing(false)}
          onRename={(next) => {
            setEditing(false);
            onRename(next);
          }}
        />
      ) : (
        <>
          <span className={styles.columnName}>
            {label}
            <small>
              {filled
                ? fieldOrigin(column.field)
                : `${fieldOrigin(column.field)} · aucune valeur`}
            </small>
          </span>
          {numeric ? (
            <Button
              className={styles.totalToggle}
              nativeButtonProps={{ "aria-pressed": total }}
              onClick={onToggleTotal}
              priority={total ? "secondary" : "tertiary no outline"}
              size="small"
              title={`Totaliser ${label}`}
            >
              Σ
            </Button>
          ) : null}
          <Button
            iconId="fr-icon-arrow-up-s-line"
            disabled={!onMoveUp}
            onClick={onMoveUp}
            priority="tertiary no outline"
            size="small"
            title={`Monter ${label}`}
          />
          <Button
            iconId="fr-icon-arrow-down-s-line"
            disabled={!onMoveDown}
            onClick={onMoveDown}
            priority="tertiary no outline"
            size="small"
            title={`Descendre ${label}`}
          />
          <Button
            iconId="fr-icon-edit-line"
            onClick={() => setEditing(true)}
            priority="tertiary no outline"
            size="small"
            title={`Renommer ${label}`}
          />
          <Button
            iconId="fr-icon-close-line"
            onClick={onRemove}
            priority="tertiary no outline"
            size="small"
            title={`Retirer ${label}`}
          />
        </>
      )}
    </li>
  );
}

function ColumnName({
  label,
  onRename,
  onCancel,
}: {
  label: string;
  onRename: (label: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(label);
  return (
    <form
      className={styles.columnForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onRename(name.trim());
      }}
    >
      <Input
        className="mb-0 flex-1"
        hideLabel
        label={`Nom de la colonne ${label}`}
        nativeInputProps={{
          autoFocus: true,
          maxLength: 160,
          value: name,
          onChange: (event) => setName(event.target.value),
          onKeyDown: (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            onCancel();
          },
        }}
      />
      <Button
        disabled={!name.trim()}
        iconId="fr-icon-check-line"
        priority="tertiary no outline"
        size="small"
        title="Valider le nom"
        type="submit"
      />
    </form>
  );
}
