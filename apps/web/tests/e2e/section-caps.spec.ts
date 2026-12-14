import { fileURLToPath } from "node:url";

import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

const fixture = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);

test.use({ viewport: { width: 1440, height: 1000 } });

/** Pixels of the canvas in the paper colour of IFC-Lite's cap fill (#ebe0c7). */
async function paperPixels(page: Page, canvas: Locator) {
  const png = (await canvas.screenshot()).toString("base64");
  return page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
      "2d",
    )!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (
        Math.abs(data[offset]! - 235) < 10 &&
        Math.abs(data[offset + 1]! - 224) < 10 &&
        Math.abs(data[offset + 2]! - 199) < 10
      )
        count += 1;
    }
    return count;
  }, png);
}

/** The count once two successive captures agree: the cut is computed after the frame. */
async function settledPaperPixels(page: Page, canvas: Locator) {
  let previous = -1;
  let current = await paperPixels(page, canvas);
  await expect
    .poll(
      async () => {
        previous = current;
        current = await paperPixels(page, canvas);
        return current === previous;
      },
      { timeout: 60_000, intervals: [300] },
    )
    .toBe(true);
  return current;
}

/** A cap fills at least this many pixels more than the hollow cut. */
const filled = 200;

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
  const openSections = () =>
    toolBar.getByRole("button", { name: "Coupes", exact: true }).click();
  const top = page.getByLabel("Haut (m)", { exact: true });
  /** A box whose top face crosses the walls of the house. */
  const cutWithBox = async (metres: number) => {
    await openSections();
    await cutType.getByText("Boîte", { exact: true }).click();
    if (!(await top.isVisible()))
      await page
        .getByRole("button", {
          name: "Position précise des faces",
          exact: true,
        })
        .click();
    await top.click();
    for (let metre = 0; metre < metres; metre += 1)
      await top.press("Shift+ArrowDown");
    await top.blur();
  };
  const paper = () => paperPixels(page, canvas);

  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    const original = await canvas.elementHandle();

    // The cut surfaces of a box are filled without any setting.
    await cutWithBox(2);
    await openSettings();
    await expect(capSwitch).toBeChecked();
    const boxFilled = await settledPaperPixels(page, canvas);
    await switchCaps(false);
    await expect
      .poll(paper, { timeout: 60_000 })
      .toBeLessThan(boxFilled - filled);
    const boxHollow = await settledPaperPixels(page, canvas);
    await switchCaps(true);
    await expect
      .poll(paper, { timeout: 60_000 })
      .toBeGreaterThan(boxHollow + filled);

    // The caps follow the face: lower, the cut crosses the house elsewhere.
    await cutWithBox(1);
    await openSettings();
    await expect
      .poll(
        async () => {
          const moved = await paper();
          return moved !== boxFilled && moved > boxHollow;
        },
        { timeout: 60_000 },
      )
      .toBe(true);

    // A plane picked on a face, then pushed into the house, is filled too.
    await openSections();
    await cutType.getByText("Plan", { exact: true }).click();
    await expect(
      page.getByText("Cliquez sur une face de la maquette."),
    ).toBeVisible();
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
    await openSettings();
    const planeFilled = await settledPaperPixels(page, canvas);
    await switchCaps(false);
    await expect
      .poll(paper, { timeout: 60_000 })
      .toBeLessThan(planeFilled - filled);
    // The renderer stays mounted through cuts and setting changes.
    expect(
      await canvas.evaluate((node, prior) => node === prior, original),
    ).toBe(true);

    // Turned off, the switch is kept: after a reload the same box is hollow.
    await page.reload();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    await cutWithBox(2);
    await openSettings();
    await expect(capSwitch).not.toBeChecked();
    const reloadedHollow = await settledPaperPixels(page, canvas);
    await switchCaps(true);
    await expect
      .poll(paper, { timeout: 60_000 })
      .toBeGreaterThan(reloadedHollow + filled);
  } finally {
    // The setting belongs to the account shared by the suite.
    if (await canvas.isVisible()) {
      if (!(await capSwitch.isVisible())) await openSettings();
      if (!(await capSwitch.isChecked())) await switchCaps(true);
    }
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
