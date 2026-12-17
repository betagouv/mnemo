"use client";

import Range from "@codegouvfr/react-dsfr/Range";
import ToggleSwitch from "@codegouvfr/react-dsfr/ToggleSwitch";
import {
  MAX_ISOLATION_CONTEXT_OPACITY,
  MIN_ISOLATION_CONTEXT_OPACITY,
} from "@mnemo/contracts/user-settings";
import type { UserSettingsControls } from "../model/use-user-settings";

/** What an isolation does with the elements it leaves out. */
export function IsolationContextSettings({
  controls: { settings, change },
}: {
  controls: UserSettingsControls;
}) {
  return (
    <div className="grid gap-4">
      <ToggleSwitch
        label="Garder le reste en transparence"
        helperText="Lors d’une isolation, les autres éléments restent visibles en filigrane"
        labelPosition="left"
        showCheckedHint={false}
        checked={settings.isolationContext}
        onChange={(isolationContext) =>
          change({ ...settings, isolationContext })
        }
      />
      <Range
        small
        label="Opacité du contexte"
        min={MIN_ISOLATION_CONTEXT_OPACITY * 100}
        max={MAX_ISOLATION_CONTEXT_OPACITY * 100}
        suffix=" %"
        disabled={!settings.isolationContext}
        nativeInputProps={{
          value: Math.round(settings.isolationContextOpacity * 100),
          onChange: (event) =>
            change({
              ...settings,
              isolationContextOpacity: Number(event.target.value) / 100,
            }),
        }}
      />
    </div>
  );
}
