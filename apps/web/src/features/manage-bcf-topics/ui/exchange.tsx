"use client";

import { useRef, useState } from "react";
import Button from "@codegouvfr/react-dsfr/Button";
import Alert from "@codegouvfr/react-dsfr/Alert";
import { bcfArchiveImportResultSchema } from "@mnemo/contracts/bcf";

export function BcfExchange({
  projectId,
  canImport,
  onImported,
}: {
  projectId: string;
  canImport: boolean;
  onImported: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(
    null,
  );
  return (
    <section className="grid gap-2" aria-labelledby="bcf-exchange-title">
      <div className="flex flex-wrap items-center gap-x-2">
        <h3 id="bcf-exchange-title" className="!m-0 !text-sm">
          Fichier BCF
        </h3>
        <Button
          priority="tertiary no outline"
          size="small"
          iconId="fr-icon-download-line"
          title="Exporter toutes les remarques au format BCF"
          linkProps={{ href: `/api/projects/${projectId}/bcf`, download: true }}
        >
          Exporter
        </Button>
        {canImport ? (
          <>
            <input
              ref={input}
              type="file"
              accept=".bcf,.bcfzip"
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                if (file.size > 50 * 1024 * 1024) {
                  setNotice({
                    error: true,
                    text: "L’archive dépasse la limite de 50 Mio.",
                  });
                  return;
                }
                setBusy(true);
                setNotice(null);
                void (async () => {
                  const response = await fetch(
                    `/api/projects/${projectId}/bcf`,
                    {
                      method: "POST",
                      headers: { "content-type": "application/zip" },
                      body: file,
                    },
                  );
                  if (!response.ok)
                    throw new Error(
                      "L’import a échoué. Vérifiez le fichier et vos droits.",
                    );
                  const result = bcfArchiveImportResultSchema.parse(
                    await response.json(),
                  );
                  setNotice({
                    error: false,
                    text: `${result.imported.topics} remarque(s) importée(s), ${result.skippedTopics} déjà présente(s). ${result.warnings.join(" ")}`,
                  });
                  onImported();
                })()
                  .catch((error: unknown) =>
                    setNotice({
                      error: true,
                      text:
                        error instanceof Error
                          ? error.message
                          : "Import impossible.",
                    }),
                  )
                  .finally(() => setBusy(false));
              }}
            />
            <Button
              priority="tertiary no outline"
              size="small"
              iconId="fr-icon-upload-line"
              title="Importer des remarques depuis un fichier BCF"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? "Import…" : "Importer"}
            </Button>
          </>
        ) : null}
      </div>
      {notice ? (
        <Alert
          severity={notice.error ? "error" : "info"}
          small
          description={notice.text}
        />
      ) : null}
    </section>
  );
}
