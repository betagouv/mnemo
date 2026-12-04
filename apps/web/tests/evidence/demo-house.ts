import { fileURLToPath } from "node:url";

import type { BcfArchiveExportTopic } from "@mnemo/bcf-adapter";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/demo-maison/${name}`, import.meta.url));

/**
 * The six federated models of the demo house, in upload order: the first
 * georeferenced model fixes the project frame (ADR 0022).
 */
export const demoHouseModels = [
  "01-terrain-lambert93.ifc",
  "02-murs-sud-nord-cc49.ifc",
  "03-murs-est-ouest-utm31n.ifc",
  "04-etage-lambert93-pivote-mm.ifc",
  "05-toiture-cc50.ifc",
  "06-menuiseries-coordonnees-absolues.ifc",
].map((name) => ({ name, path: fixture(name) }));

export const demoHouseSurvey = {
  name: "maison.laz",
  path: fixture("maison.laz"),
};

/** IFC GlobalIds written by generer_ifc.py (fixed seed). */
const element = {
  eastUpperWindowFrame: "3TaSCL5dUnXGnjiQ5ZQ9jA",
  eastUpperWindowPane: "0flVqK1eZPgwyavDcVjpQm",
  chimney: "0N$Fx2QTRB5QdKsnpYkEy3",
  northRoof: "3zFoWPgjM$Qgh3MgOlWKmM",
  entranceDoor: "3GU41LF5QogpsqZdgJxI40",
  westGable: "0nXTn_LSSXJ4yt4wxaU4Cv",
};

const topic = (
  values: Omit<BcfArchiveExportTopic, "viewpoints" | "updatedAt">,
): BcfArchiveExportTopic => ({
  ...values,
  updatedAt: values.createdAt,
  viewpoints: [],
});

export const demoHouseTopics: BcfArchiveExportTopic[] = [
  topic({
    guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4a01",
    title: "Fenêtre est de l'étage : allège trop basse",
    description:
      "L'allège mesure 0,90 m pour un garde-corps exigé à 1,00 m. Relever l'allège ou ajouter une barre d'appui.",
    type: "Issue",
    status: "Open",
    priority: "High",
    authorName: "architecte@example.fr",
    assignedTo: "menuiserie@example.fr",
    labels: ["Menuiseries", "Sécurité"],
    createdAt: "2026-11-02T09:15:00.000Z",
    componentGlobalIds: [
      element.eastUpperWindowFrame,
      element.eastUpperWindowPane,
    ],
    comments: [
      {
        guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4b01",
        authorName: "menuiserie@example.fr",
        comment: "Nous proposons une barre d'appui en acier laqué, à valider.",
        createdAt: "2026-11-04T14:02:00.000Z",
        viewpointGuid: null,
      },
    ],
  }),
  topic({
    guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4a02",
    title: "Cheminée : distance au faîtage à vérifier",
    description:
      "La souche doit dépasser le faîtage de 0,40 m. Contrôler la hauteur relevée avant la pose des tuiles.",
    type: "Request",
    status: "In Progress",
    priority: "Normal",
    authorName: "controle@example.fr",
    labels: ["Toiture"],
    createdAt: "2026-11-05T10:30:00.000Z",
    componentGlobalIds: [element.chimney, element.northRoof],
    comments: [
      {
        guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4b02",
        authorName: "couverture@example.fr",
        comment: "Hauteur mesurée sur le relevé : 0,55 m au-dessus du faîtage.",
        createdAt: "2026-11-06T08:45:00.000Z",
        viewpointGuid: null,
      },
      {
        guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4b03",
        authorName: "controle@example.fr",
        comment: "Conforme sur la maquette, à confirmer sur site.",
        createdAt: "2026-11-06T11:20:00.000Z",
        viewpointGuid: null,
      },
    ],
  }),
  topic({
    guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4a03",
    title: "Porte d'entrée : ressaut du seuil",
    description:
      "Le seuil présente un ressaut de 4 cm. L'accès doit rester sous 2 cm pour les personnes à mobilité réduite.",
    type: "Issue",
    status: "Open",
    priority: "High",
    authorName: "architecte@example.fr",
    labels: ["Accessibilité"],
    createdAt: "2026-11-08T16:05:00.000Z",
    componentGlobalIds: [element.entranceDoor],
    comments: [],
  }),
  topic({
    guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4a04",
    title: "Pignon ouest : fissure d'enduit relevée",
    description:
      "Fissure visible sur le nuage de points, traitée par l'entreprise de façade.",
    type: "Information",
    status: "Resolved",
    priority: "Low",
    authorName: "facade@example.fr",
    labels: ["Façade"],
    createdAt: "2026-10-28T13:40:00.000Z",
    componentGlobalIds: [element.westGable],
    comments: [
      {
        guid: "6f1c2b8e-1d0a-4c55-9a51-0b7f3e2d4b04",
        authorName: "facade@example.fr",
        comment: "Rebouchage et reprise de l'enduit faits le 30 octobre.",
        createdAt: "2026-10-30T17:10:00.000Z",
        viewpointGuid: null,
      },
    ],
  }),
];
