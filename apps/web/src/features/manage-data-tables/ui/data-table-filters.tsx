"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import { createModal } from "@codegouvfr/react-dsfr/Modal";
import Select from "@codegouvfr/react-dsfr/Select";
import Tag from "@codegouvfr/react-dsfr/Tag";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  dataTableFieldKey,
  type DataTableDefinition,
  type DataTableField,
  type DataTableFilter,
  type DataTableFilterOperator,
} from "@mnemo/contracts/data-tables";

import { distinctLabels } from "../model/data-table";
import { fieldLabel, fieldOrigin } from "../model/field-labels";
import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

const filterModal = createModal({
  id: "data-table-filter",
  isOpenedByDefault: false,
});

const operators: {
  value: DataTableFilterOperator;
  label: string;
  short: string;
}[] = [
  { value: "contains", label: "contient", short: "contient" },
  { value: "equals", label: "est égal à", short: "=" },
  { value: "notEquals", label: "est différent de", short: "≠" },
  { value: "greaterThan", label: "est supérieur à", short: ">" },
  { value: "lessThan", label: "est inférieur à", short: "<" },
  { value: "notEmpty", label: "est renseigné", short: "est renseigné" },
  { value: "empty", label: "n’est pas renseigné", short: "non renseigné" },
];
const withoutValue = new Set<DataTableFilterOperator>(["empty", "notEmpty"]);

type Option = { field: DataTableField; label: string };

export function DataTableFilters({
  controller,
  definition,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
}) {
  const { fields, update } = controller;
  const { columns, filters } = definition;
  const [editing, setEditing] = useState<DataTableFilter | null>(null);
  const labels = distinctLabels(columns);
  const columnKeys = new Set(
    columns.map(({ field }) => dataTableFieldKey(field)),
  );
  const options: Option[] = [
    ...columns.map(({ field }, index) => ({ field, label: labels[index]! })),
    ...fields
      .filter(({ field }) => !columnKeys.has(dataTableFieldKey(field)))
      .map(({ field }) => ({
        field,
        label: `${fieldLabel(field)} · ${fieldOrigin(field)}`,
      }))
      .toSorted((left, right) => left.label.localeCompare(right.label, "fr")),
  ];
  const labelOf = (field: DataTableField) => {
    const index = columns.findIndex(
      (column) => dataTableFieldKey(column.field) === dataTableFieldKey(field),
    );
    return index < 0 ? fieldLabel(field) : labels[index]!;
  };

  function edit(filter: DataTableFilter | null) {
    const first = options[0];
    if (!filter && !first) return;
    setEditing(
      filter ?? {
        id: crypto.randomUUID(),
        field: first!.field,
        operator: "contains",
        value: "",
      },
    );
    filterModal.open();
  }

  function apply(filter: DataTableFilter) {
    const exists = filters.some(({ id }) => id === filter.id);
    update({
      filters: exists
        ? filters.map((item) => (item.id === filter.id ? filter : item))
        : [...filters, filter],
    });
  }

  return (
    <div className={styles.filters}>
      <span className={styles.filtersLabel}>Filtres</span>
      {filters.length ? (
        <ul className={styles.filterTags}>
          {filters.map((filter) => {
            const text = filterText(filter, labelOf(filter.field));
            return (
              <li key={filter.id}>
                <Tag
                  nativeButtonProps={{ title: `Modifier le filtre ${text}` }}
                  onClick={() => edit(filter)}
                  small
                >
                  {text}
                </Tag>
                <Button
                  iconId="fr-icon-close-line"
                  onClick={() =>
                    update({
                      filters: filters.filter(({ id }) => id !== filter.id),
                    })
                  }
                  priority="tertiary no outline"
                  size="small"
                  title={`Retirer le filtre ${text}`}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <span className={styles.filtersEmpty}>
          Aucun filtre : tous les éléments sont listés.
        </span>
      )}
      <Button
        disabled={!options.length}
        iconId="fr-icon-add-line"
        onClick={() => edit(null)}
        priority="tertiary no outline"
        size="small"
      >
        Ajouter un filtre
      </Button>
      {typeof document === "undefined"
        ? null
        : createPortal(
            <FilterDialog
              filter={editing}
              isNew={!filters.some(({ id }) => id === editing?.id)}
              options={options}
              suggestions={editing ? controller.valuesOf(editing.field) : []}
              onApply={apply}
              onChange={setEditing}
            />,
            document.body,
          )}
    </div>
  );
}

function filterText(filter: DataTableFilter, label: string) {
  const operator = operators.find(({ value }) => value === filter.operator);
  return withoutValue.has(filter.operator)
    ? `${label} ${operator?.short}`
    : `${label} ${operator?.short} « ${filter.value} »`;
}

function FilterDialog({
  filter,
  isNew,
  options,
  suggestions,
  onChange,
  onApply,
}: {
  filter: DataTableFilter | null;
  isNew: boolean;
  options: Option[];
  suggestions: string[];
  onChange: (filter: DataTableFilter) => void;
  onApply: (filter: DataTableFilter) => void;
}) {
  const suggestionsId = useId();
  const key = filter ? dataTableFieldKey(filter.field) : "";
  const needsValue = filter ? !withoutValue.has(filter.operator) : false;
  const complete = filter && (!needsValue || filter.value.trim());
  return (
    <filterModal.Component
      buttons={[
        { children: "Annuler", priority: "secondary", doClosesModal: true },
        {
          children: isNew ? "Ajouter le filtre" : "Appliquer",
          disabled: !complete,
          doClosesModal: true,
          onClick: () => {
            if (filter && complete)
              onApply({ ...filter, value: filter.value.trim() });
          },
        },
      ]}
      size="small"
      title={isNew ? "Ajouter un filtre" : "Modifier le filtre"}
      titleAs="h2"
    >
      {filter ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!complete) return;
            onApply({ ...filter, value: filter.value.trim() });
            filterModal.close();
          }}
        >
          <Select
            label="Propriété"
            nativeSelectProps={{
              value: key,
              onChange: (event) => {
                const option = options.find(
                  ({ field }) =>
                    dataTableFieldKey(field) === event.target.value,
                );
                if (option) onChange({ ...filter, field: option.field });
              },
            }}
          >
            {options.some(
              ({ field }) => dataTableFieldKey(field) === key,
            ) ? null : (
              <option value={key}>{fieldLabel(filter.field)}</option>
            )}
            {options.map(({ field, label }) => (
              <option
                key={dataTableFieldKey(field)}
                value={dataTableFieldKey(field)}
              >
                {label}
              </option>
            ))}
          </Select>
          <Select
            label="Condition"
            nativeSelectProps={{
              value: filter.operator,
              onChange: (event) =>
                onChange({
                  ...filter,
                  operator: event.target.value as DataTableFilterOperator,
                }),
            }}
          >
            {operators.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          {needsValue ? (
            <>
              <Input
                hintText="Choisissez une valeur proposée ou saisissez-la. Les nombres s’écrivent avec une virgule."
                label="Valeur"
                nativeInputProps={{
                  list: suggestionsId,
                  maxLength: 512,
                  value: filter.value,
                  onChange: (event) =>
                    onChange({ ...filter, value: event.target.value }),
                }}
              />
              <datalist id={suggestionsId}>
                {suggestions.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </>
          ) : null}
          <button className="fr-sr-only" type="submit">
            Valider
          </button>
        </form>
      ) : null}
    </filterModal.Component>
  );
}
