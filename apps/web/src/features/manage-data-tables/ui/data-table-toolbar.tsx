"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import { SegmentedControl } from "@codegouvfr/react-dsfr/SegmentedControl";
import type { DataTableDefinition } from "@mnemo/contracts/data-tables";
import { ifcClassLabel } from "@/entities/ifc-element";
import type { ReactNode } from "react";
import { MultiSelect } from "@/shared/ui/multi-select";

import { maxGroups, withGroups } from "../model/definition-edits";
import type { DataTablesController } from "../model/use-data-tables";
import { DataTableFilters, type FilterEditor } from "./data-table-filters";
import styles from "./data-table.module.css";

export function DataTableToolbar({
  controller,
  definition,
  selectedCount,
  columnsOpen,
  filterEditor,
  onToggleColumns,
}: {
  controller: DataTablesController;
  definition: DataTableDefinition;
  selectedCount: number;
  columnsOpen: boolean;
  filterEditor: FilterEditor;
  onToggleColumns: () => void;
}) {
  const { classes, models, readyModels, selection, update } = controller;
  const { ifcClasses, assetIds, columns, groupBy, showElements } = definition;
  // A choice missing from the loaded models stays an option: the picker would drop it.
  const counts = new Map(classes.map((item) => [item.ifcClass, item.count]));
  const classOptions = [...new Set([...counts.keys(), ...ifcClasses])];
  const readyNames = new Map(
    readyModels.map((model) => [model.assetId, model.fileName]),
  );
  const unavailable = (assetIds ?? []).filter((id) => !readyNames.has(id));
  const modelOptions = [
    ...[...readyNames].map(([value, label]) => ({ value, label })),
    ...unavailable.map((value, index) => ({
      value,
      label:
        models.find((model) => model.assetId === value)?.fileName ??
        `Maquette indisponible ${index + 1}`,
      detail: "Non chargée",
    })),
  ];

  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarControls}>
        <div className={styles.picker}>
          <MultiSelect
            label="Catégories d’éléments"
            onChange={(next) => update({ ifcClasses: next })}
            options={classOptions.map((ifcClass) => ({
              value: ifcClass,
              label: ifcClassLabel(ifcClass, { withIfcName: true }),
              detail: (counts.get(ifcClass) ?? 0).toLocaleString("fr-FR"),
            }))}
            placeholder="Choisir une catégorie"
            value={ifcClasses}
          />
        </div>
        {modelOptions.length > 1 || assetIds ? (
          <div className={styles.picker}>
            <MultiSelect
              label="Maquettes"
              onChange={(ids) => update({ assetIds: ids.length ? ids : null })}
              options={modelOptions}
              placeholder="Toutes les maquettes"
              value={assetIds ?? []}
            />
          </div>
        ) : null}
        <Field label="Éléments">
          <SegmentedControl
            hideLegend
            legend="Éléments"
            segments={[
              {
                label: "Tous",
                nativeInputProps: {
                  checked: !selection,
                  onChange: () => controller.setScope("all"),
                },
              },
              {
                label: `Sélection 3D (${selection?.length ?? selectedCount})`,
                nativeInputProps: {
                  checked: selection !== null,
                  disabled: !selection && !selectedCount,
                  title: selectedCount
                    ? undefined
                    : "Sélectionnez des éléments dans la maquette pour les lister seuls.",
                  onChange: () => controller.setScope("selection"),
                },
              },
            ]}
          />
        </Field>
        <div className={styles.picker}>
          <MultiSelect
            label={`Regrouper par (${maxGroups} au plus)`}
            onChange={(ids) => update(withGroups(definition, ids))}
            options={columns.map(({ id, label }) => ({ value: id, label }))}
            placeholder="Aucun regroupement"
            value={groupBy}
          />
        </div>
        {groupBy.length ? (
          <Field label="Affichage">
            <SegmentedControl
              hideLegend
              legend="Affichage des groupes"
              segments={[
                {
                  label: "Détail",
                  nativeInputProps: {
                    checked: showElements,
                    title: "Chaque élément sous son groupe",
                    onChange: () => update({ showElements: true }),
                  },
                },
                {
                  label: "Synthèse",
                  nativeInputProps: {
                    checked: !showElements,
                    title:
                      "Seulement les groupes, leurs comptes et leurs sommes",
                    onChange: () => update({ showElements: false }),
                  },
                },
              ]}
            />
          </Field>
        ) : null}
        <Button
          className={`ml-auto ${styles.columnsButton}`}
          iconId="fr-icon-layout-column-line"
          nativeButtonProps={{ "aria-expanded": columnsOpen }}
          onClick={onToggleColumns}
          priority={columnsOpen ? "primary" : "secondary"}
        >
          {`Colonnes (${columns.length})`}
        </Button>
      </div>
      <DataTableFilters editor={filterEditor} />
    </div>
  );
}

/** A label above a control, aligned with the labels of the pickers. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <span aria-hidden="true" className={`fr-label ${styles.fieldLabel}`}>
        {label}
      </span>
      {children}
    </div>
  );
}
