"use client";

import type { UserSettings } from "@mnemo/contracts/user-settings";
import { useEffect, useRef, useState } from "react";
import { saveUserSettings } from "@/server/user-settings/actions";
import type { UserSettingsViewer } from "./viewer-target";

const saveFailure =
  "Impossible d'enregistrer vos réglages. Ils s'appliquent jusqu'à la fermeture de cette page.";

export type UserSettingsControls = {
  settings: UserSettings;
  /** Why the last change is not saved; it stays applied on this page. */
  error: string | null;
  change: (next: UserSettings) => void;
};

/** Applies the account's settings to the viewer at once, then saves them. */
export function useUserSettings(
  getViewer: () => UserSettingsViewer | null,
  initial: UserSettings,
): UserSettingsControls {
  const [settings, setSettings] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getViewer()?.applyUserSettings(settings);
  }, [getViewer, settings]);

  const latest = useRef(initial);
  const saving = useRef(false);

  /** Saves the latest settings; a slider sends many changes, only the last one waits. */
  const saveLatest = async () => {
    if (saving.current) return;
    saving.current = true;
    let sent: UserSettings;
    let failure: string | null;
    do {
      sent = latest.current;
      const result = await saveUserSettings(sent).catch(() => ({
        error: saveFailure,
      }));
      failure = result.error ?? null;
    } while (latest.current !== sent);
    saving.current = false;
    setError(failure);
  };

  const change = (next: UserSettings) => {
    latest.current = next;
    setSettings(next);
    setError(null);
    void saveLatest();
  };

  return { settings, error, change };
}
