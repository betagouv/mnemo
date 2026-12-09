"use client";
import { useEffect } from "react";
import type { IfcViewerController } from "@mnemo/ifc-viewer-adapter";

export type ViewerHistoryCommand = "undo" | "redo";

type ShortcutKeys = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

/** Ctrl+Z undoes; Ctrl+Y and Ctrl+Shift+Z redo. Cmd replaces Ctrl on macOS. */
export function historyCommand({
  key,
  ctrlKey,
  metaKey,
  shiftKey,
  altKey,
}: ShortcutKeys): ViewerHistoryCommand | null {
  if (!(ctrlKey || metaKey) || altKey) return null;
  const letter = key.toLowerCase();
  if (letter === "z") return shiftKey ? "redo" : "undo";
  if (letter === "y" && !shiftKey) return "redo";
  return null;
}

const textInputTypes = new Set([
  "text",
  "search",
  "number",
  "email",
  "url",
  "tel",
  "password",
  "date",
  "time",
]);

/** A field keeps its own undo for the text being typed. */
export function editsText(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement)
    return true;
  return target instanceof HTMLInputElement && textInputTypes.has(target.type);
}

/** Undo and redo the viewer's display changes from the keyboard. */
export function useViewerHistoryShortcuts(
  getViewer: () => IfcViewerController | null,
) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = historyCommand(event);
      if (!command || editsText(event.target)) return;
      const viewer = getViewer();
      if (!viewer) return;
      event.preventDefault();
      if (command === "undo") viewer.undoDisplay();
      else viewer.redoDisplay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [getViewer]);
}
