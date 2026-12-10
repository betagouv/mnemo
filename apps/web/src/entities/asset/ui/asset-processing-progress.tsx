"use client";

import { useSyncExternalStore } from "react";
import { Stepper } from "@codegouvfr/react-dsfr/Stepper";
import type { AssetSummary, ProcessingProgress } from "@mnemo/contracts/assets";

import { formatProgressAge } from "../model/format-progress-age";
import styles from "./asset-card.module.css";

const clockIntervalMs = 15_000;
const exactTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeStyle: "long",
  timeZone: "UTC",
});

function subscribeToClock(onChange: () => void) {
  const timer = setInterval(onChange, clockIntervalMs);
  return () => clearInterval(timer);
}

// A stable snapshot within each interval avoids continuous external-store updates.
function getClockSnapshot() {
  return Math.floor(Date.now() / clockIntervalMs) * clockIntervalMs;
}

function getServerClockSnapshot() {
  return null;
}

type Phase = ProcessingProgress["phase"];
type Kind = AssetSummary["kind"];

/** The steps of each kind of processing, in order, as a reader is told of them. */
const steps = {
  point_cloud: {
    subject: "Traitement",
    phases: [
      ["queued", "En attente de traitement"],
      ["starting", "Préparation du traitement"],
      ["downloading", "Téléchargement du fichier pour traitement"],
      ["converting", "Conversion COPC"],
      ["publishing", "Enregistrement du résultat"],
    ],
  },
  // The model can already be opened: this only prepares a faster opening.
  ifc: {
    subject: "Préparation de l'ouverture rapide",
    phases: [
      ["queued", "Ouverture rapide : en attente"],
      ["starting", "Ouverture rapide : démarrage"],
      ["converting", "Ouverture rapide : géométrie"],
      ["indexing", "Ouverture rapide : données des éléments"],
      ["publishing", "Ouverture rapide : enregistrement"],
    ],
  },
} satisfies Record<Kind, { subject: string; phases: [Phase, string][] }>;

export function AssetProcessingProgress({
  kind,
  progress,
  fileName,
}: {
  kind: Kind;
  progress: ProcessingProgress;
  fileName: string;
}) {
  const now = useSyncExternalStore(
    subscribeToClock,
    getClockSnapshot,
    getServerClockSnapshot,
  );
  const { subject, phases } = steps[kind];
  const position = phases.findIndex(([phase]) => phase === progress.phase);
  // A phase this kind does not go through is shown as its first step.
  const currentStep = Math.max(position, 0) + 1;
  const label = phases[currentStep - 1]![1];
  const nextLabel = phases[currentStep]?.[1];
  const updatedAt = exactTime.format(new Date(progress.updatedAt));
  return (
    <div className={styles.progress}>
      <div role="status" aria-label={`${subject} de ${fileName}`}>
        <Stepper
          classes={{
            root: styles.processingStepper,
            title: styles.processingTitle,
            state: styles.processingState,
            details: styles.processingDetails,
          }}
          currentStep={currentStep}
          stepCount={phases.length}
          title={
            <span className={styles.progressLabel}>
              <span>{label}</span>
              {progress.percent !== null ? (
                <span className={styles.progressPercent}>
                  {progress.percent} %
                </span>
              ) : null}
            </span>
          }
          nextTitle={nextLabel}
        />
      </div>
      <time
        className={styles.progressUpdatedAt}
        dateTime={progress.updatedAt}
        title={`Dernière progression reçue le ${updatedAt}`}
      >
        {now === null
          ? `Mis à jour le ${updatedAt}`
          : `Mis à jour ${formatProgressAge(progress.updatedAt, now)}`}
      </time>
    </div>
  );
}
