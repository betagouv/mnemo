import type {
  DataTableDefinition,
  DataTableField,
} from "@mnemo/contracts/data-tables";
import type { ElementField } from "@mnemo/ifc-viewer-adapter";

type TemplateColumn = {
  label: string;
  /** Authoring tools name the same value differently: the first match wins. */
  candidates: { source: DataTableField["source"]; name: RegExp }[];
  /** Kept as an empty column when the file has no match: the gap is worth showing. */
  fallback?: DataTableField;
  group?: boolean;
  total?: boolean;
};

export type DataTableTemplate = {
  id: string;
  name: string;
  description: string;
  ifcClasses: string[];
  columns: TemplateColumn[];
};

const storey: TemplateColumn = {
  label: "Niveau",
  candidates: [{ source: "location", name: /^Storey$/ }],
  group: true,
};
const name: TemplateColumn = {
  label: "Nom",
  candidates: [{ source: "attribute", name: /^Name$/ }],
};
const objectType: TemplateColumn = {
  label: "Type",
  candidates: [{ source: "attribute", name: /^ObjectType$/ }],
};
const width: TemplateColumn = {
  label: "Largeur",
  candidates: [
    { source: "attribute", name: /^OverallWidth$/ },
    { source: "quantity", name: /^Width$/ },
    { source: "property", name: /^(Width|Largeur)$/ },
  ],
};
const height: TemplateColumn = {
  label: "Hauteur",
  candidates: [
    { source: "attribute", name: /^OverallHeight$/ },
    { source: "quantity", name: /^Height$/ },
    { source: "property", name: /^(Height|Hauteur)$/ },
  ],
};

function commonProperty(label: string, set: string, property: string) {
  return {
    label,
    candidates: [
      { source: "property" as const, name: new RegExp(`^${property}$`) },
    ],
    fallback: { source: "property" as const, set, name: property },
  };
}

export const dataTableTemplates: DataTableTemplate[] = [
  {
    id: "rooms",
    name: "Pièces et surfaces",
    description:
      "Numéro, nom et surface de chaque pièce, avec la somme par niveau.",
    ifcClasses: ["IfcSpace"],
    columns: [
      storey,
      { ...name, label: "Numéro" },
      {
        label: "Nom",
        candidates: [
          { source: "attribute", name: /^LongName$/ },
          { source: "property", name: /^(Nom|Name|RoomName)$/ },
        ],
      },
      {
        label: "Surface",
        candidates: [
          { source: "quantity", name: /^NetFloorArea$/ },
          { source: "quantity", name: /^GrossFloorArea$/ },
          { source: "quantity", name: /area/i },
          { source: "property", name: /^(Surface|Area|NetPlannedArea)$/ },
        ],
        fallback: {
          source: "quantity",
          set: "Qto_SpaceBaseQuantities",
          name: "NetFloorArea",
        },
        total: true,
      },
    ],
  },
  {
    id: "doors",
    name: "Portes",
    description: "Dimensions, résistance au feu et acoustique, par niveau.",
    ifcClasses: ["IfcDoor"],
    columns: [
      storey,
      name,
      objectType,
      width,
      height,
      commonProperty("Résistance au feu", "Pset_DoorCommon", "FireRating"),
      commonProperty("Acoustique", "Pset_DoorCommon", "AcousticRating"),
    ],
  },
  {
    id: "windows",
    name: "Fenêtres",
    description: "Dimensions et performance thermique, par niveau.",
    ifcClasses: ["IfcWindow"],
    columns: [
      storey,
      name,
      objectType,
      width,
      height,
      commonProperty(
        "Performance thermique",
        "Pset_WindowCommon",
        "ThermalTransmittance",
      ),
    ],
  },
  {
    id: "walls",
    name: "Murs",
    description:
      "Sommes des longueurs et des surfaces, porteurs et résistance au feu.",
    ifcClasses: ["IfcWall", "IfcWallStandardCase"],
    columns: [
      storey,
      name,
      {
        label: "Longueur",
        candidates: [
          { source: "quantity", name: /^Length$/ },
          { source: "property", name: /^(Length|Longueur)$/ },
        ],
        total: true,
      },
      {
        label: "Surface",
        candidates: [
          { source: "quantity", name: /^NetSideArea$/ },
          { source: "quantity", name: /^GrossSideArea$/ },
          { source: "property", name: /^(Surface|Area)$/ },
        ],
        total: true,
      },
      commonProperty("Porteur", "Pset_WallCommon", "LoadBearing"),
      commonProperty("Résistance au feu", "Pset_WallCommon", "FireRating"),
    ],
  },
];

/** The most filled field among the first candidate that matches. */
function findField(
  { candidates, fallback }: TemplateColumn,
  fields: readonly ElementField[],
) {
  for (const { source, name } of candidates) {
    const [best] = fields
      .filter(({ field }) => field.source === source && name.test(field.name))
      .toSorted((left, right) => right.filled - left.filled);
    if (best) return best.field;
  }
  return fallback;
}

export function createDefinition(
  template: DataTableTemplate | null,
  fields: readonly ElementField[],
): DataTableDefinition {
  const columns = (template?.columns ?? []).flatMap((column) => {
    const field = findField(column, fields);
    return field ? [{ ...column, id: crypto.randomUUID(), field }] : [];
  });
  return {
    ifcClasses: template?.ifcClasses ?? [],
    assetIds: null,
    columns: columns.map(({ id, field, label }) => ({ id, field, label })),
    filters: [],
    groupBy: columns.filter((column) => column.group).map(({ id }) => id),
    showElements: true,
    sort: null,
    totals: columns.filter((column) => column.total).map(({ id }) => id),
  };
}
