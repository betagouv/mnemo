import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("cube de vue", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const cube = page.getByRole("navigation", {
    name: "Orientation de la vue 3D",
  });
  const themes = ["light", "dark"] as const;
  await evidence.capture("cube", { target: cube, themes: [...themes] });

  // The section box arrows share the cube's axis colours.
  await page.getByRole("button", { name: "Coupes", exact: true }).click();
  await page
    .getByRole("group", { name: "Type de coupe" })
    .getByText("Boîte", { exact: true })
    .click();
  await expect(page.locator("[data-box-handle]").first()).toBeVisible();
  await evidence.capture("cube-et-boite-de-coupe", { themes: [...themes] });
});
