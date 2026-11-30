const labels: Record<string, string> = {
  IfcBeam: "Poutres",
  IfcBuildingElementPart: "Parties d’éléments",
  IfcBuildingElementProxy: "Éléments génériques",
  IfcCableCarrierSegment: "Chemins de câbles",
  IfcColumn: "Poteaux",
  IfcCovering: "Revêtements",
  IfcCurtainWall: "Murs-rideaux",
  IfcDoor: "Portes",
  IfcDuctSegment: "Gaines",
  IfcElementAssembly: "Assemblages",
  IfcFlowFitting: "Raccords de réseau",
  IfcFlowSegment: "Canalisations",
  IfcFlowTerminal: "Terminaux de réseau",
  IfcFooting: "Fondations",
  IfcFurnishingElement: "Mobilier",
  IfcFurniture: "Meubles",
  IfcLightFixture: "Luminaires",
  IfcMember: "Profilés",
  IfcOpeningElement: "Ouvertures",
  IfcPile: "Pieux",
  IfcPipeSegment: "Tuyaux",
  IfcPlate: "Panneaux",
  IfcRailing: "Garde-corps",
  IfcRamp: "Rampes",
  IfcRampFlight: "Volées de rampe",
  IfcRoof: "Toitures",
  IfcSanitaryTerminal: "Appareils sanitaires",
  IfcSlab: "Dalles",
  IfcSpace: "Pièces",
  IfcStair: "Escaliers",
  IfcStairFlight: "Volées d’escalier",
  IfcWall: "Murs",
  IfcWallStandardCase: "Murs standards",
  IfcWindow: "Fenêtres",
};

/** A French name for an IFC class, optionally followed by the class itself. */
export function ifcClassLabel(
  ifcClass: string,
  { withIfcName = false }: { withIfcName?: boolean } = {},
) {
  const label = labels[ifcClass] ?? ifcClass.replace(/^Ifc/, "");
  return withIfcName ? `${label} (${ifcClass})` : label;
}
