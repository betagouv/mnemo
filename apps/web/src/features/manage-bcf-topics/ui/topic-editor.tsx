"use client";

import {
  bcfObjectKey,
  mergeBcfObjects,
  type BcfObject,
} from "../model/bcf-object";
import { useEffect, useState } from "react";
import Input from "@codegouvfr/react-dsfr/Input";
import Select from "@codegouvfr/react-dsfr/Select";
import RadioButtons from "@codegouvfr/react-dsfr/RadioButtons";
import Button from "@codegouvfr/react-dsfr/Button";
import Alert from "@codegouvfr/react-dsfr/Alert";
import type {
  BcfProjectOptions,
  BcfTopic,
  CreateBcfTopicInput,
} from "@mnemo/contracts/bcf";
import type { CapturedBcfViewpoint } from "@mnemo/ifc-viewer-adapter";
import { bcfLabel } from "@/entities/bcf";
import { ViewpointDraft } from "@/entities/bcf";
import type { BcfViewpointDraft } from "@mnemo/contracts/bcf";
import { createBcfTopic, updateBcfTopic } from "@/server/bcf/actions";
import { TopicObjects } from "./topic-objects";
import { TopicLabels } from "./topic-labels";
import styles from "./editor.module.css";

export type BcfEditorProps = {
  projectId: string;
  topic?: BcfTopic;
  initialObjects?: readonly BcfObject[];
  options: BcfProjectOptions;
  members: Array<{ id: string; name: string; email: string }>;
  /** Labels already used in the project, offered while typing. */
  labelSuggestions: readonly string[];
  canCapture: boolean;
  capture: (
    objects?: CreateBcfTopicInput["components"],
  ) => Promise<CapturedBcfViewpoint>;
  selection: BcfObject | null;
  queryObjects: () => BcfObject[];
  onSaved: (topic: BcfTopic) => void;
  onCancel: () => void;
  previewObjects?: (objects: CreateBcfTopicInput["components"]) => void;
  upload: (
    view: CapturedBcfViewpoint | null,
  ) => Promise<BcfViewpointDraft | undefined>;
};

