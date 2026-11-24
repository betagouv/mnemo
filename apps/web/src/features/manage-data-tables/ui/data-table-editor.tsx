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
                    checked: controller.scope === "all",
                    onChange: () => controller.setScope("all"),
                  },
                },
                {
                  label: `Sélection (${selectedCount})`,
                  nativeInputProps: {
                    checked: controller.scope === "selection",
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
  const { classes, readyModels, update } = controller;
  return (
    <>
      <MultiSelect
        label="Catégories"
        onChange={(ifcClasses) => update({ ifcClasses })}
        options={classes.map(({ ifcClass, count }) => ({
          value: ifcClass,
          label: ifcClassLabel(ifcClass),
          detail: count.toLocaleString("fr-FR"),
        }))}
        placeholder="Choisir une catégorie"
        showSelectedChips
        value={definition.ifcClasses}
      />
      {readyModels.length > 1 ? (
        <MultiSelect
          label="Maquettes"
          onChange={(assetIds) =>
            update({ assetIds: assetIds.length ? assetIds : null })
          }
          options={readyModels.map(({ assetId, fileName }) => ({
            value: assetId,
            label: fileName,
          }))}
          placeholder="Toutes les maquettes"
          showSelectedChips
          value={definition.assetIds ?? []}
        />
      ) : null}
    </>
  );
}
