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
