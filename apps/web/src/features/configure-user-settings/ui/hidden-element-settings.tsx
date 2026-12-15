"use client";

import ToggleSwitch from "@codegouvfr/react-dsfr/ToggleSwitch";
import type { UserSettingsControls } from "../model/use-user-settings";

/** IFC classes left out of the scene and of the explorer. */
export function HiddenElementSettings({
  controls: { settings, change },
}: {
  controls: UserSettingsControls;
}) {
  return (
    <div className="grid gap-4">
      <ToggleSwitch
        label="Masquer les ouvertures"
        helperText="Réservations dans les murs et les dalles (IfcOpeningElement)"
        labelPosition="left"
        showCheckedHint={false}
        checked={settings.hideOpenings}
        onChange={(hideOpenings) => change({ ...settings, hideOpenings })}
      />
      <ToggleSwitch
        label="Masquer les espaces"
        helperText="Volumes des pièces (IfcSpace)"
        labelPosition="left"
        showCheckedHint={false}
        checked={settings.hideSpaces}
        onChange={(hideSpaces) => change({ ...settings, hideSpaces })}
      />
    </div>
  );
}
