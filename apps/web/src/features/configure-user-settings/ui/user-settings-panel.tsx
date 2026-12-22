"use client";

import Accordion from "@codegouvfr/react-dsfr/Accordion";
import Alert from "@codegouvfr/react-dsfr/Alert";
import type { UserSettingsControls } from "../model/use-user-settings";
import { DisplaySettings } from "./display-settings";
import { HiddenElementSettings } from "./hidden-element-settings";
import { IsolationContextSettings } from "./isolation-context-settings";

/** One accordion per family of settings. */
export function UserSettingsPanel({
  controls,
}: {
  controls: UserSettingsControls;
}) {
  return (
    <div className="p-4">
      <p className="fr-hint-text">
        Ces réglages sont propres à votre compte et s’appliquent à tous vos
        dossiers.
      </p>
      {controls.error ? (
        <Alert
          className="fr-mb-2w"
          severity="error"
          small
          description={controls.error}
        />
      ) : null}
      <div className="fr-accordions-group">
        <Accordion label="Affichage 3D" defaultExpanded>
          <DisplaySettings controls={controls} />
        </Accordion>
        <Accordion label="Éléments masqués">
          <HiddenElementSettings controls={controls} />
        </Accordion>
        <Accordion label="Contexte d’isolement">
          <IsolationContextSettings controls={controls} />
        </Accordion>
      </div>
    </div>
  );
}
