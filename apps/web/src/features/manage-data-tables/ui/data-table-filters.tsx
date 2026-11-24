"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import Select from "@codegouvfr/react-dsfr/Select";
import { useId } from "react";
import {
  dataTableFieldKey,
  type DataTableDefinition,
  type DataTableField,
  type DataTableFilter,
  type DataTableFilterOperator,
} from "@mnemo/contracts/data-tables";

import { fieldLabel, fieldOrigin } from "../model/field-labels";
import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

const operators: { value: DataTableFilterOperator; label: string }[] = [
  { value: "equals", label: "est égal à" },
  { value: "notEquals", label: "est différent de" },
  { value: "contains", label: "contient" },
  { value: "greaterThan", label: "est supérieur à" },
  { value: "lessThan", label: "est inférieur à" },
  { value: "empty", label: "est vide" },
  { value: "notEmpty", label: "n’est pas vide" },
];
const withoutValue = new Set<DataTableFilterOperator>(["empty", "notEmpty"]);

export function DataTableFilters({
  controller,
  definition,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
}) {
  const { fields, update, valuesOf } = controller;
  const { columns, filters } = definition;
  const columnKeys = new Set(
    columns.map(({ field }) => dataTableFieldKey(field)),
  );
  const options = [
    ...columns.map(({ field, label }) => ({ field, label })),
    ...fields
      .filter(({ field }) => !columnKeys.has(dataTableFieldKey(field)))
      .map(({ field }) => ({
        field,
        label: `${fieldLabel(field)} · ${fieldOrigin(field)}`,
      }))
      .toSorted((left, right) => left.label.localeCompare(right.label, "fr")),
  ];
  const firstField = options[0]?.field;
  return (
    <div className={styles.section}>
      {filters.map((filter) => (
        <FilterRow
          filter={filter}
          key={filter.id}
          onChange={(changes) =>
            update({
              filters: filters.map((item) =>
                item.id === filter.id ? { ...item, ...changes } : item,
              ),
            })
          }
          onRemove={() =>
            update({ filters: filters.filter(({ id }) => id !== filter.id) })
          }
          options={options}
          suggestions={valuesOf(filter.field)}
        />
      ))}
      <Button
        disabled={!firstField}
        iconId="fr-icon-add-line"
        onClick={() => {
          if (firstField)
            update({
              filters: [
                ...filters,
                {
                  id: crypto.randomUUID(),
                  field: firstField,
                  operator: "contains",
                  value: "",
                },
              ],
            });
        }}
        priority="tertiary"
        size="small"
      >
        Ajouter un filtre
      </Button>
    </div>
  );
}

function FilterRow({
  filter,
  options,
  suggestions,
  onChange,
  onRemove,
}: {
  filter: DataTableFilter;
  options: { field: DataTableField; label: string }[];
  suggestions: string[];
  onChange: (changes: Partial<DataTableFilter>) => void;
  onRemove: () => void;
}) {
  const suggestionsId = useId();
  const key = dataTableFieldKey(filter.field);
  const isKnown = options.some(({ field }) => dataTableFieldKey(field) === key);
  return (
    <fieldset className={styles.filter}>
      <legend className="fr-sr-only">Filtre du tableau</legend>
      <div className={styles.filterField}>
        <Select
          className="mb-0"
          label="Propriété"
          nativeSelectProps={{
            value: key,
            onChange: (event) => {
              const option = options.find(
                ({ field }) => dataTableFieldKey(field) === event.target.value,
              );
              if (option) onChange({ field: option.field });
            },
          }}
        >
          {isKnown ? null : (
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
        <Button
          iconId="fr-icon-delete-line"
          onClick={onRemove}
          priority="tertiary no outline"
          size="small"
          title="Supprimer le filtre"
        />
      </div>
      <Select
        className="mb-0"
        label="Condition"
        nativeSelectProps={{
          value: filter.operator,
          onChange: (event) =>
            onChange({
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
      {withoutValue.has(filter.operator) ? null : (
        <>
          <Input
            className="mb-0"
            label="Valeur"
            nativeInputProps={{
              list: suggestionsId,
              maxLength: 512,
              value: filter.value,
              onChange: (event) => onChange({ value: event.target.value }),
            }}
          />
          <datalist id={suggestionsId}>
            {suggestions.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
        </>
      )}
    </fieldset>
  );
}
