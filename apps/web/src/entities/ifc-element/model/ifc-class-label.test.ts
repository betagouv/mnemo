import { describe, expect, it } from "vitest";

import { ifcClassLabel } from "./ifc-class-label";

describe("IFC class labels", () => {
  it("names a class in French, with the IFC name on request", () => {
    expect(ifcClassLabel("IfcOpeningElement")).toBe("Ouvertures");
    expect(ifcClassLabel("IfcOpeningElement", { withIfcName: true })).toBe(
      "Ouvertures (IfcOpeningElement)",
    );
    expect(ifcClassLabel("IfcTendon", { withIfcName: true })).toBe(
      "Tendon (IfcTendon)",
    );
  });
});
