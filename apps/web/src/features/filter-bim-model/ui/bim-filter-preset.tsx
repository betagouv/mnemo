"use client";

import Checkbox from "@codegouvfr/react-dsfr/Checkbox";
import type { BimFilterSelection } from "@mnemo/contracts/bim-filters";
import { MultiSelect, type MultiSelectOption } from "@/shared/ui/multi-select";
import type { BimFilterModel } from "../model/bim-filter-model";
import { listBimFilterPresetOptions } from "../model/bim-filter-presets";
import styles from "./bim-filter-panel.module.css";

/** The levels, models and classes one action applies to; every ticked value adds up. */
export function BimFilterPreset({
  selection,
  models,
  allowAll,
  onChange,
}: {
  /** Colouring shows the colour of each value and can take every value at once. */
  allowAll: boolean;
  selection: BimFilterSelection;
  models: BimFilterModel[];
  onChange: (selection: BimFilterSelection) => void;
}) {
  const options = listBimFilterPresetOptions(models);
  const withColors = (values: MultiSelectOption[]) =>
    allowAll ? values : values.map(({ value, label }) => ({ value, label }));
  return (
    <div className={styles.preset}>
      <PresetValues
        label="Niveaux"
        allLabel="Tous les niveaux"
        placeholder="Aucun niveau"
        options={withColors(options.storeys)}
        allowAll={allowAll}
        all={selection.allStoreys ?? false}
        value={selection.storeyNames}
        onAllChange={(allStoreys) => onChange({ ...selection, allStoreys })}
        onChange={(storeyNames) => onChange({ ...selection, storeyNames })}
      />
      <PresetValues
        label="Maquettes"
        allLabel="Toutes les maquettes"
        placeholder="Aucune maquette"
        options={withColors(options.assets)}
        allowAll={allowAll}
        all={selection.allAssets ?? false}
        value={selection.assetIds}
        onAllChange={(allAssets) => onChange({ ...selection, allAssets })}
        onChange={(assetIds) => onChange({ ...selection, assetIds })}
      />
      <PresetValues
        label="Classes IFC"
        allLabel="Toutes les classes"
        placeholder="Aucune classe"
        options={withColors(options.ifcClasses)}
        allowAll={allowAll}
        all={selection.allClasses ?? false}
        value={selection.ifcClasses}
        onAllChange={(allClasses) => onChange({ ...selection, allClasses })}
        onChange={(ifcClasses) => onChange({ ...selection, ifcClasses })}
      />
    </div>
  );
}

/** Every value at once when the box is ticked, the ones picked in the list otherwise. */
function PresetValues({
  label,
  allLabel,
  placeholder,
  options,
  allowAll,
  all,
  value,
  onAllChange,
  onChange,
}: {
  allowAll: boolean;
  label: string;
  allLabel: string;
  placeholder: string;
  options: MultiSelectOption[];
  all: boolean;
  value: string[];
  onAllChange: (all: boolean) => void;
  onChange: (value: string[]) => void;
}) {
  // The list stays in place, greyed out: hiding it would shift the panel.
  const takesAll = allowAll && all;
  return (
    <div className={styles.criterion}>
      {allowAll ? (
        <Checkbox
          small
          options={[
            {
              label: allLabel,
              nativeInputProps: {
                checked: all,
                disabled: !options.length,
                onChange: (event) => onAllChange(event.target.checked),
              },
            },
          ]}
        />
      ) : null}
      <MultiSelect
        label={label}
        showSelectedChips
        options={options}
        value={takesAll ? [] : value}
        placeholder={takesAll ? allLabel : placeholder}
        disabled={takesAll || !options.length}
        onChange={onChange}
      />
    </div>
  );
}
