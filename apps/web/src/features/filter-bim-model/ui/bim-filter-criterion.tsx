"use client";

import { useState } from "react";
import Checkbox from "@codegouvfr/react-dsfr/Checkbox";
import { MultiSelect, type MultiSelectOption } from "@/shared/ui/multi-select";
import styles from "./bim-filter-panel.module.css";

/** A choice that covers everything by default: its list opens once the box is unticked. */
export function BimFilterCriterion({
  label,
  allLabel,
  allValue,
  placeholder,
  options,
  value,
  onChange,
  autoFocus = false,
}: {
  label: string;
  allLabel: string;
  /** The value that stands for everything: no restriction, or every option. */
  allValue: string[];
  placeholder: string;
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  autoFocus?: boolean;
}) {
  const [unticked, setUnticked] = useState(false);
  const coversAll =
    value.length === allValue.length &&
    allValue.every((item) => value.includes(item));
  const all = coversAll && !unticked;
  return (
    <div className={styles.criterion}>
      <Checkbox
        small
        options={[
          {
            label: allLabel,
            nativeInputProps: {
              autoFocus,
              checked: all,
              disabled: !options.length,
              onChange: (event) => {
                setUnticked(!event.target.checked);
                if (event.target.checked && !coversAll) onChange(allValue);
              },
            },
          },
        ]}
      />
      <MultiSelect
        // Mounted again when the box is unticked, so that it takes the focus.
        key={all ? "all" : "picked"}
        label={label}
        showSelectedChips
        autoFocus={!all && unticked}
        options={options}
        value={all ? [] : value}
        placeholder={all ? allLabel : placeholder}
        disabled={all || !options.length}
        onChange={onChange}
      />
    </div>
  );
}
