"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import Button from "@codegouvfr/react-dsfr/Button";
import Checkbox from "@codegouvfr/react-dsfr/Checkbox";
import Input from "@codegouvfr/react-dsfr/Input";
import Select from "@codegouvfr/react-dsfr/Select";
import { useState } from "react";

import { dataTableProcessors } from "../infrastructure/export";
import type { DataTable } from "../model/data-table";
import styles from "./data-table.module.css";

const defaultFileName = "tableau";

function safeFileName(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || defaultFileName
  );
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DataTableExport({
  table,
  fileName,
}: {
  table: DataTable;
  fileName: string;
}) {
  const [name, setName] = useState(safeFileName(fileName));
  const [includeTotals, setIncludeTotals] = useState(true);
  const [processorId, setProcessorId] = useState(dataTableProcessors[0].id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const processor =
    dataTableProcessors.find(({ id }) => id === processorId) ??
    dataTableProcessors[0];

  async function exportTable() {
    setBusy(true);
    setFailed(false);
    try {
      download(
        await processor.convert(table, { includeTotals }),
        `${safeFileName(name)}.${processor.extension}`,
      );
    } catch (error) {
      console.error("Data table export failed", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <footer className={styles.export}>
      <Input
        className="mb-0 min-w-64 flex-1"
        label="Nom du fichier"
        nativeInputProps={{
          maxLength: 100,
          value: name,
          onChange: (event) => setName(event.target.value),
        }}
      />
      {dataTableProcessors.length > 1 ? (
        <Select
          className="mb-0"
          label="Format"
          nativeSelectProps={{
            value: processor.id,
            onChange: (event) => setProcessorId(event.target.value),
          }}
        >
          {dataTableProcessors.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
      ) : null}
      <Checkbox
        className="mb-0"
        options={[
          {
            label: "Inclure les totaux",
            nativeInputProps: {
              checked: includeTotals,
              onChange: (event) => setIncludeTotals(event.target.checked),
            },
          },
        ]}
        small
      />
      <Button
        disabled={busy || !table.columns.length || !table.totals.count}
        iconId="fr-icon-download-line"
        onClick={() => void exportTable()}
      >
        {busy ? "Export en cours…" : `Exporter en ${processor.label}`}
      </Button>
      {failed ? (
        <Alert
          className="w-full"
          description="L’export a échoué. Réessayez."
          severity="error"
          small
        />
      ) : null}
    </footer>
  );
}
