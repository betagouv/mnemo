"use client";

import Alert from "@codegouvfr/react-dsfr/Alert";
import { BcfTopicEditor } from "./topic-editor";
import { BcfExchange } from "./exchange";
import { TopicList } from "./topic-list";
import { uploadViewpoint } from "../api/upload-viewpoint";
import styles from "./bcf-panel.module.css";
import { BcfTopicDetail } from "./topic-detail";
import { useBcfWorkspace } from "../model/use-bcf-workspace";
import type { BcfWorkspaceProps } from "../model/bcf-workspace-types";

export function BcfPanel(props: BcfWorkspaceProps) {
  const {
    projectId,
    permissions,
    selection,
    queryObjects,
    previewObjects,
    capture,
    canCapture,
    focusObject,
    onMarkersChange,
  } = props;
  const {
    topics,
    create,
    creation,
    options,
    members,
    screen,
    setScreen,
    active,
    busy,
    error,
    setError,
    search,
    setSearch,
    status,
    setStatus,
    assignee,
    setAssignee,
    markers,
    setMarkers,
    backToList,
    readWorkspace,
    open,
    saved,
    filtered,
    safeApply,
  } = useBcfWorkspace(props);
  return (
    <div className={styles.root}>
      {error ? <Alert severity="error" small description={error} /> : null}
      {busy ? <p role="status">Chargement…</p> : null}
      <div className={styles.content} data-screen={screen}>
        {screen === "create" || screen === "edit" ? (
          <>
            <h2 className={styles.screenTitle}>
              {screen === "create"
                ? "Nouvelle remarque"
                : "Modifier la remarque"}
            </h2>
            <BcfTopicEditor
              key={
                screen === "create"
                  ? `create-${creation.revision}`
                  : `edit-${active?.id}`
              }
              projectId={projectId}
              topic={screen === "edit" ? (active ?? undefined) : undefined}
              initialObjects={
                screen === "create" ? creation.objects : undefined
              }
              options={options}
              members={members}
              labelSuggestions={[
                ...new Set(topics.flatMap((item) => item.labels)),
              ].sort((left, right) => left.localeCompare(right, "fr"))}
              selection={selection}
              queryObjects={queryObjects}
              previewObjects={previewObjects}
              capture={capture}
              canCapture={canCapture}
              upload={(view) => uploadViewpoint(projectId, view)}
              onSaved={saved}
              onCancel={() => setScreen(screen === "edit" ? "detail" : "list")}
            />
          </>
        ) : screen === "detail" && active ? (
          <BcfTopicDetail
            key={active.id}
            projectId={projectId}
            active={active}
            permissions={permissions}
            members={members}
            canCapture={canCapture}
            capture={capture}
            focusObject={focusObject}
            queryObjects={queryObjects}
            onSaved={saved}
            onApply={safeApply}
            onBack={backToList}
            onEdit={() => setScreen("edit")}
            onError={setError}
          />
        ) : (
          <TopicList
            topics={topics}
            shown={filtered}
            statuses={[
              ...new Set([
                ...options.statuses,
                ...topics.map((topic) => topic.status),
              ]),
            ]}
            members={members}
            filters={{ search, status, assignee }}
            onFiltersChange={(next) => {
              setSearch(next.search);
              setStatus(next.status);
              setAssignee(next.assignee);
            }}
            markers={markers}
            onMarkersChange={(shown) => {
              setMarkers(shown);
              if (!shown) onMarkersChange([]);
            }}
            canCreate={permissions.createTopic}
            onCreate={() => create()}
            onOpen={(id) => void open(id)}
          />
        )}
      </div>
      {screen === "list" ? (
        <footer className={styles.footer}>
          <BcfExchange
            projectId={projectId}
            canImport={permissions.createTopic}
            onImported={() =>
              void readWorkspace().catch(() =>
                setError("Rechargement impossible."),
              )
            }
          />
        </footer>
      ) : null}
    </div>
  );
}
