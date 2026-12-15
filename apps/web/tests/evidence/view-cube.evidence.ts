import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("cube de vue", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const cube = page.getByRole("navigation", {
    name: "Orientation de la vue 3D",
  });
  const themes = ["light", "dark"] as const;
  await evidence.capture("cube", { target: cube, themes: [...themes] });

  // The axis edges follow the cube and show through its faces.
  const facing = cube.locator("[data-axis]").first();
  const azimuth = () =>
    facing.evaluate((edge) =>
      getComputedStyle(edge).getPropertyValue("--camera-azimuth"),
    );
  const initialAzimuth = await azimuth();
  const box = await cube.boundingBox();
  if (!box) throw new Error("The view cube is not displayed");
  const startX = box.x + box.width / 2;
  const startY = box.y + 60;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 90, startY - 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(azimuth).not.toBe(initialAzimuth);
  await evidence.capture("cube-tourne", {
    target: cube,
    themes: [...themes],
  });

  // The section box arrows share the cube's axis colours.
  await page.getByRole("button", { name: "Coupes", exact: true }).click();
  await page
    .getByRole("group", { name: "Type de coupe" })
    .getByText("Boîte", { exact: true })
    .click();
  await expect(page.locator("[data-box-handle]").first()).toBeVisible();
  await evidence.capture("cube-et-boite-de-coupe", { themes: [...themes] });
});
