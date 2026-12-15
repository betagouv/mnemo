"use client";

import { SegmentedControl } from "@codegouvfr/react-dsfr/SegmentedControl";
import ToggleSwitch from "@codegouvfr/react-dsfr/ToggleSwitch";
import type {
  DisplayQuality,
  RenderStyle,
} from "@mnemo/contracts/user-settings";
import type { UserSettingsControls } from "../model/use-user-settings";

const renderStyles: { value: RenderStyle; label: string }[] = [
  { value: "color", label: "Couleur" },
  { value: "grayscale", label: "Noir et blanc" },
  { value: "realistic", label: "Réaliste" },
];

const displayQualities: { value: DisplayQuality; label: string }[] = [
  { value: "fluid", label: "Fluide" },
  { value: "balanced", label: "Équilibré" },
  { value: "detailed", label: "Détaillé" },
];

export function DisplaySettings({
  controls: { settings, change },
}: {
  controls: UserSettingsControls;
}) {
  const [color, grayscale, realistic] = renderStyles.map((style) => ({
    label: style.label,
    nativeInputProps: {
      checked: settings.renderStyle === style.value,
      onChange: () => change({ ...settings, renderStyle: style.value }),
    },
  }));
  const [fluid, balanced, detailed] = displayQualities.map((quality) => ({
    label: quality.label,
    nativeInputProps: {
      checked: settings.displayQuality === quality.value,
      onChange: () => change({ ...settings, displayQuality: quality.value }),
    },
  }));
  return (
    <div className="grid gap-4">
      <SegmentedControl
        legend="Style de rendu"
        name="render-style"
        small
        segments={[color, grayscale, realistic]}
      />
      <SegmentedControl
        legend="Qualité d’affichage"
        name="display-quality"
        small
        segments={[fluid, balanced, detailed]}
      />
      <ToggleSwitch
        label="Lignes de séparation"
        labelPosition="left"
        showCheckedHint={false}
        // The black and white style is drawn by its lines.
        disabled={settings.renderStyle === "grayscale"}
        checked={
          settings.separationLines || settings.renderStyle === "grayscale"
        }
        onChange={(separationLines) => change({ ...settings, separationLines })}
      />
      <ToggleSwitch
        label="Ombrage de contact"
        labelPosition="left"
        showCheckedHint={false}
        // The realistic style always shades contact areas.
        disabled={settings.renderStyle === "realistic"}
        checked={
          settings.contactShading || settings.renderStyle === "realistic"
        }
        onChange={(contactShading) => change({ ...settings, contactShading })}
      />
      <ToggleSwitch
        label="Pochage des coupes"
        labelPosition="left"
        showCheckedHint={false}
        checked={settings.sectionCaps}
        onChange={(sectionCaps) => change({ ...settings, sectionCaps })}
      />
    </div>
  );
}
