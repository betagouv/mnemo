import type { DataTableField } from "@mnemo/contracts/data-tables";

const attributeLabels: Record<string, string> = {
  Class: "Catégorie",
  CompositionType: "Composition",
  Description: "Description",
  GlobalId: "Identifiant IFC",
  LongName: "Nom long",
  Name: "Nom",
  NumberOfRisers: "Nombre de contremarches",
  NumberOfTreads: "Nombre de marches",
  ObjectType: "Type",
  OverallHeight: "Hauteur",
  OverallWidth: "Largeur",
  PredefinedType: "Type prédéfini",
  RiserHeight: "Hauteur de marche",
  Tag: "Repère",
  TreadLength: "Giron",
};

const locationLabels: Record<string, string> = {
  Building: "Bâtiment",
  Storey: "Niveau",
};

export function fieldLabel({ source, name }: DataTableField) {
  switch (source) {
    case "attribute":
      return attributeLabels[name] ?? name;
    case "location":
      return locationLabels[name] ?? name;
    case "material":
      return "Matériaux";
    case "classification":
      return "Classification";
    case "model":
      return "Maquette";
    case "property":
    case "quantity":
      return name;
  }
}

/** The family of a field, to browse the fields of a file. */
export function fieldGroup({ source }: DataTableField) {
  switch (source) {
    case "attribute":
      return "Identification";
    case "location":
    case "model":
      return "Localisation";
    case "material":
    case "classification":
      return "Matériaux et classifications";
    case "property":
      return "Propriétés";
    case "quantity":
      return "Quantités";
  }
}

/** Where the field comes from, to tell homonyms apart. */
export function fieldOrigin(field: DataTableField) {
  return field.source === "property" || field.source === "quantity"
    ? `${fieldGroup(field)} · ${field.set}`
    : fieldGroup(field);
}
