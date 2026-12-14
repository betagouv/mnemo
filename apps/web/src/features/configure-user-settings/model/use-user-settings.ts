"use client";

import type { UserSettings } from "@mnemo/contracts/user-settings";
import { useEffect, useState } from "react";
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

  const change = (next: UserSettings) => {
    setSettings(next);
    setError(null);
    // Next.js runs Server Actions one after the other: the last change is saved last.
    void saveUserSettings(next)
      .catch(() => ({ error: saveFailure }))
      .then((result) => setError(result.error ?? null));
  };

  return { settings, error, change };
}
