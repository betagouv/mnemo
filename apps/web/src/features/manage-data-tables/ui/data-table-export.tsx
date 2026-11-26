"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import Checkbox from "@codegouvfr/react-dsfr/Checkbox";
import Input from "@codegouvfr/react-dsfr/Input";
import { createModal } from "@codegouvfr/react-dsfr/Modal";
import Select from "@codegouvfr/react-dsfr/Select";
import { useState } from "react";
import { createPortal } from "react-dom";

import { dataTableProcessors } from "../infrastructure/export";
import type { DataTable } from "../model/data-table";

export const exportModal = createModal({
  id: "data-table-export",
  isOpenedByDefault: false,
});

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
  const [name, setName] = useState<string | null>(null);
  const [includeTotals, setIncludeTotals] = useState(true);
  const [processorId, setProcessorId] = useState(dataTableProcessors[0].id);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const processor =
    dataTableProcessors.find(({ id }) => id === processorId) ??
    dataTableProcessors[0];
  const hasSummaries = table.lines.some((line) => line.kind === "group");
  const shownName = name ?? safeFileName(fileName);

  async function exportTable() {
    setBusy(true);
    setFailed(false);
    try {
      download(
        await processor.convert(table, { includeTotals }),
        `${safeFileName(shownName)}.${processor.extension}`,
      );
      exportModal.close();
    } catch (error) {
      console.error("Data table export failed", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (typeof document === "undefined") return null;
  return createPortal(
    <exportModal.Component
      buttons={[
        { children: "Annuler", priority: "secondary", doClosesModal: true },
        {
          children: busy ? "Export en cours…" : "Télécharger",
          disabled: busy,
          doClosesModal: false,
          iconId: "fr-icon-download-line",
          onClick: () => void exportTable(),
        },
      ]}
      size="small"
      title="Exporter le tableau"
      titleAs="h2"
    >
      <p className="text-sm">
        {table.totals.count.toLocaleString("fr-FR")} éléments,{" "}
        {table.columns.length} colonnes, tels qu’affichés. Le fichier s’ouvre
        dans Excel ou LibreOffice.
      </p>
      <Input
        label="Nom du fichier"
        nativeInputProps={{
          maxLength: 100,
          value: shownName,
          onChange: (event) => setName(event.target.value),
        }}
      />
      {dataTableProcessors.length > 1 ? (
        <Select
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
        options={[
          {
            label: hasSummaries
              ? "Inclure les lignes de groupe et le total"
              : "Inclure la ligne de total",
            nativeInputProps: {
              checked: includeTotals,
              onChange: (event) => setIncludeTotals(event.target.checked),
            },
          },
        ]}
        small
      />
      {failed ? (
        <Alert
          description="L’export a échoué. Réessayez."
          severity="error"
          small
        />
      ) : null}
    </exportModal.Component>,
    document.body,
  );
}
