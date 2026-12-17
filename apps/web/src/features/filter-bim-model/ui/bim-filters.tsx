"use client";
import { useImperativeHandle, useState, type Ref } from "react";
import Button from "@codegouvfr/react-dsfr/Button";
import Alert from "@codegouvfr/react-dsfr/Alert";
import { Tabs } from "@codegouvfr/react-dsfr/Tabs";
import type { BimFilterModel } from "../model/bim-filter-model";
import {
  bimFilterSettingsSchema,
  type BimFilterSettings,
} from "@mnemo/contracts/bim-filters";
import type { BimFilterViewer } from "../model/viewer-target";
import { useBimFilterRules } from "../model/use-bim-filter-rules";
import type { BimFilterControls } from "../model/bim-filter-controls";
import {
  countActiveBimFilterGroups,
  duplicateBimFilterGroup,
} from "../model/bim-filter-groups";
import {
  countActiveBimFilterPresets,
  emptyBimFilterSelection,
  readBimFilterPresets,
  hasBimFilterSelection,
  type BimFilterPresetAction,
} from "../model/bim-filter-presets";
import { BimFilterPreset } from "./bim-filter-preset";
import { BimFilterGroup } from "./bim-filter-group";
import { BimFilterGroupName } from "./bim-filter-group-name";
import styles from "./bim-filter-panel.module.css";

const presetNames: Record<BimFilterPresetAction, string> = {
  isolate: "Isoler",
  color: "Colorier",
  hide: "Masquer",
};

