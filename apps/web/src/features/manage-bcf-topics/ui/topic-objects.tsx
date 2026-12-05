"use client";

import { useState } from "react";
import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import Tag from "@codegouvfr/react-dsfr/Tag";
import { bcfObjectKey, type BcfObject } from "../model/bcf-object";
import styles from "./editor.module.css";

/** Beyond this, the list summarises the rest instead of drawing every tag. */
const shownObjects = 60;

export function TopicObjects({
  objects,
  disabled,
  queryObjects,
  onAdd,
  onRemove,
  onClear,
}: {
  objects: readonly BcfObject[];
  disabled: boolean;
  queryObjects: () => BcfObject[];
  onAdd: (objects: BcfObject[]) => void;
  onRemove: (object: BcfObject) => void;
  onClear: () => void;
}) {
  const [filter, setFilter] = useState("");
  const search = filter.trim().toLocaleLowerCase();
  const addMatches = () => {
    onAdd(
      queryObjects().filter((object) =>
        object.name.toLocaleLowerCase().includes(search),
      ),
    );
    setFilter("");
  };
  const hidden = objects.length - shownObjects;
  return (
    <section className={styles.objects} aria-labelledby="bcf-objects-title">
      <div className={styles.objectsHeader}>
        <h3 id="bcf-objects-title" className={styles.sectionTitle}>
          Objets liés à la remarque
          <span className={styles.count}>{objects.length}</span>
        </h3>
        {objects.length > 1 ? (
          <Button
            type="button"
            size="small"
            priority="tertiary no outline"
            disabled={disabled}
            onClick={onClear}
          >
            Tout retirer
          </Button>
        ) : null}
      </div>
      <p className={styles.hint}>
        <span className="fr-icon-cursor-line fr-icon--sm" aria-hidden /> Cliquez
        sur un objet dans la vue 3D pour l’ajouter.
      </p>
      {objects.length ? (
        <ul className={styles.tags} aria-label="Objets liés">
          {objects.slice(0, shownObjects).map((object) => (
            <li key={bcfObjectKey(object)}>
              <Tag
                small
                dismissible
                title={object.name}
                nativeButtonProps={{
                  type: "button",
                  disabled,
                  "aria-label": `Retirer ${object.name}`,
                  onClick: () => onRemove(object),
                }}
              >
                {object.name}
              </Tag>
            </li>
          ))}
          {hidden > 0 ? (
            <li className={styles.more}>
              et {hidden} autre{hidden > 1 ? "s" : ""}
            </li>
          ) : null}
        </ul>
      ) : null}
      <details className={styles.bulk}>
        <summary>Ajouter par nom ou classe IFC</summary>
        <Input
          label="Nom ou classe IFC"
          hideLabel
          nativeInputProps={{
            value: filter,
            onChange: (event) => setFilter(event.target.value),
            placeholder: "Ex. : IfcWall",
            onKeyDown: (event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (search) addMatches();
            },
            disabled,
          }}
          addon={
            <Button
              type="button"
              size="small"
              nativeButtonProps={{
                "aria-label": "Ajouter les objets correspondants",
              }}
              disabled={!search || disabled}
              onClick={addMatches}
            >
              Ajouter
            </Button>
          }
        />
      </details>
    </section>
  );
}
