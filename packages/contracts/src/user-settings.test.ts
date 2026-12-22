import { describe, expect, it } from "vitest";
import {
  defaultUserSettings,
  storedUserSettingsSchema,
  userSettingsSchema,
} from "./user-settings";

describe("user settings", () => {
  it("accepts the default settings", () => {
    expect(userSettingsSchema.parse(defaultUserSettings)).toEqual(
      defaultUserSettings,
    );
  });

  it("rejects a render style the application does not offer", () => {
    expect(
      userSettingsSchema.safeParse({
        ...defaultUserSettings,
        renderStyle: "wireframe",
      }).success,
    ).toBe(false);
  });

  it("reads an empty stored document as the default settings", () => {
    expect(storedUserSettingsSchema.parse({})).toEqual(defaultUserSettings);
  });

  it("keeps the stored settings it knows beside one that was removed since", () => {
    expect(
      storedUserSettingsSchema.parse({
        renderStyle: "wireframe",
        displayQuality: "fluid",
      }),
    ).toEqual({ ...defaultUserSettings, displayQuality: "fluid" });
  });

  it("fills the cut surfaces unless a stored document turns them off", () => {
    expect(storedUserSettingsSchema.parse({}).sectionCaps).toBe(true);
    expect(
      storedUserSettingsSchema.parse({ sectionCaps: false }).sectionCaps,
    ).toBe(false);
  });

  it("fills the cut surfaces with a flat tone unless a stored document asks for the hatch", () => {
    expect(storedUserSettingsSchema.parse({}).sectionCapStyle).toBe("solid");
    expect(
      storedUserSettingsSchema.parse({ sectionCapStyle: "hatched" })
        .sectionCapStyle,
    ).toBe("hatched");
  });

  it("reads a cut surface style it no longer knows as the flat tone", () => {
    expect(
      storedUserSettingsSchema.parse({ sectionCapStyle: "brick" })
        .sectionCapStyle,
    ).toBe("solid");
  });

  it("keeps a barely visible isolation context unless a stored document says otherwise", () => {
    expect(storedUserSettingsSchema.parse({})).toMatchObject({
      isolationContext: true,
      isolationContextOpacity: 0.01,
    });
    expect(
      storedUserSettingsSchema.parse({
        isolationContext: false,
        isolationContextOpacity: 0.24,
      }),
    ).toMatchObject({ isolationContext: false, isolationContextOpacity: 0.24 });
  });

  it("reads an isolation context opacity out of range as the default", () => {
    expect(
      storedUserSettingsSchema.parse({ isolationContextOpacity: 0.9 })
        .isolationContextOpacity,
    ).toBe(0.01);
    expect(
      userSettingsSchema.safeParse({
        ...defaultUserSettings,
        isolationContextOpacity: 0.009,
      }).success,
    ).toBe(false);
  });

  it("hides the openings and shows the rooms unless a stored document says otherwise", () => {
    expect(storedUserSettingsSchema.parse({})).toMatchObject({
      hideOpenings: true,
      hideSpaces: false,
    });
    expect(
      storedUserSettingsSchema.parse({ hideOpenings: false, hideSpaces: true }),
    ).toMatchObject({ hideOpenings: false, hideSpaces: true });
  });
});
