"use client";

import { useId, useState } from "react";
import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import Tag from "@codegouvfr/react-dsfr/Tag";
import styles from "./editor.module.css";

/** BCF topic labels: the format's free classification, kept in exports. */
const maxLabels = 50;

export function TopicLabels({
  labels,
  suggestions,
  disabled,
  onChange,
}: {
  labels: readonly string[];
  suggestions: readonly string[];
  disabled: boolean;
  onChange: (labels: string[]) => void;
}) {
  const listId = useId();
  const [draft, setDraft] = useState("");
  const label = draft.trim();
  const canAdd =
    Boolean(label) && !labels.includes(label) && labels.length < maxLabels;
  const add = () => {
    if (!canAdd) return;
    onChange([...labels, label]);
    setDraft("");
  };
  return (
    <div className={styles.labels}>
      <Input
        label="Étiquettes"
        nativeInputProps={{
          value: draft,
          list: listId,
          maxLength: 100,
          placeholder: "Ex. : Lot gros œuvre",
          onChange: (event) => setDraft(event.target.value),
          onKeyDown: (event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          },
          disabled,
        }}
        addon={
          <Button
            type="button"
            size="small"
            nativeButtonProps={{ "aria-label": "Ajouter l’étiquette" }}
            disabled={!canAdd || disabled}
            onClick={add}
          >
            Ajouter
          </Button>
        }
      />
      <datalist id={listId}>
        {suggestions
          .filter((suggestion) => !labels.includes(suggestion))
          .map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
      </datalist>
      {labels.length ? (
        <ul className={styles.tags} aria-label="Étiquettes de la remarque">
          {labels.map((value) => (
            <li key={value}>
              <Tag
                small
                dismissible
                nativeButtonProps={{
                  type: "button",
                  disabled,
                  "aria-label": `Retirer l’étiquette ${value}`,
                  onClick: () =>
                    onChange(labels.filter((item) => item !== value)),
                }}
              >
                {value}
              </Tag>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
