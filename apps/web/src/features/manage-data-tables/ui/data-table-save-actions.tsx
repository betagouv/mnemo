"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import { createModal } from "@codegouvfr/react-dsfr/Modal";
import { useState } from "react";
import { createPortal } from "react-dom";

import type { DataTablesController } from "../model/use-data-tables";
import type { DataTableDraft } from "./data-table-editor";

const modal = createModal({
  id: "data-table-save-modal",
  isOpenedByDefault: false,
});

export function DataTableSaveActions({
  controller,
  draft,
}: {
  controller: DataTablesController;
  draft: DataTableDraft;
}) {
  const { library, changed } = controller;
  const [name, setName] = useState(draft.name);
  const [asCopy, setAsCopy] = useState(false);

  function askName(copy: boolean) {
    setAsCopy(copy);
    setName(copy ? `${draft.name} (copie)`.slice(0, 160) : draft.name);
    modal.open();
  }

  function remove() {
    if (window.confirm(`Supprimer le tableau « ${draft.name} » du dossier ?`))
      controller.remove();
  }

  return (
    <div className="flex-none border-t border-[var(--border-default-grey)] bg-[var(--background-default-grey)] p-4">
      {changed ? (
        <Button
          disabled={library.busy || !draft.definition.columns.length}
          iconId="fr-icon-save-line"
          onClick={() => askName(false)}
          size="small"
        >
          {library.busy ? "Enregistrement…" : "Enregistrer dans le dossier"}
        </Button>
      ) : null}
      {draft.saved ? (
        <details>
          <summary className="cursor-pointer text-sm">Gérer le tableau</summary>
          <div className="mt-1 flex flex-wrap gap-1">
            <Button
              disabled={library.busy}
              onClick={() => askName(false)}
              priority="tertiary no outline"
              size="small"
            >
              Renommer
            </Button>
            <Button
              disabled={library.busy}
              onClick={() => askName(true)}
              priority="tertiary no outline"
              size="small"
            >
              Dupliquer
            </Button>
            <Button
              disabled={library.busy}
              onClick={remove}
              priority="tertiary no outline"
              size="small"
            >
              Supprimer le tableau
            </Button>
          </div>
        </details>
      ) : null}
      {library.error ? (
        <Alert
          className="mt-3"
          description={library.error}
          severity="error"
          small
        />
      ) : null}
      {typeof document === "undefined"
        ? null
        : createPortal(
            <modal.Component
              size="small"
              title={asCopy ? "Dupliquer le tableau" : "Enregistrer le tableau"}
              titleAs="h2"
            >
              <p className="text-sm">
                Les réglages sont partagés avec le dossier. Les valeurs sont
                recalculées depuis les maquettes à chaque ouverture.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  controller.save(name.trim(), asCopy, modal.close);
                }}
              >
                <Input
                  label="Nom du tableau"
                  nativeInputProps={{
                    value: name,
                    required: true,
                    maxLength: 160,
                    onChange: (event) => setName(event.target.value),
                  }}
                />
                {library.error ? (
                  <Alert
                    className="mb-4"
                    description={library.error}
                    severity="error"
                    small
                  />
                ) : null}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    nativeButtonProps={{ type: "button" }}
                    onClick={modal.close}
                    priority="secondary"
                  >
                    Annuler
                  </Button>
                  <Button disabled={library.busy || !name.trim()} type="submit">
                    {library.busy ? "Enregistrement…" : "Enregistrer"}
                  </Button>
                </div>
              </form>
            </modal.Component>,
            document.body,
          )}
    </div>
  );
}
