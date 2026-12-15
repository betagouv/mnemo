"use client";

import { useEffect, useRef } from "react";

import type {
  IfcViewerController,
  IfcViewerPhase,
} from "@mnemo/ifc-viewer-adapter";

import styles from "./navigation-anchor-marker.module.css";

/**
 * Shows what a rotation, a pan or a zoom holds on to. The position stays
 * outside React state so that a gesture never rerenders the viewer.
 */
export function NavigationAnchorMarker({
  getViewer,
  phase,
}: {
  getViewer: () => IfcViewerController | null;
  phase: IfcViewerPhase;
}) {
  const markerRef = useRef<HTMLDivElement>(null);

  useEffect(
    () =>
      getViewer()?.subscribeNavigationAnchor((anchor) => {
        const marker = markerRef.current;
        if (!marker) return;
        marker.dataset.visible = String(anchor !== null);
        // A hidden marker fades out where the gesture left it.
        if (anchor) marker.style.translate = `${anchor.x}px ${anchor.y}px`;
      }),
    [getViewer, phase],
  );

  return (
    <div
      aria-hidden="true"
      className={styles.marker}
      data-testid="navigation-anchor"
      data-visible="false"
      ref={markerRef}
    />
  );
}