export function BimFilters({
  models,
  getViewer,
  initial,
  saved,
  hasDraft,
  canSave,
  busy,
  message,
  onChange,
  onSave,
  ref,
}: {
  models: BimFilterModel[];
  getViewer: () => BimFilterViewer | null;
  initial: BimFilterSettings;
  saved?: BimFilterSettings;
  hasDraft: boolean;
  canSave: boolean;
  busy: boolean;
  message?: { error: boolean; text: string } | null;
  onChange: (settings: BimFilterSettings) => void;
  onSave: (settings: BimFilterSettings) => void;
  ref?: Ref<BimFilterControls>;
}) {
  const { settings, changeGroups, changePresets, reset, resetVisuals } =
    useBimFilterRules(getViewer, models, initial, onChange);
  useImperativeHandle(ref, () => ({ resetVisuals }), [resetVisuals]);
  const [adding, setAdding] = useState(false);
  const validated = bimFilterSettingsSchema.safeParse(settings);
  const previous = bimFilterSettingsSchema.safeParse(saved ?? initial);
  const dirty =
    !validated.success ||
    !previous.success ||
    (saved
      ? JSON.stringify(validated.data) !== JSON.stringify(previous.data)
      : hasDraft);
  const presets = readBimFilterPresets(settings);
  /** A tab's name, with a dot while its filters change the scene. */
  const tabLabel = (name: string, active: boolean, hideName = false) => (
    <>
      <span className={hideName ? "fr-sr-only" : undefined}>{name}</span>
      {active ? (
        <span className={styles.activeDot}>
          <span className="fr-sr-only"> (actif)</span>
        </span>
      ) : null}
    </>
  );
  const customActive =
    countActiveBimFilterGroups(settings) >
    countActiveBimFilterPresets(settings);
  /** What a tab does, with the button that removes its filters from the scene. */
  const tabHeading = (hint: string, active: boolean, onReset: () => void) => (
    <div className={styles.tabHeading}>
      <p className={styles.hint}>{hint}</p>
      <Button
        size="small"
        priority="tertiary no outline"
        iconId="fr-icon-refresh-line"
        title="Réinitialiser cet onglet"
        disabled={!active}
        onClick={onReset}
      />
    </div>
  );
  const presetTab = (action: BimFilterPresetAction, hint: string) => (
    <div className={styles.workspace}>
      {tabHeading(hint, hasBimFilterSelection(presets[action]), () =>
        reset(
          `Réinitialiser « ${presetNames[action]} »`,
          (current) => ({
            ...current,
            presets: {
              ...readBimFilterPresets(current),
              [action]: emptyBimFilterSelection,
            },
          }),
          (current, removed) => ({
            ...current,
            presets: {
              ...readBimFilterPresets(current),
              [action]: readBimFilterPresets(removed)[action],
            },
          }),
        ),
      )}
      <BimFilterPreset
        selection={presets[action]}
        allowAll={action === "color"}
        models={models}
        onChange={(selection) =>
          changePresets({ ...presets, [action]: selection })
        }
      />
    </div>
  );
  const customFilters = (
    <div className={styles.workspace}>
      {tabHeading(
        "Combine des filtres sur les maquettes de votre choix.",
        customActive,
        () =>
          reset(
            "Désactiver les vues filtrées",
            (current) => ({
              ...current,
              groups: current.groups.map((group) => ({
                ...group,
                enabled: false,
              })),
            }),
            (current, removed) => ({
              ...current,
              groups: current.groups.map((group) => ({
                ...group,
                enabled:
                  group.enabled ||
                  (group.assetIds.length > 0 &&
                    removed.groups.some(
                      (item) => item.id === group.id && item.enabled,
                    )),
              })),
            }),
          ),
      )}
      {settings.groups.map((group) => (
        <BimFilterGroup
          key={group.id}
          group={group}
          models={models}
          getViewer={getViewer}
          onChange={(updated) =>
            changeGroups(
              settings.groups.map((item) =>
                item.id === updated.id ? updated : item,
              ),
            )
          }
          onDuplicate={() =>
            changeGroups([...settings.groups, duplicateBimFilterGroup(group)])
          }
          onRemove={() =>
            changeGroups(settings.groups.filter((item) => item.id !== group.id))
          }
        />
      ))}
      {adding ? (
        <BimFilterGroupName
          onCancel={() => setAdding(false)}
          onSave={(name) => {
            changeGroups([
              ...settings.groups,
              {
                id: crypto.randomUUID(),
                name,
                enabled: true,
                assetIds: models.map((model) => model.assetId),
                rules: [],
              },
            ]);
            setAdding(false);
          }}
        />
      ) : (
        <Button
          size="small"
          priority="secondary"
          iconId="fr-icon-add-line"
          className={styles.addButton}
          onClick={() => setAdding(true)}
        >
          Nouvelle vue filtrée
        </Button>
      )}
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <fieldset disabled={busy} className={styles.tabs}>
        <legend className="fr-sr-only">Filtres IFC</legend>
        <Tabs
          label="Actions des filtres"
          tabs={[
            {
              label: tabLabel("Isoler", hasBimFilterSelection(presets.isolate)),
              content: presetTab(
                "isolate",
                "Affiche uniquement les éléments qui correspondent aux niveaux, maquettes et classes choisis.",
              ),
            },
            {
              label: tabLabel("Colorier", hasBimFilterSelection(presets.color)),
              content: presetTab(
                "color",
                "Attribue une couleur à chaque niveau, maquette ou classe choisi.",
              ),
            },
            {
              label: tabLabel("Masquer", hasBimFilterSelection(presets.hide)),
              content: presetTab(
                "hide",
                "Masque les éléments qui correspondent aux niveaux, maquettes et classes choisis.",
              ),
            },
            {
              label: tabLabel("Vues filtrées", customActive, true),
              iconId: "fr-icon-equalizer-line",
              content: customFilters,
            },
          ]}
        />
      </fieldset>
      <footer className={styles.saveBar}>
        {!validated.success ? (
          <Alert
            small
            severity="error"
            description="Vérifiez les noms et les maquettes des vues filtrées."
          />
        ) : null}
        {message?.error ? (
          <Alert small severity="error" description={message.text} />
        ) : null}
        <span className={styles.hint} role="status">
          {busy
            ? "Enregistrement…"
            : dirty
              ? "Modifications non enregistrées"
              : (message?.text ?? "Filtres partagés dans le dossier")}
        </span>
        {canSave ? (
          <Button
            size="small"
            iconId="fr-icon-save-line"
            disabled={!dirty || busy || !validated.success}
            onClick={() => onSave(settings)}
          >
            Enregistrer
          </Button>
        ) : (
          <span className={styles.hint}>
            Activation locale. L’enregistrement nécessite le droit de modifier
            le dossier.
          </span>
        )}
      </footer>
    </div>
  );
}
