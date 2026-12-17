"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { IfcVisualPlan } from "@mnemo/ifc-viewer-adapter";
import type {
  BimFilterPresets,
  BimFilterGroup,
  BimFilterSettings,
} from "@mnemo/contracts/bim-filters";
import type { BimFilterModel } from "./bim-filter-model";
import type { BimFilterControls } from "./bim-filter-controls";
import type { BimFilterViewer } from "./viewer-target";
import { buildBimFilterPlan } from "./bim-filter-rules";
import { haveSameBimFilterEffects } from "./bim-filter-groups";

export function useBimFilterRules(
  getViewer: () => BimFilterViewer | null,
  models: BimFilterModel[],
  initial: BimFilterSettings,
  onChange: (settings: BimFilterSettings) => void,
) {
  const [settings, setSettings] = useState(initial);
  const current = useRef(initial);
  const base = useRef<IfcVisualPlan | null>(null);
  const applying = useRef(false);
  function publish(next: BimFilterSettings) {
    current.current = next;
    setSettings(next);
    onChange(next);
  }
  const applyCurrentFilters = useEffectEvent(() => {
    const viewer = getViewer();
    if (!viewer) return;
    applying.current = true;
    try {
      viewer.applyVisualPlan(
        buildBimFilterPlan(current.current, models, viewer, base.current ?? {}),
        { preserveSelectionIsolation: true },
      );
    } finally {
      applying.current = false;
    }
  });
  const onExternalVisualChange = useEffectEvent(() => {
    publish({
      ...current.current,
      presets: undefined,
      groups: current.current.groups.map((group) => ({
        ...group,
        enabled: false,
      })),
    });
  });
  useEffect(() => {
    const viewer = getViewer();
    if (!viewer) return;
    base.current ??= viewer.getVisualPlan();
    let lastRevision = viewer.getSnapshot().visualRevision;
    const unsubscribe = viewer.subscribe((snapshot) => {
      if (snapshot.visualRevision === lastRevision) return;
      lastRevision = snapshot.visualRevision;
      if (applying.current) return;
      // Scene resets retain definitions and disable effects.
      base.current = viewer.getVisualPlan();
      onExternalVisualChange();
    });
    return () => {
      unsubscribe();
    };
  }, [getViewer]);
  const loadedModels = models
    .filter((model) => model.catalog)
    .map((model) => model.assetId)
    .join(",");
  useEffect(() => {
    applyCurrentFilters();
  }, [getViewer, loadedModels]);

  function changeGroups(groups: BimFilterGroup[]) {
    change({ ...current.current, groups });
  }

  function changePresets(presets: BimFilterPresets) {
    change({ ...current.current, presets });
  }

  function change(next: BimFilterSettings) {
    const viewer = getViewer();
    if (!viewer) return;
    if (!haveSameBimFilterEffects(current.current, next)) {
      applying.current = true;
      try {
        viewer.applyVisualPlan(
          buildBimFilterPlan(next, models, viewer, base.current ?? {}),
        );
      } finally {
        applying.current = false;
      }
    }
    publish(next);
  }

  // A step of the history runs long after the render that recorded it.
  const latestChange = useRef(change);
  useEffect(() => {
    latestChange.current = change;
  });

  /**
   * Removes filters in one step of the display history. Undo and redo are
   * commands on the settings of that moment, so that edits made since stay.
   */
  function reset(
    label: string,
    remove: (settings: BimFilterSettings) => BimFilterSettings,
    restore: (
      settings: BimFilterSettings,
      removed: BimFilterSettings,
    ) => BimFilterSettings,
  ) {
    const viewer = getViewer();
    if (!viewer) return;
    const removed = current.current;
    change(remove(removed));
    viewer.recordDisplayChange({
      label,
      undo: () => latestChange.current(restore(current.current, removed)),
      redo: () => latestChange.current(remove(current.current)),
    });
  }

  const resetVisuals: BimFilterControls["resetVisuals"] = () => {
    const viewer = getViewer();
    if (!viewer) return null;
    const previousSettings = current.current;
    const previousBase = base.current;
    const previousPlan = viewer.getVisualPlan();
    viewer.resetVisuals();
    const expectedVisual = viewer.getSnapshot().visual;
    const expectedSettings = current.current;
    const canUndo = () =>
      getViewer() === viewer &&
      viewer.getSnapshot().visual === expectedVisual &&
      current.current === expectedSettings;
    return {
      canUndo,
      undo() {
        if (!canUndo()) return;
        applying.current = true;
        try {
          base.current = previousBase;
          viewer.applyVisualPlan(previousPlan);
        } finally {
          applying.current = false;
        }
        publish(previousSettings);
      },
    };
  };
  return { settings, changeGroups, changePresets, reset, resetVisuals };
}
