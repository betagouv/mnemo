import { useSyncExternalStore } from "react";

export type DocumentFullscreen =
  | { supported: false }
  | { supported: true; active: boolean; toggle: () => void };

/** Fullscreen of the whole page, so DSFR dialogs and menus stay visible. */
export function useDocumentFullscreen(): DocumentFullscreen {
  const supported = useSyncExternalStore(
    subscribeToNothing,
    () => document.fullscreenEnabled,
    () => false,
  );
  const active = useSyncExternalStore(
    subscribeToFullscreenChange,
    () => document.fullscreenElement !== null,
    () => false,
  );
  if (!supported) return { supported: false };
  return { supported: true, active, toggle: toggleFullscreen };
}

function toggleFullscreen() {
  const request = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  // A refusal by the browser leaves the page as it was, which the button shows.
  request.catch(() => undefined);
}

function subscribeToFullscreenChange(onChange: () => void) {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

function subscribeToNothing() {
  return () => {};
}
