"use client";

import Tile from "@codegouvfr/react-dsfr/Tile";
import { ifcClassLabel } from "@/entities/ifc-element";

import { dataTableTemplates } from "../model/data-table-templates";
import type { DataTablesController } from "../model/use-data-tables";
import { createConfirmation } from "./confirmation";
import styles from "./data-table.module.css";

const useSwitchConfirmation = createConfirmation("data-table-switch");

function count(value: number, unit: string) {
  return `${value.toLocaleString("fr-FR")} ${unit}${value > 1 ? "s" : ""}`;
}

export function DataTableList({
  controller,
  onShow,
}: {
  controller: DataTablesController;
  onShow: () => void;
}) {
  const { library, classes, draft, changed } = controller;
  const confirmation = useSwitchConfirmation();
  const counts = new Map(classes.map((item) => [item.ifcClass, item.count]));
  const templates = dataTableTemplates
    .map((template) => ({
      template,
      count: template.ifcClasses.reduce(
        (total, ifcClass) => total + (counts.get(ifcClass) ?? 0),
        0,
      ),
    }))
    .filter((item) => item.count > 0);
  const saved = library.tables.filter((table) => table.id !== draft?.saved?.id);

  function replace(action: () => void) {
    const run = () => {
      action();
      onShow();
    };
    if (draft && changed)
      confirmation.ask({
        title: "Abandonner les modifications ?",
        message: `Les modifications du tableau « ${draft.name} » ne sont pas enregistrées.`,
        confirmLabel: "Abandonner et ouvrir",
        onConfirm: run,
      });
    else run();
  }

  return (
    <div className="flex flex-col gap-6 p-4">
      <p className={styles.hint}>
        Listez les éléments des maquettes avec leurs propriétés, regroupez-les
        et exportez-les vers un tableur.
      </p>
      {draft ? (
        <section aria-labelledby="open-data-table">
          <h3 className={styles.heading} id="open-data-table">
            Tableau ouvert
          </h3>
          <ul className={styles.tiles}>
            <li>
              <Tile
                buttonProps={{
                  onClick: () => {
                    controller.show();
                    onShow();
                  },
                }}
                desc={
                  changed
                    ? "Modifications non enregistrées"
                    : categories(draft.definition.ifcClasses)
                }
                enlargeLinkOrButton
                orientation="horizontal"
                small
                title={draft.name}
                titleAs="h4"
              />
            </li>
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="saved-data-tables">
        <h3 className={styles.heading} id="saved-data-tables">
          Tableaux du dossier
        </h3>
        {saved.length ? (
          <ul className={styles.tiles}>
            {saved.map((table) => (
              <li key={table.id}>
                <Tile
                  buttonProps={{
                    onClick: () => replace(() => controller.open(table)),
                  }}
                  desc={categories(table.definition.ifcClasses)}
                  detail={`Modifié le ${new Date(table.updatedAt).toLocaleDateString("fr-FR")}`}
                  enlargeLinkOrButton
                  orientation="horizontal"
                  small
                  title={table.name}
                  titleAs="h4"
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.hint}>
            {library.tables.length
              ? "Aucun autre tableau enregistré."
              : "Aucun tableau enregistré. Les tableaux enregistrés sont partagés avec les membres du dossier."}
          </p>
        )}
      </section>
      <section aria-labelledby="new-data-table">
        <h3 className={styles.heading} id="new-data-table">
          Nouveau tableau
        </h3>
        <ul className={styles.tiles}>
          {templates.map(({ template, count: elements }) => (
            <li key={template.id}>
              <Tile
                buttonProps={{
                  onClick: () => replace(() => controller.create(template)),
                }}
                desc={template.description}
                detail={`${count(elements, "élément")} dans les maquettes`}
                enlargeLinkOrButton
                orientation="horizontal"
                small
                title={template.name}
                titleAs="h4"
              />
            </li>
          ))}
          <li>
            <Tile
              buttonProps={{
                onClick: () => replace(() => controller.create(null)),
              }}
              desc="Choisissez vous-même les catégories d’éléments et leurs propriétés."
              enlargeLinkOrButton
              orientation="horizontal"
              small
              title="Tableau personnalisé"
              titleAs="h4"
            />
          </li>
        </ul>
      </section>
      {confirmation.element}
    </div>
  );
}

function categories(ifcClasses: readonly string[]) {
  return (
    ifcClasses.map((ifcClass) => ifcClassLabel(ifcClass)).join(", ") ||
    "Aucune catégorie"
  );
}
