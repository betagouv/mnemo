"use client";

import { Accordion } from "@codegouvfr/react-dsfr/Accordion";

import type { LoadProgress, LoadStepState } from "../model/load-progress";
import styles from "./viewer-load-progress.module.css";

const stateIcons: Record<LoadStepState, string> = {
  done: "fr-icon-checkbox-circle-fill",
  active: "fr-icon-time-line",
  pending: "fr-icon-time-line",
  failed: "fr-icon-error-warning-line",
};

/** One step per IFC file, with the share of the current file loaded. */
export function ViewerLoadProgress({ progress }: { progress: LoadProgress }) {
  const { steps, current } = progress;
  const step = steps[current]!;
  return (
    <section className={styles.panel} aria-label="Chargement du projet">
      <p className={styles.status} role="status">
        {steps.length > 1
          ? `Maquette ${current + 1} sur ${steps.length} · ${step.detail}`
          : step.detail}
      </p>
      <h2 className={styles.heading}>
        <span className={styles.fileName} title={step.fileName}>
          {step.fileName}
        </span>
        {step.percent !== null ? (
          <span className={styles.percent}>{step.percent} %</span>
        ) : null}
      </h2>
      <progress
        className={styles.bar}
        max={100}
        value={step.percent ?? undefined}
        aria-label={`Chargement de ${step.fileName}`}
      />
      {steps.length > 1 ? (
        // Collapsed by default, so that the panel leaves the scene visible.
        <Accordion
          className={styles.accordion}
          classes={{ collapse: styles.collapse }}
          titleAs="h3"
          label={`Détail des maquettes · ${
            steps.filter((file) => file.state === "done").length
          } sur ${steps.length} chargées`}
        >
          <ol className={styles.files}>
            {steps.map((file) => (
              <li
                key={file.assetId}
                className={styles.file}
                data-state={file.state}
              >
                <span
                  className={`${stateIcons[file.state]} fr-icon--sm`}
                  aria-hidden="true"
                />
                <span className={styles.fileName} title={file.fileName}>
                  {file.fileName}
                </span>
                <span className={styles.fileStatus}>
                  {file.state === "active" && file.percent !== null
                    ? `${file.percent} %`
                    : file.state === "active"
                      ? "En cours"
                      : file.detail}
                </span>
              </li>
            ))}
          </ol>
        </Accordion>
      ) : null}
    </section>
  );
}
