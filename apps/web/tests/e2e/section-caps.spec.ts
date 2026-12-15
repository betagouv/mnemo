import { fileURLToPath } from "node:url";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

const fixture = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);

test.use({
  viewport: { width: 1440, height: 1000 },
  // The hosted runners lose the WebGPU device at start-up unless ANGLE is software too.
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader",
      "--use-angle=swiftshader",
      "--disable-vulkan-surface",
      "--ignore-gpu-blocklist",
      "--enable-gpu",
    ],
  },
});

test("fills the cut surfaces, follows the cut and keeps the switch across a reload", async ({
  page,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(60_000);
  const title = `Surfaces coupées ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");

  const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
  const readyCanvas = page.locator(
    'canvas[aria-label^="Vue 3D"][data-phase="ready"]',
  );
  const toolBar = page.getByRole("group", { name: "Outils de la visionneuse" });
  const cutType = page.getByRole("group", { name: "Type de coupe" });
  const settings = page.getByRole("complementary", { name: "Réglages" });
  const capSwitch = settings.getByRole("checkbox", {
    name: "Pochage des coupes",
  });
  const openSettings = async () => {
    await toolBar.getByRole("button", { name: "Réglages" }).click();
    await expect(capSwitch).toBeVisible();
  };
  /** A DSFR switch is toggled through its label; the change is saved at once. */
  const switchCaps = async (shown: boolean) => {
    const saved = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await settings.getByText("Pochage des coupes", { exact: true }).click();
    await expect(capSwitch).toBeChecked({ checked: shown });
    await saved;
    await expect(settings.getByRole("alert")).toHaveCount(0);
  };
  const capStyle = (label: string) =>
    settings.getByRole("radio", { name: label, exact: true });
  const chooseCapStyle = async (label: string) => {
    const saved = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await settings
      .getByRole("group", { name: "Style de pochage" })
      .getByText(label, { exact: true })
      .click();
    await expect(capStyle(label)).toBeChecked();
    await saved;
    await expect(settings.getByRole("alert")).toHaveCount(0);
  };
  const openSections = () =>
    toolBar.getByRole("button", { name: "Coupes", exact: true }).click();
  const top = page.getByLabel("Haut (m)", { exact: true });
  const preciseFaces = page.getByRole("button", {
    name: "Position précise des faces",
    exact: true,
  });
  /** A box whose top face crosses the walls of the house. */
  const cutWithBox = async (metres: number) => {
    // The tool button closes its panel when it is already open.
    if (!(await cutType.isVisible())) await openSections();
    await cutType.getByText("Boîte", { exact: true }).click();
    if (!(await top.isVisible())) {
      // A slow GPU reports the scene ready before its bounds: fit again until the box exists.
      await expect(async () => {
        if (!(await preciseFaces.isVisible()))
          await page
            .getByRole("button", { name: "Ajuster à la maquette" })
            .click();
        await expect(preciseFaces).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 120_000 });
      await preciseFaces.click();
    }
    await top.click();
    for (let metre = 0; metre < metres; metre += 1)
      await top.press("Shift+ArrowDown");
    await top.blur();
  };
  /**
   * How many cut polygons the viewer fills. A software GPU leaves the canvas
   * blank in captures, so the pixels themselves are shown by the evidence
   * scenario, not asserted here.
   */
  const filledSurfaces = async () =>
    Number(await canvas.getAttribute("data-section-caps"));
  const waitForFill = async () => {
    await expect.poll(filledSurfaces, { timeout: 120_000 }).toBeGreaterThan(0);
    return filledSurfaces();
  };

  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    const original = await canvas.elementHandle();
    expect(await filledSurfaces()).toBe(0);

    // The cut surfaces of a box are filled without any setting.
    await cutWithBox(2);
    const upperStorey = await waitForFill();

    // The fill follows the face: lower, it crosses other elements.
    await cutWithBox(2);
    await expect
      .poll(filledSurfaces, { timeout: 120_000 })
      .not.toBe(upperStorey);
    await waitForFill();

    // Picking a face suspends the cut; the plane pushed into the house is filled too.
    await cutType.getByText("Plan", { exact: true }).click();
    await expect(
      page.getByText("Cliquez sur une face de la maquette."),
    ).toBeVisible();
    await expect.poll(filledSurfaces, { timeout: 120_000 }).toBe(0);
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error("Missing viewport");
    await canvas.click({
      position: { x: bounds.width / 2 + 100, y: bounds.height / 2 },
    });
    const planeArrow = page.getByRole("button", {
      name: "Déplacer le plan de coupe",
      exact: true,
    });
    await expect(planeArrow).toBeVisible();
    for (let step = 0; step < 10; step += 1)
      await planeArrow.press("ArrowDown");
    await waitForFill();

    // The switch of the settings empties the cut at once.
    await openSettings();
    await expect(capSwitch).toBeChecked();
    // The style changes the look of the fill, not the surfaces cut.
    await expect(capStyle("Plein")).toBeChecked();
    const filled = await filledSurfaces();
    await chooseCapStyle("Hachuré");
    expect(await filledSurfaces()).toBe(filled);
    await switchCaps(false);
    await expect.poll(filledSurfaces, { timeout: 120_000 }).toBe(0);
    // The renderer stays mounted through cuts and setting changes.
    expect(
      await canvas.evaluate((node, prior) => node === prior, original),
    ).toBe(true);

    // Turned off, the switch is kept: after a reload the box stays hollow.
    await page.reload();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    await cutWithBox(2);
    await openSettings();
    await expect(capSwitch).not.toBeChecked();
    // The style is kept too, and waits for the fill to choose another.
    await expect(capStyle("Hachuré")).toBeChecked();
    await expect(capStyle("Hachuré")).toBeDisabled();
    expect(await filledSurfaces()).toBe(0);
    await switchCaps(true);
    await waitForFill();
    await chooseCapStyle("Plein");
  } catch (error) {
    // Shown even if the cleanup below fails in turn.
    console.error(error);
    throw error;
  } finally {
    // The setting belongs to the account shared by the suite; a reload closes every panel.
    await page.goto(`${href}/viewer`);
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    await openSettings();
    if (!(await capSwitch.isChecked())) await switchCaps(true);
    if (!(await capStyle("Plein").isChecked())) await chooseCapStyle("Plein");
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
