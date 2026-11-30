"use client";

import Badge from "@codegouvfr/react-dsfr/Badge";
import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import MuiDsfrThemeProvider from "@codegouvfr/react-dsfr/mui";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { useState } from "react";

import type { DataTablesController } from "../model/use-data-tables";
import { DataTableExport, exportModal } from "./data-table-export";
import styles from "./data-table.module.css";

export function DataTableHeader({
  controller,
  canManage,
  fileName,
  selectedCount,
  onShowScene,
  onClose,
  onRemove,
}: {
  controller: DataTablesController;
  canManage: boolean;
  fileName: string;
  selectedCount: number;
  onShowScene: () => void;
  onClose: () => void;
  onRemove: () => void;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const { draft, table, library, changed, selection } = controller;
  if (!draft) return null;
  const exportable = Boolean(table?.columns.length && table.totals.count);
  const count = table?.totals.count;

  return (
    <header className={styles.header}>
      <div className="min-w-0 flex-1">
        <TableName
          canRename={canManage}
          name={draft.name}
          onRename={controller.rename}
        />
        <p className={styles.status} role="status">
          {count === undefined
            ? "Lecture des maquettes…"
            : `${count.toLocaleString("fr-FR")} élément${count > 1 ? "s" : ""}${selection ? " de la sélection 3D" : ""}`}
          {canManage && !draft.saved ? (
            <Badge as="span" noIcon severity="new" small>
              Nouveau, non enregistré
            </Badge>
          ) : canManage && changed ? (
            <Badge as="span" noIcon severity="warning" small>
              Modifications non enregistrées
            </Badge>
          ) : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          iconId="fr-icon-focus-3-line"
          onClick={onShowScene}
          priority="tertiary no outline"
          size="small"
        >
          {selectedCount
            ? `Voir la sélection en 3D (${selectedCount})`
            : "Voir la maquette"}
        </Button>
        <Button
          disabled={!exportable}
          iconId="fr-icon-download-line"
          onClick={() => exportModal.open()}
          priority="secondary"
          size="small"
        >
          Exporter
        </Button>
        {canManage ? (
          <Button
            disabled={
              library.busy || !changed || !draft.definition.columns.length
            }
            iconId="fr-icon-save-line"
            onClick={() => controller.save()}
            size="small"
          >
            {library.busy ? "Enregistrement…" : "Enregistrer"}
          </Button>
        ) : null}
        {canManage && draft.saved ? (
          <>
            <Button
              iconId="ri-more-2-fill"
              nativeButtonProps={{
                "aria-haspopup": "menu",
                "aria-expanded": Boolean(menu),
              }}
              onClick={(event) => setMenu(event.currentTarget)}
              priority="tertiary no outline"
              size="small"
              title="Autres actions sur le tableau"
            />
            <MuiDsfrThemeProvider>
              <Menu
                anchorEl={menu}
                onClose={() => setMenu(null)}
                open={Boolean(menu)}
              >
                <MenuItem
                  disabled={library.busy}
                  onClick={() => {
                    setMenu(null);
                    controller.save(true);
                  }}
                >
                  Dupliquer
                </MenuItem>
                <MenuItem
                  disabled={library.busy}
                  onClick={() => {
                    setMenu(null);
                    onRemove();
                  }}
                >
                  Supprimer du dossier
                </MenuItem>
              </Menu>
            </MuiDsfrThemeProvider>
          </>
        ) : null}
        <Button
          iconId="fr-icon-close-line"
          onClick={onClose}
          priority="tertiary no outline"
          size="small"
          title="Fermer le tableau"
        />
      </div>
      {table ? <DataTableExport fileName={fileName} table={table} /> : null}
    </header>
  );
}

function TableName({
  name,
  canRename,
  onRename,
}: {
  name: string;
  canRename: boolean;
  onRename: (name: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (!canRename) return <h2 className={styles.title}>{name}</h2>;
  if (editing === null)
    return (
      <h2 className={styles.title}>
        <button
          className={styles.titleButton}
          onClick={() => setEditing(name)}
          title="Renommer le tableau"
          type="button"
        >
          {name}
          <span className="fr-sr-only"> (renommer le tableau)</span>
          <span aria-hidden="true" className="fr-icon-edit-line fr-icon--sm" />
        </button>
      </h2>
    );
  const commit = () => {
    if (editing.trim()) onRename(editing.trim());
    setEditing(null);
  };
  return (
    <form
      className="max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <Input
        className="mb-0"
        hideLabel
        label="Nom du tableau"
        nativeInputProps={{
          autoFocus: true,
          maxLength: 160,
          value: editing,
          onBlur: commit,
          onChange: (event) => setEditing(event.target.value),
          onKeyDown: (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setEditing(null);
          },
        }}
      />
    </form>
  );
}
