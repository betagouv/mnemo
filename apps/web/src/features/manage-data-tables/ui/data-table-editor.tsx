"use client";

import Accordion from "@codegouvfr/react-dsfr/Accordion";
import Button from "@codegouvfr/react-dsfr/Button";
import { SegmentedControl } from "@codegouvfr/react-dsfr/SegmentedControl";
import { ifcClassLabel } from "@/entities/ifc-element";
import { MultiSelect } from "@/shared/ui/multi-select";

import type { DataTablesController } from "../model/use-data-tables";
import { DataTableColumns } from "./data-table-columns";
import { DataTableFilters } from "./data-table-filters";
import { DataTableOrganisation } from "./data-table-organisation";
import { DataTableSaveActions } from "./data-table-save-actions";
import styles from "./data-table.module.css";

export type DataTableDraft = NonNullable<DataTablesController["draft"]>;

export function DataTableEditor({
  controller,
  draft,
  canManage,
  selectedCount,
}: {
  controller: DataTablesController;
  draft: DataTableDraft;
  canManage: boolean;
  selectedCount: number;
}) {
  const { definition } = draft;
  function leave() {
    if (
      !controller.changed ||
      !canManage ||
      window.confirm("Abandonner les modifications non enregistrées ?")
    )
      controller.close();
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        <Button
          className="mb-2"
          iconId="fr-icon-arrow-left-line"
          onClick={leave}
          priority="tertiary no outline"
          size="small"
        >
          Tous les tableaux
        </Button>
        <Accordion defaultExpanded label="Quoi exporter ?">
          <div className={styles.section}>
            <ElementPicker controller={controller} definition={definition} />
            <SegmentedControl
              legend="Éléments"
              segments={[
                {
                  label: "Tous",
                  nativeInputProps: {
                    checked: !controller.selection,
                    onChange: () => controller.setScope("all"),
                  },
                },
                {
                  label: `Sélection (${controller.selection?.length ?? selectedCount})`,
                  nativeInputProps: {
                    checked: controller.selection !== null,
                    onChange: () => controller.setScope("selection"),
                  },
                },
              ]}
              small
            />
          </div>
        </Accordion>
        <Accordion
          defaultExpanded
          label={`Colonnes (${definition.columns.length})`}
        >
          <DataTableColumns controller={controller} definition={definition} />
        </Accordion>
        <Accordion label={`Filtres (${definition.filters.length})`}>
          <DataTableFilters controller={controller} definition={definition} />
        </Accordion>
        <Accordion label="Organisation">
          <DataTableOrganisation
            controller={controller}
            definition={definition}
          />
        </Accordion>
      </div>
      {canManage ? (
        <DataTableSaveActions
          controller={controller}
          draft={draft}
          key={draft.saved?.id ?? "new"}
        />
      ) : null}
    </div>
  );
}

function ElementPicker({
  controller,
  definition,
}: {
  controller: DataTablesController;
  definition: DataTableDraft["definition"];
}) {
  const { classes, models, readyModels, update } = controller;
  const { ifcClasses, assetIds } = definition;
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
    <>
      <MultiSelect
        label="Catégories"
        onChange={(ifcClasses) => update({ ifcClasses })}
        options={classOptions.map((ifcClass) => ({
          value: ifcClass,
          label: ifcClassLabel(ifcClass),
          detail: (counts.get(ifcClass) ?? 0).toLocaleString("fr-FR"),
        }))}
        placeholder="Choisir une catégorie"
        showSelectedChips
        value={ifcClasses}
      />
      {modelOptions.length > 1 || assetIds ? (
        <MultiSelect
          label="Maquettes"
          onChange={(ids) => update({ assetIds: ids.length ? ids : null })}
          options={modelOptions}
          placeholder="Toutes les maquettes"
          showSelectedChips
          value={assetIds ?? []}
        />
      ) : null}
    </>
  );
}