export function BcfTopicEditor({
  projectId,
  topic,
  initialObjects = [],
  options,
  members,
  labelSuggestions,
  canCapture,
  capture,
  selection,
  queryObjects,
  onSaved,
  onCancel,
  upload,
  previewObjects,
}: BcfEditorProps) {
  const [title, setTitle] = useState(topic?.title ?? "");
  const [description, setDescription] = useState(topic?.description ?? "");
  const [type, setType] = useState(topic?.type ?? options.types[0]);
  const [priority, setPriority] = useState(
    topic?.priority ??
      (options.priorities.includes("Normal")
        ? "Normal"
        : options.priorities[0]),
  );
  const [status, setStatus] = useState(topic?.status ?? "Open");
  const [assignedTo, setAssignedTo] = useState(topic?.assignedTo ?? "");
  const [dueDate, setDueDate] = useState(topic?.dueDate ?? "");
  const [labels, setLabels] = useState<string[]>(topic?.labels ?? []);
  const [objects, setObjects] = useState<BcfObject[]>(
    topic?.components.map((component) => ({
      assetId: component.assetId,
      expressId: component.expressId,
      globalId: component.globalId,
      name: component.globalId,
    })) ?? [...initialObjects],
  );
  // A new remark is about model objects unless the user says otherwise.
  const [scope, setScope] = useState<"general" | "objects">(
    !topic || topic.components.length ? "objects" : "general",
  );
  const [view, setView] = useState<CapturedBcfViewpoint | null>(null);
  const [busy, setBusy] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    previewObjects?.(scope === "objects" ? objects : []);
    return () => previewObjects?.([]);
  }, [objects, scope, previewObjects]);
  const add = (items: readonly BcfObject[]) => {
    const next = mergeBcfObjects(objects, items);
    if (!next) {
      setError(
        "Une remarque peut concerner au maximum 10 000 objets. Affinez le filtre.",
      );
      return;
    }
    setObjects(next);
  };
  // While the remark is about objects, a scene pick adds the picked object.
  // An edit starts from the saved objects, not from the current selection.
  const selectionKey = selection ? bcfObjectKey(selection) : null;
  const [addedSelection, setAddedSelection] = useState(
    topic ? selectionKey : null,
  );
  if (scope === "objects" && selection && selectionKey !== addedSelection) {
    setAddedSelection(selectionKey);
    const next = mergeBcfObjects(objects, [selection]);
    if (next) setObjects(next);
  }
  const choose = (
    label: string,
    value: string,
    values: string[],
    change: (value: string) => void,
  ) => (
    <Select
      label={label}
      nativeSelectProps={{
        value,
        onChange: (event) => change(event.target.value),
        disabled: busy,
      }}
    >
      {[...new Set([value, ...values])].map((value) => (
        <option key={value} value={value}>
          {bcfLabel(value)}
        </option>
      ))}
    </Select>
  );
  const dirty =
    title !== (topic?.title ?? "") ||
    description !== (topic?.description ?? "") ||
    Boolean(view) ||
    objects.length !== (topic?.components.length ?? 0) ||
    type !== (topic?.type ?? options.types[0]) ||
    assignedTo !== (topic?.assignedTo ?? "") ||
    dueDate !== (topic?.dueDate ?? "") ||
    labels.join("\n") !== (topic?.labels ?? []).join("\n") ||
    Boolean(topic && status !== topic.status);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  const cancel = () => {
    if (!dirty || confirm("Abandonner les modifications de cette remarque ?"))
      onCancel();
  };
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        void (async () => {
          if (scope === "objects" && !objects.length)
            throw new Error(
              "Cliquez sur au moins un objet dans la vue 3D, ou choisissez « Tout le projet ».",
            );
          const fields = {
            projectId,
            title,
            description,
            type,
            priority,
            assignedTo: assignedTo || null,
            dueDate: dueDate || null,
            labels,
            components:
              scope === "objects"
                ? objects.map(({ name: _name, ...object }) => {
                    void _name;
                    return object;
                  })
                : [],
          };
          const result = topic
            ? await updateBcfTopic({ ...fields, topicId: topic.id, status })
            : await createBcfTopic({
                ...fields,
                viewpoint: await upload(view),
              });
          onSaved(result);
        })()
          .catch((error: unknown) =>
            setError(
              error instanceof Error
                ? error.message
                : "L’enregistrement a échoué.",
            ),
          )
          .finally(() => setBusy(false));
      }}
    >
      <div className={styles.fields}>
        <Input
          label="Titre"
          nativeInputProps={{
            value: title,
            onChange: (event) => setTitle(event.target.value),
            required: true,
            maxLength: 255,
            disabled: busy,
            autoFocus: true,
          }}
        />
        <Input
          label="Description"
          textArea
          nativeTextAreaProps={{
            value: description,
            onChange: (event) => setDescription(event.target.value),
            maxLength: 10000,
            rows: 2,
            disabled: busy,
          }}
        />
        <RadioButtons
          small
          orientation="horizontal"
          legend="Cette remarque concerne"
          options={[
            {
              label: "Des objets",
              nativeInputProps: {
                checked: scope === "objects",
                onChange: () => setScope("objects"),
                disabled: busy,
              },
            },
            {
              label: "Tout le projet",
              nativeInputProps: {
                checked: scope === "general",
                onChange: () => setScope("general"),
                disabled: busy,
              },
            },
          ]}
        />
        {scope === "objects" ? (
          <TopicObjects
            objects={objects}
            disabled={busy}
            queryObjects={queryObjects}
            onAdd={add}
            onRemove={(object) =>
              setObjects((items) => items.filter((item) => item !== object))
            }
            onClear={() => setObjects([])}
          />
        ) : null}
        <h3 className={`${styles.sectionTitle} ${styles.separated}`}>Suivi</h3>
        {topic ? choose("Statut", status, options.statuses, setStatus) : null}
        <div className="grid grid-cols-2 gap-3">
          {choose("Type", type, options.types, setType)}
          {choose("Priorité", priority, options.priorities, setPriority)}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Responsable"
            nativeSelectProps={{
              value: assignedTo,
              onChange: (event) => setAssignedTo(event.target.value),
              disabled: busy,
            }}
          >
            <option value="">Non attribué</option>
            {assignedTo &&
            !members.some((member) => member.email === assignedTo) ? (
              <option value={assignedTo}>{assignedTo} (importé)</option>
            ) : null}
            {members.map((member) => (
              <option key={member.id} value={member.email}>
                {member.name}
              </option>
            ))}
          </Select>
          <Input
            label="Échéance"
            nativeInputProps={{
              type: "date",
              value: dueDate,
              onChange: (event) => setDueDate(event.target.value),
              disabled: busy,
            }}
          />
        </div>
        <TopicLabels
          labels={labels}
          suggestions={labelSuggestions}
          disabled={busy}
          onChange={setLabels}
        />
        {!topic ? (
          <section
            className={styles.viewpoint}
            aria-labelledby="bcf-viewpoint-title"
          >
            <h3 id="bcf-viewpoint-title" className={styles.sectionTitle}>
              Point de vue <span className={styles.optional}>facultatif</span>
            </h3>
            <p className={styles.hint}>
              Enregistre l’image et la position de la caméra : chacun pourra
              revenir à cette vue depuis la remarque.
            </p>
            <ViewpointDraft
              value={view}
              onChange={setView}
              onBusyChange={setCaptureBusy}
              capture={() => capture(scope === "objects" ? objects : [])}
              disabled={!canCapture || busy}
            />
          </section>
        ) : null}
        {error ? <Alert severity="error" small description={error} /> : null}
      </div>
      <div className={styles.actions}>
        <Button size="small" type="submit" disabled={busy || captureBusy}>
          {busy
            ? "Enregistrement…"
            : topic
              ? "Enregistrer"
              : "Créer la remarque"}
        </Button>
        <Button
          size="small"
          type="button"
          priority="secondary"
          disabled={busy || captureBusy}
          onClick={cancel}
        >
          Annuler
        </Button>
      </div>
    </form>
  );
}
