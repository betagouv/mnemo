"use client";

import { createModal } from "@codegouvfr/react-dsfr/Modal";
import { useState } from "react";
import { createPortal } from "react-dom";

type Confirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
};

/** A DSFR confirmation dialog. Each call site needs its own identifier. */
export function createConfirmation(id: string) {
  const modal = createModal({ id, isOpenedByDefault: false });
  return function useConfirmation() {
    const [request, setRequest] = useState<Confirmation | null>(null);
    const element =
      typeof document === "undefined"
        ? null
        : createPortal(
            <modal.Component
              size="small"
              title={request?.title ?? ""}
              titleAs="h2"
              buttons={[
                {
                  children: "Annuler",
                  priority: "secondary",
                  doClosesModal: true,
                },
                {
                  children: request?.confirmLabel ?? "Confirmer",
                  doClosesModal: true,
                  onClick: () => request?.onConfirm(),
                },
              ]}
            >
              <p className="mb-0">{request?.message}</p>
            </modal.Component>,
            document.body,
          );
    return {
      element,
      ask(next: Confirmation) {
        setRequest(next);
        modal.open();
      },
    };
  };
}
