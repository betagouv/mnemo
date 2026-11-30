"use client";

import Button from "@codegouvfr/react-dsfr/Button";
import MuiDsfrThemeProvider from "@codegouvfr/react-dsfr/mui";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DataTableDefinition,
  DataTableField,
} from "@mnemo/contracts/data-tables";
import type { ElementReference } from "@mnemo/ifc-viewer-adapter";

import type {
  DataTable,
  DataTableLine,
  DataTableSum,
  DataTableSummaryLine,
  DataTableViewColumn,
} from "../model/data-table";
import {
  moveColumn,
  nextSort,
  toggleGroup,
  toggleTotal,
  withColumns,
} from "../model/definition-edits";
import { displayValue } from "../model/display-value";
import { formatValue } from "../model/format-value";
import styles from "./data-table.module.css";

/** Rows have a fixed height: only those in view are drawn. */
const rowHeight = 40;
const overscan = 12;

type Column = DataTableViewColumn & { index: number };

export function DataTableGrid({
  table,
  definition,
  selectedElements,
  onSelect,
  onChange,
  onFilter,
}: {
  table: DataTable;
  definition: DataTableDefinition;
  selectedElements: readonly ElementReference[];
  onSelect: (element: ElementReference) => void;
  onChange: (changes: Partial<DataTableDefinition>) => void;
  /** Opens a new filter on a column. */
  onFilter: (field: DataTableField, numeric: boolean) => void;
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800 });

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setViewport({ top: element.scrollTop, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A grouped column is read in its group lines, not repeated on each row.
  const columns = useMemo(() => {
    const all = table.columns.map((column, index) => ({ ...column, index }));
    const ungrouped = all.filter(({ id }) => !definition.groupBy.includes(id));
    return ungrouped.length ? ungrouped : all;
  }, [table.columns, definition.groupBy]);
  const lines = useMemo(
    () => visibleLines(table.lines, folded),
    [table.lines, folded],
  );
  const selectedKeys = new Set(selectedElements.map(elementKey));
  const first = Math.max(0, Math.floor(viewport.top / rowHeight) - overscan);
  const last = Math.min(
    lines.length,
    Math.ceil((viewport.top + viewport.height) / rowHeight) + overscan,
  );

  function toggleFold(key: string) {
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  return (
    <div
      className={styles.scroller}
      onScroll={(event) =>
        setViewport({
          top: event.currentTarget.scrollTop,
          height: event.currentTarget.clientHeight,
        })
      }
      ref={scrollRef}
    >
      <table
        aria-label={table.title}
        aria-rowcount={lines.length + 2}
        className={styles.table}
        style={{ minWidth: `${columns.length * 11}rem` }}
      >
        <thead>
          <tr>
            {columns.map((column) => (
              <HeaderCell
                column={column}
                definition={definition}
                key={column.id}
                onChange={onChange}
                onFilter={onFilter}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {first ? (
            <tr aria-hidden="true" style={{ height: first * rowHeight }} />
          ) : null}
          {lines
            .slice(first, last)
            .map((line, offset) =>
              line.kind === "row" ? (
                <ElementRow
                  columns={columns}
                  key={elementKey(line.row)}
                  line={line}
                  selected={selectedKeys.has(elementKey(line.row))}
                  onSelect={onSelect}
                />
              ) : (
                <SummaryRow
                  columns={columns}
                  folded={line.kind === "group" && folded.has(line.key)}
                  key={line.kind === "group" ? line.key : `total-${offset}`}
                  line={line}
                  onToggle={toggleFold}
                />
              ),
            )}
          {lines.length > last ? (
            <tr
              aria-hidden="true"
              style={{ height: (lines.length - last) * rowHeight }}
            />
          ) : null}
        </tbody>
        <tfoot>
          <SummaryRow
            columns={columns}
            folded={false}
            line={{ kind: "total", totals: table.totals }}
          />
        </tfoot>
      </table>
    </div>
  );
}

function elementKey({ assetId, expressId }: ElementReference) {
  return `${assetId}:${expressId}`;
}

/** Lines in view: the content of a folded group is left out, and the total is the footer. */
function visibleLines(
  lines: readonly DataTableLine[],
  folded: ReadonlySet<string>,
) {
  const visible: DataTableLine[] = [];
  let foldedLevel: number | null = null;
  for (const line of lines) {
    if (line.kind === "total") continue;
    if (line.kind === "group") {
      if (foldedLevel !== null && line.level > foldedLevel) continue;
      foldedLevel = folded.has(line.key) ? line.level : null;
      visible.push(line);
    } else if (foldedLevel === null) visible.push(line);
  }
  return visible;
}

function ElementRow({
  line,
  columns,
  selected,
  onSelect,
}: {
  line: Extract<DataTableLine, { kind: "row" }>;
  columns: Column[];
  selected: boolean;
  onSelect: (element: ElementReference) => void;
}) {
  return (
    <tr
      className={styles.row}
      data-selected={selected || undefined}
      onClick={() => onSelect(line.row)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(line.row);
      }}
      tabIndex={0}
    >
      {columns.map((column, position) => {
        const value = line.row.values[column.index]!;
        const text = displayValue(column, value);
        return (
          <td
            data-numeric={column.numeric || undefined}
            key={column.id}
            title={text}
          >
            {position === 0 && selected ? (
              <span className="fr-sr-only">Sélectionné : </span>
            ) : null}
            {value === null ? (
              <span className={styles.empty}>
                <span aria-hidden="true">—</span>
                <span className="fr-sr-only">Non renseigné</span>
              </span>
            ) : (
              text
            )}
          </td>
        );
      })}
    </tr>
  );
}

function SummaryRow({
  line,
  columns,
  folded,
  onToggle,
}: {
  line: DataTableSummaryLine;
  columns: Column[];
  folded: boolean;
  onToggle?: (key: string) => void;
}) {
  // The title spreads up to the first column that carries a sum.
  const firstSum = columns.findIndex(
    ({ index }) => line.totals.sums[index] !== null,
  );
  const span = firstSum < 0 ? columns.length : Math.max(firstSum, 1);
  const count = line.totals.count.toLocaleString("fr-FR");
  // A short count: the title often shares a narrow column.
  const elements = (
    <>
      <span aria-hidden="true">({count})</span>
      <span className="fr-sr-only">
        {`${count} élément${line.totals.count > 1 ? "s" : ""}`}
      </span>
    </>
  );
  const title =
    line.kind === "group" ? (
      <>
        <span className={styles.groupColumn}>{line.columnLabel} :</span>{" "}
        <strong>{line.label}</strong>{" "}
        <span className={styles.groupCount}>{elements}</span>
      </>
    ) : (
      <>
        <strong>Total</strong>{" "}
        <span className={styles.groupCount}>{elements}</span>
      </>
    );
  return (
    <tr
      className={line.kind === "group" ? styles.group : styles.total}
      data-level={line.kind === "group" ? line.level : undefined}
    >
      <td colSpan={span}>
        <span
          className={styles.summaryTitle}
          style={{
            paddingInlineStart:
              line.kind === "group" ? `${line.level * 1.5}rem` : undefined,
          }}
        >
          {line.kind === "group" && onToggle ? (
            <button
              aria-expanded={!folded}
              className={styles.fold}
              onClick={() => onToggle(line.key)}
              type="button"
            >
              <span
                aria-hidden="true"
                className={`fr-icon--sm ${folded ? "fr-icon-arrow-right-s-line" : "fr-icon-arrow-down-s-line"}`}
              />
              {title}
            </button>
          ) : (
            title
          )}
          {firstSum === 0 ? (
            <Sum
              count={line.totals.count}
              sum={line.totals.sums[columns[0]!.index]!}
            />
          ) : null}
        </span>
      </td>
      {columns.slice(span).map((column) => {
        const sum = line.totals.sums[column.index];
        return (
          <td data-numeric key={column.id}>
            {sum ? <Sum count={line.totals.count} sum={sum} /> : null}
          </td>
        );
      })}
    </tr>
  );
}

function Sum({ sum, count }: { sum: DataTableSum; count: number }) {
  return (
    <span className={styles.sum}>
      {formatValue(sum.value)}
      {sum.filled < count ? (
        <small title="Les éléments sans valeur ne comptent pas dans la somme.">
          {sum.filled.toLocaleString("fr-FR")} renseignés
        </small>
      ) : null}
    </span>
  );
}

function HeaderCell({
  column,
  definition,
  onChange,
  onFilter,
}: {
  column: Column;
  definition: DataTableDefinition;
  onChange: (changes: Partial<DataTableDefinition>) => void;
  onFilter: (field: DataTableField, numeric: boolean) => void;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const { id, label, unit, numeric } = column;
  const sort = definition.sort?.columnId === id ? definition.sort : null;
  const totalled = definition.totals.includes(id);
  const title = unit ? `${label} (${unit})` : label;
  const close = () => setMenu(null);
  const act = (changes: Partial<DataTableDefinition>) => {
    close();
    onChange(changes);
  };

  if (renaming !== null) {
    const commit = () => {
      if (renaming.trim())
        onChange({
          columns: definition.columns.map((item) =>
            item.id === id ? { ...item, label: renaming.trim() } : item,
          ),
        });
      setRenaming(null);
    };
    return (
      <th data-numeric={numeric || undefined} scope="col">
        <input
          aria-label={`Nouveau nom de la colonne ${label}`}
          autoFocus
          className={`fr-input ${styles.renameInput}`}
          maxLength={160}
          onBlur={commit}
          onChange={(event) => setRenaming(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") setRenaming(null);
          }}
          value={renaming}
        />
      </th>
    );
  }

  return (
    <th
      aria-sort={
        sort
          ? sort.direction === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
      data-numeric={numeric || undefined}
      scope="col"
    >
      <div className={styles.headerCell}>
        <button
          className={styles.sortButton}
          onClick={() => onChange(nextSort(definition, id))}
          title={`Trier par ${label}`}
          type="button"
        >
          <span className={styles.headerLabel}>{title}</span>
          {totalled ? <span className={styles.sigma}>Σ</span> : null}
          {sort ? (
            <span
              aria-hidden="true"
              className={`fr-icon--sm ${
                sort.direction === "asc"
                  ? "fr-icon-arrow-up-line"
                  : "fr-icon-arrow-down-line"
              }`}
            />
          ) : null}
        </button>
        <Button
          className={styles.menuButton}
          iconId="ri-more-2-fill"
          nativeButtonProps={{
            "aria-haspopup": "menu",
            "aria-expanded": Boolean(menu),
          }}
          onClick={(event) => setMenu(event.currentTarget)}
          priority="tertiary no outline"
          size="small"
          title={`Options de la colonne ${label}`}
        />
      </div>
      <MuiDsfrThemeProvider>
        <Menu anchorEl={menu} onClose={close} open={Boolean(menu)}>
          <MenuItem
            onClick={() => act({ sort: { columnId: id, direction: "asc" } })}
            selected={sort?.direction === "asc"}
          >
            Trier par ordre croissant
          </MenuItem>
          <MenuItem
            onClick={() => act({ sort: { columnId: id, direction: "desc" } })}
            selected={sort?.direction === "desc"}
          >
            Trier par ordre décroissant
          </MenuItem>
          {sort ? (
            <MenuItem divider onClick={() => act({ sort: null })}>
              Retirer le tri
            </MenuItem>
          ) : null}
          <MenuItem
            onClick={() => {
              close();
              onFilter(column.field, numeric);
            }}
          >
            Filtrer…
          </MenuItem>
          <MenuItem onClick={() => act(toggleGroup(definition, id))}>
            Regrouper par cette colonne
          </MenuItem>
          {numeric ? (
            <MenuItem onClick={() => act(toggleTotal(definition, id))}>
              {totalled ? "Masquer la somme (Σ)" : "Afficher la somme (Σ)"}
            </MenuItem>
          ) : null}
          <MenuItem
            divider
            onClick={() => {
              close();
              setRenaming(label);
            }}
          >
            Renommer…
          </MenuItem>
          <MenuItem
            disabled={definition.columns[0]?.id === id}
            onClick={() => act(moveColumn(definition, id, -1))}
          >
            Déplacer vers la gauche
          </MenuItem>
          <MenuItem
            disabled={definition.columns.at(-1)?.id === id}
            onClick={() => act(moveColumn(definition, id, 1))}
          >
            Déplacer vers la droite
          </MenuItem>
          <MenuItem
            onClick={() =>
              act(
                withColumns(
                  definition,
                  definition.columns.filter((item) => item.id !== id),
                ),
              )
            }
          >
            Retirer la colonne
          </MenuItem>
        </Menu>
      </MuiDsfrThemeProvider>
    </th>
  );
}
