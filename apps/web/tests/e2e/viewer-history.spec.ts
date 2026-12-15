import { fileURLToPath } from "node:url";

import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

const fixture = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);

test.use({ viewport: { width: 1440, height: 1000 } });

test("undoes and redoes display changes from the tool rail and the keyboard", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const title = `Historique d’affichage ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");
  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
    await expect(
      page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
    ).toBeVisible({ timeout: 120_000 });
    const original = await canvas.elementHandle();
    const tools = page.getByRole("group", { name: "Outils de la visionneuse" });
    const undo = tools.getByRole("button", { name: /^Annuler/ });
    const redo = tools.getByRole("button", { name: /^Rétablir/ });
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    await expect(redo).toHaveAttribute("aria-disabled", "true");

    await tools
      .getByRole("button", { name: "Maquettes et relevés", exact: true })
      .click();
    const model = page.getByRole("checkbox", {
      name: "Ifc4_SampleHouse.ifc : ",
    });
    await model.click();
    await model.click();
    await expect(model).toHaveAttribute("aria-checked", "false");
    await expect(undo).toHaveAccessibleName(
      "Annuler : Masquer Ifc4_SampleHouse.ifc (Ctrl+Z)",
    );

    await canvas.focus();
    await page.keyboard.press("Control+z");
    await expect(model).toHaveAttribute("aria-checked", "mixed");
    await undo.click();
    await expect(model).toHaveAttribute("aria-checked", "true");
    await expect(undo).toHaveAttribute("aria-disabled", "true");

    await page.keyboard.press("Control+y");
    await expect(model).toHaveAttribute("aria-checked", "mixed");
    await redo.click();
    await expect(model).toHaveAttribute("aria-checked", "false");
    await expect(redo).toHaveAttribute("aria-disabled", "true");

    // A text field keeps Ctrl+Z for the text being typed.
    await tools
      .getByRole("button", { name: "Filtres IFC", exact: true })
      .click();
    const search = page
      .getByRole("complementary", { name: "Filtres IFC" })
      .getByPlaceholder("Ajouter une sélection…")
      .first();
    await search.fill("mur");
    await search.press("Control+z");
    await expect(search).toHaveValue("");
    await expect(undo).toHaveAccessibleName(
      "Annuler : Masquer Ifc4_SampleHouse.ifc (Ctrl+Z)",
    );
    await expect(redo).toHaveAttribute("aria-disabled", "true");

    // Resetting the view shows the hidden model again, as one undoable step.
    const visibilityChanged = page.getByRole("button", {
      name: "Retirer Visibilité modifiée",
    });
    await expect(visibilityChanged).toBeVisible();
    await tools.getByRole("button", { name: "Réinitialiser la vue" }).click();
    await expect(visibilityChanged).toBeHidden();
    await expect(undo).toHaveAccessibleName(
      "Annuler : Réinitialiser la vue (Ctrl+Z)",
    );
    await undo.click();
    await expect(visibilityChanged).toBeVisible();

    // The renderer stays mounted through every undo and redo.
    expect(
      await canvas.evaluate((node, prior) => node === prior, original),
    ).toBe(true);
  } finally {
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
