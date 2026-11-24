"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import { ifcClassLabel } from "@/entities/ifc-element";

import { dataTableTemplates } from "../model/data-table-templates";
import type { DataTablesController } from "../model/use-data-tables";
import styles from "./data-table.module.css";

export function DataTableList({
  controller,
}: {
  controller: DataTablesController;
}) {
  const { library, classes } = controller;
  const available = new Set(classes.map(({ ifcClass }) => ifcClass));
  const templates = dataTableTemplates.filter((template) =>
    template.ifcClasses.some((ifcClass) => available.has(ifcClass)),
  );
  return (
    <div className="flex flex-col gap-5 p-4">
      <section aria-labelledby="saved-data-tables">
        <h3 className={styles.heading} id="saved-data-tables">
          Tableaux du dossier
        </h3>
        {library.tables.length ? (
          <ul className={styles.list}>
            {library.tables.map((table) => (
              <li key={table.id}>
                <button
                  className={styles.entry}
                  onClick={() => controller.open(table)}
                  type="button"
                >
                  <strong>{table.name}</strong>
                  <span>
                    {table.definition.ifcClasses
                      .map(ifcClassLabel)
                      .join(", ") || "Aucune catégorie"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.hint}>Aucun tableau enregistré.</p>
        )}
      </section>
      <section aria-labelledby="new-data-table">
        <h3 className={styles.heading} id="new-data-table">
          Nouveau tableau
        </h3>
        <div className="flex flex-col items-start gap-2">
          {templates.map((template) => (
            <Button
              iconId="fr-icon-table-2"
              key={template.id}
              onClick={() => controller.create(template)}
              priority="secondary"
              size="small"
            >
              {template.name}
            </Button>
          ))}
          <Button
            iconId="fr-icon-add-line"
            onClick={() => controller.create(null)}
            priority="tertiary"
            size="small"
          >
            Tableau vide
          </Button>
        </div>
      </section>
    </div>
  );
}
