"use client";

import Badge from "@codegouvfr/react-dsfr/Badge";
import Button from "@codegouvfr/react-dsfr/Button";
import Input from "@codegouvfr/react-dsfr/Input";
import Select from "@codegouvfr/react-dsfr/Select";
import ToggleSwitch from "@codegouvfr/react-dsfr/ToggleSwitch";
import type { BcfTopicSummary } from "@mnemo/contracts/bcf";
import { bcfLabel, bcfStatusSeverity } from "@/entities/bcf";
import styles from "./topic-list.module.css";

type Member = { id: string; name: string; email: string };

export type TopicListFilters = {
  search: string;
  status: string;
  assignee: string;
};

export function TopicList({
  topics,
  shown,
  statuses,
  members,
  filters,
  onFiltersChange,
  markers,
  onMarkersChange,
  canCreate,
  onCreate,
  onOpen,
}: {
  topics: readonly BcfTopicSummary[];
  shown: readonly BcfTopicSummary[];
  statuses: readonly string[];
  members: readonly Member[];
  filters: TopicListFilters;
  onFiltersChange: (filters: TopicListFilters) => void;
  markers: boolean;
  onMarkersChange: (shown: boolean) => void;
  canCreate: boolean;
  onCreate: () => void;
  onOpen: (id: string) => void;
}) {
  const memberName = (email: string) =>
    members.find((member) => member.email === email)?.name ?? email;
  const assignees = [
    ...new Set(
      topics.flatMap((topic) => (topic.assignedTo ? [topic.assignedTo] : [])),
    ),
  ];
  const filtering = Boolean(
    filters.search || filters.status || filters.assignee,
  );
  return (
    <div className={styles.root}>
      {canCreate ? (
        <Button
          className={styles.create}
          iconId="fr-icon-add-line"
          onClick={onCreate}
        >
          Nouvelle remarque
        </Button>
      ) : null}
      {topics.length ? (
        <>
          <div className={styles.filters} role="search">
            <Input
              label="Rechercher une remarque"
              hideLabel
              iconId="fr-icon-search-line"
              nativeInputProps={{
                type: "search",
                value: filters.search,
                onChange: (event) =>
                  onFiltersChange({ ...filters, search: event.target.value }),
                placeholder: "Rechercher par titre ou numéro",
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                label="Statut"
                nativeSelectProps={{
                  value: filters.status,
                  onChange: (event) =>
                    onFiltersChange({ ...filters, status: event.target.value }),
                }}
              >
                <option value="">Tous</option>
                {statuses.map((value) => (
                  <option key={value} value={value}>
                    {bcfLabel(value)}
                  </option>
                ))}
              </Select>
              <Select
                label="Responsable"
                nativeSelectProps={{
                  value: filters.assignee,
                  onChange: (event) =>
                    onFiltersChange({
                      ...filters,
                      assignee: event.target.value,
                    }),
                }}
              >
                <option value="">Tous</option>
                {assignees.map((email) => (
                  <option key={email} value={email}>
                    {memberName(email)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className={styles.summary}>
            <p className={styles.count} role="status">
              {shown.length} remarque{shown.length > 1 ? "s" : ""}
              {filtering ? ` sur ${topics.length}` : ""}
            </p>
            <ToggleSwitch
              label="Afficher sur la maquette"
              labelPosition="left"
              showCheckedHint={false}
              inputTitle="Afficher le numéro de chaque remarque sur ses objets dans la vue 3D"
              checked={markers}
              onChange={onMarkersChange}
              classes={{ root: styles.markers }}
            />
          </div>
        </>
      ) : null}
      {shown.length ? (
        <ul className={styles.list}>
          {shown.map((topic) => (
            <li key={topic.id}>
              <button
                type="button"
                className={styles.topic}
                onClick={() => onOpen(topic.id)}
              >
                <span className={styles.topicHeader}>
                  <span className={styles.number}>#{topic.number}</span>
                  <Badge
                    small
                    noIcon
                    severity={bcfStatusSeverity(topic.status)}
                  >
                    {bcfLabel(topic.status)}
                  </Badge>
                </span>
                <span className={styles.title}>{topic.title}</span>
                {topic.labels.length ? (
                  <span className={styles.labels}>
                    {topic.labels.map((label) => (
                      <span key={label} className={styles.label}>
                        {label}
                      </span>
                    ))}
                  </span>
                ) : null}
                <span className={styles.meta}>
                  <span>
                    <span
                      className="fr-icon-user-line fr-icon--xs"
                      aria-hidden
                    />{" "}
                    {topic.assignedTo
                      ? memberName(topic.assignedTo)
                      : "Non attribuée"}
                  </span>
                  {topic.dueDate ? (
                    <span>
                      <span
                        className="fr-icon-calendar-line fr-icon--xs"
                        aria-hidden
                      />{" "}
                      {new Date(topic.dueDate).toLocaleDateString("fr-FR")}
                    </span>
                  ) : null}
                  <span>
                    <span
                      className="fr-icon-chat-3-line fr-icon--xs"
                      aria-hidden
                    />{" "}
                    {topic.commentCount}
                    <span className="fr-sr-only"> commentaire(s)</span>
                  </span>
                  <span>
                    <span
                      className="fr-icon-camera-line fr-icon--xs"
                      aria-hidden
                    />{" "}
                    {topic.viewpointCount}
                    <span className="fr-sr-only"> vue(s)</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.empty}>
          {topics.length ? (
            <>
              <p>Aucune remarque ne correspond à ces filtres.</p>
              <Button
                size="small"
                priority="tertiary"
                onClick={() =>
                  onFiltersChange({ search: "", status: "", assignee: "" })
                }
              >
                Effacer les filtres
              </Button>
            </>
          ) : (
            <p>
              Aucune remarque dans ce dossier. Sélectionnez un objet dans la vue
              3D puis créez une remarque, ou importez un fichier BCF.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
