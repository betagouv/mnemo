import { fileURLToPath } from "node:url";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

const fixture = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);

test.use({ viewport: { width: 1440, height: 1000 } });

test("keeps the render style chosen in the settings across a reload", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const title = `Réglages utilisateur ${Date.now()}`;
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
  const panel = page.getByRole("complementary", { name: "Réglages" });
  const openSettings = async () => {
    await page
      .getByRole("group", { name: "Outils de la visionneuse" })
      .getByRole("button", { name: "Réglages" })
      .click();
    await expect(panel).toBeVisible();
  };
  // A DSFR segment is chosen through its label: the input itself is hidden.
  const choose = (style: string) =>
    panel
      .getByRole("group", { name: "Style de rendu" })
      .locator("label", { hasText: new RegExp(`^${style}`) })
      .click();
  const canvasFilter = () =>
    canvas.evaluate((node) => getComputedStyle(node).filter);
  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    const original = await canvas.elementHandle();

    await openSettings();
    await expect(panel.getByRole("radio", { name: /^Couleur/ })).toBeChecked();
    await choose("Noir et blanc");
    await expect(canvas).toHaveAttribute("data-render-style", "grayscale");
    expect(await canvasFilter()).toBe("grayscale(1)");
    // This style is drawn by its lines: they cannot be turned off.
    await expect(
      panel.getByRole("checkbox", { name: "Lignes de séparation" }),
    ).toBeDisabled();
    await expect(panel.getByRole("alert")).toHaveCount(0);

    await choose("Réaliste");
    await expect(canvas).toHaveAttribute("data-render-style", "realistic");
    expect(await canvasFilter()).toBe("none");
    // The renderer stays mounted through style changes.
    expect(
      await canvas.evaluate((node, prior) => node === prior, original),
    ).toBe(true);

    await choose("Noir et blanc");
    await expect(canvas).toHaveAttribute("data-render-style", "grayscale");
    await panel.getByText("Fluide", { exact: true }).click();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await page.reload();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    await expect(canvas).toHaveAttribute("data-render-style", "grayscale");
    expect(await canvasFilter()).toBe("grayscale(1)");
    await openSettings();
    await expect(
      panel.getByRole("radio", { name: /^Noir et blanc/ }),
    ).toBeChecked();
    await expect(panel.getByRole("radio", { name: "Fluide" })).toBeChecked();
  } finally {
    // The setting belongs to the account shared by the suite.
    if (await canvas.isVisible()) {
      if (!(await panel.isVisible())) await openSettings();
      await choose("Couleur");
      await panel.getByText("Détaillé", { exact: true }).click();
      await expect(canvas).toHaveAttribute("data-render-style", "color");
      await expect(panel.getByRole("alert")).toHaveCount(0);
    }
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});

test("hides the openings by default and the rooms on request, in the scene explorer too", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const title = `Éléments masqués ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");

  const readyCanvas = page.locator(
    'canvas[aria-label^="Vue 3D"][data-phase="ready"]',
  );
  const toolBar = page.getByRole("group", { name: "Outils de la visionneuse" });
  const settings = page.getByRole("complementary", { name: "Réglages" });
  const explorer = page.getByRole("complementary", {
    name: "Maquettes et relevés",
    exact: true,
  });
  /** A DSFR switch is toggled through its label; the change is saved at once. */
  const switchHidden = async (label: string, hidden: boolean) => {
    if (!(await settings.isVisible()))
      await toolBar.getByRole("button", { name: "Réglages" }).click();
    const family = settings.getByRole("button", { name: "Éléments masqués" });
    if ((await family.getAttribute("aria-expanded")) === "false")
      await family.click();
    const toggle = settings.getByRole("checkbox", { name: label });
    if ((await toggle.isChecked()) === hidden) return;
    const saved = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await settings.getByText(label, { exact: true }).click();
    await expect(toggle).toBeChecked({ checked: hidden });
    await saved;
    await expect(settings.getByRole("alert")).toHaveCount(0);
  };
  /** The IFC classes the explorer lists, every storey unfolded. */
  const listedClasses = async () => {
    if (!(await explorer.isVisible()))
      await toolBar
        .getByRole("button", { name: "Maquettes et relevés", exact: true })
        .click();
    const storeys = await explorer
      .getByRole("button", { name: /Ground Floor|Roof|Éléments sans niveau/ })
      .all();
    // From the last one: unfolding a storey inserts its classes after it.
    for (const storey of storeys.reverse()) {
      if ((await storey.getAttribute("aria-expanded")) === "false")
        await storey.click();
    }
    return explorer
      .locator('button[aria-expanded] > span[title^="Ifc"]')
      .allTextContents();
  };
  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });

    const byDefault = await listedClasses();
    expect(byDefault).toContain("IfcWall");
    expect(byDefault).toContain("IfcSpace");
    expect(byDefault).not.toContain("IfcOpeningElement");

    await switchHidden("Masquer les ouvertures", false);
    await switchHidden("Masquer les espaces", true);
    const swapped = await listedClasses();
    expect(swapped).toContain("IfcOpeningElement");
    expect(swapped).not.toContain("IfcSpace");

    await page.reload();
    await expect(readyCanvas).toBeVisible({ timeout: 120_000 });
    expect(await listedClasses()).toEqual(swapped);
  } finally {
    // The settings belong to the account shared by the suite.
    if (await readyCanvas.isVisible()) {
      await switchHidden("Masquer les ouvertures", true);
      await switchHidden("Masquer les espaces", false);
    }
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
