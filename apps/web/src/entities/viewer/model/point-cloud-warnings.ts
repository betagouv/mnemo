import type {
  IfcPositioningIssue,
  PointCloudSnapshot,
} from "@mnemo/ifc-viewer-adapter";

function describeIssue(issue: IfcPositioningIssue) {
  switch (issue) {
    case "no-georeference":
      return "Le fichier ne déclare aucun système de coordonnées : le relevé n’est pas recalé sur les maquettes et garde sa position propre.";
    case "unknown-crs":
      return "Le système de coordonnées du fichier n’est pas reconnu comme une projection : le relevé n’est pas recalé sur les maquettes.";
    case "out-of-area":
      return "Les coordonnées du relevé ne correspondent pas au territoire de son système de coordonnées : il n’est pas recalé sur les maquettes.";
    case "missing-grid":
      return "La conversion vers le système du dossier nécessite une grille indisponible : le relevé n’est pas recalé sur les maquettes.";
    case "invalid-conversion":
      return "La conversion vers le système du dossier a échoué : le relevé n’est pas recalé sur les maquettes.";
    case "approximate-datum":
      return "La conversion vers le système du dossier est approchée, à quelques mètres près.";
    case "different-vertical-datum":
      return "La référence d’altitude diffère de celle du dossier : les hauteurs ne sont pas converties.";
    case "site-only":
    case "assumed-map-coordinates":
    case "map-coordinates-without-crs":
      // These describe IFC map conversions, never a point cloud.
      return null;
  }
}

export function describePointCloudWarnings(
  pointCloud: Pick<PointCloudSnapshot, "positioningIssues">,
) {
  return (pointCloud.positioningIssues ?? []).flatMap((issue) => {
    const warning = describeIssue(issue);
    return warning ? [warning] : [];
  });
}
