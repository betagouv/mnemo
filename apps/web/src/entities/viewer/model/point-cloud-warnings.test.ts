import { describe, expect, it } from "vitest";
import { describePointCloudWarnings } from "./point-cloud-warnings";

describe("point-cloud warnings", () => {
  it("says that a cloud without CRS keeps its own position", () => {
    expect(
      describePointCloudWarnings({ positioningIssues: ["no-georeference"] }),
    ).toEqual([
      "Le fichier ne déclare aucun système de coordonnées : le relevé n’est pas recalé sur les maquettes et garde sa position propre.",
    ]);
  });

  it("has nothing to say about a placed cloud", () => {
    expect(describePointCloudWarnings({ positioningIssues: [] })).toEqual([]);
    expect(describePointCloudWarnings({})).toEqual([]);
  });
});
