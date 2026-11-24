"use client";

import Checkbox from "@codegouvfr/react-dsfr/Checkbox";
import { SegmentedControl } from "@codegouvfr/react-dsfr/SegmentedControl";
import Select from "@codegouvfr/react-dsfr/Select";
import type { DataTableDefinition } from "@mnemo/contracts/data-tables";
import { MultiSelect } from "@/shared/ui/multi-select";

import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

const maxGroups = 3;

export function DataTableOrganisation({
  controller,
  definition,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
}) {
  const { update } = controller;
  const { columns, groupBy, showElements, sort } = definition;

  /** Keep the order in which the groups were chosen, outermost first. */
  function group(ids: string[]) {
    const kept = groupBy.filter((id) => ids.includes(id));
    const added = ids.filter((id) => !groupBy.includes(id));
    const next = [...kept, ...added].slice(0, maxGroups);
    // Without groups, hiding the elements would leave an empty table.
    update({ groupBy: next, showElements: showElements || !next.length });
  }

  return (
    <div className={styles.section}>
      <MultiSelect
        label="Regrouper par"
        onChange={group}
        options={columns.map(({ id, label }) => ({ value: id, label }))}
        placeholder="Aucun regroupement"
        showSelectedChips
        value={groupBy}
      />
      {groupBy.length > 1 ? (
        <p className={styles.hint}>
          {groupBy
            .map((id) => columns.find((column) => column.id === id)?.label)
            .join(" › ")}
        </p>
      ) : null}
      {groupBy.length ? (
        <Checkbox
          className="mb-0"
          options={[
            {
              label: "Détailler chaque élément",
              hintText: "Décochez pour n’afficher que la synthèse des groupes.",
              nativeInputProps: {
                checked: showElements,
                onChange: (event) =>
                  update({ showElements: event.target.checked }),
              },
            },
          ]}
          small
        />
      ) : null}
      <Select
        className="mb-0"
        label="Trier par"
        nativeSelectProps={{
          value: sort?.columnId ?? "",
          onChange: (event) =>
            update({
              sort: event.target.value
                ? {
                    columnId: event.target.value,
                    direction: sort?.direction ?? "asc",
                  }
                : null,
            }),
        }}
      >
        <option value="">Ordre de la maquette</option>
        {columns.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </Select>
      {sort ? (
        <SegmentedControl
          hideLegend
          legend="Sens du tri"
          segments={[
            {
              label: "Croissant",
              nativeInputProps: {
                checked: sort.direction === "asc",
                onChange: () => update({ sort: { ...sort, direction: "asc" } }),
              },
            },
            {
              label: "Décroissant",
              nativeInputProps: {
                checked: sort.direction === "desc",
                onChange: () =>
                  update({ sort: { ...sort, direction: "desc" } }),
              },
            },
          ]}
          small
        />
      ) : null}
    </div>
  );
}
