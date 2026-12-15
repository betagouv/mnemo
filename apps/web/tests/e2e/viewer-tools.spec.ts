import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

test.use({ viewport: { width: 1440, height: 1000 } });

test("uses contextual panels without empty properties or unavailable tools", async ({
  page,
}) => {
  const name = `Viewer UX ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(name);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");
  try {
    await gotoHydrated(page, `${href}/viewer`);
    const tools = page.getByRole("group", { name: "Outils de la visionneuse" });
    const scene = page.getByRole("region", {
      name: "Visionneuse 3D du projet",
    });
    const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
    const original = await canvas.elementHandle();
    const layers = page.getByRole("complementary", {
      name: "Maquettes et relevés",
    });
    await expect(layers).toBeHidden();
    await page
      .getByRole("button", { name: "Maquettes et relevés", exact: true })
      .click();
    await expect(layers).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Propriétés IFC" }),
    ).toHaveCount(0);
    await expect(
      tools.getByRole("button", { name: "Mesures", exact: true }),
    ).toBeVisible();
    const buttons = tools.getByRole("button");
    const order = [
      "Annuler (Ctrl+Z)",
      "Rétablir (Ctrl+Y)",
      "Réinitialiser la vue",
      "Maquettes et relevés",
      "Vues en plan",
      "Coupes",
      "Mesures",
      "Filtres IFC",
      "Remarques BCF",
      "Données",
      "Autres outils",
    ];
    for (const [index, label] of order.entries()) {
      await expect(buttons.nth(index)).toHaveAccessibleName(label);
    }
    expect(
      await buttons
        .nth(4)
        .evaluate((button) => getComputedStyle(button, "::before").maskImage),
    ).toContain("/floor-plan.svg");
    for (const button of [
      tools.getByRole("button", { name: "Maquettes et relevés", exact: true }),
      tools.getByRole("button", { name: "Filtres IFC", exact: true }),
    ]) {
      await expect(button).toHaveCSS("overflow", "visible");
      await expect(button).toHaveCSS("width", "44px");
    }
    const iconMasks = await tools
      .locator(":scope > ul > li > button")
      .evaluateAll((buttons) =>
        buttons.map((button) => ({
          label: button.getAttribute("aria-label"),
          mask: getComputedStyle(button, "::before").maskImage,
        })),
      );
    expect(iconMasks.filter((icon) => icon.mask === "none")).toEqual([]);
    const initial = await scene.boundingBox();
    await layers.getByRole("button", { name: "Fermer le panneau" }).click();
    // A panel opens above the scene, which keeps its place and size.
    expect(await scene.boundingBox()).toEqual(initial);
    const cuts = tools.getByRole("button", { name: "Coupes", exact: true });
    await cuts.focus();
    await cuts.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(cuts.getByText("Coupes", { exact: true })).toBeVisible();
    await cuts.click();
    const panel = page.getByRole("complementary", {
      name: "Coupes",
      exact: true,
    });
    await expect(panel).toBeVisible();
    const standardWidth = (await panel.boundingBox())!.width;
    await expect(
      panel.getByRole("button", { name: "Inverser le côté conservé" }),
    ).toBeDisabled();
    await expect(
      panel.getByRole("radio", { name: "Plan", exact: true }),
    ).toBeChecked();
    await panel
      .getByRole("group", { name: "Type de coupe" })
      .getByText("Boîte", { exact: true })
      .click();
    await expect(
      panel.getByRole("radio", { name: "Boîte", exact: true }),
    ).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();
    await expect(cuts).toBeFocused();
    await tools
      .getByRole("button", { name: "Vues en plan", exact: true })
      .click();
    await expect(
      page.getByRole("complementary", { name: "Vues en plan", exact: true }),
    ).toBeVisible();
    await tools
      .getByRole("button", { name: "Filtres IFC", exact: true })
      .click();
    await expect(
      page.getByText("Ajoutez une maquette IFC pour utiliser les filtres."),
    ).toBeVisible();
    const filters = page.getByRole("complementary", {
      name: "Filtres IFC",
      exact: true,
    });
    const filterBounds = (await filters.boundingBox())!;
    // Measured while the panel slides in: the transform adds rounding noise.
    expect(filterBounds.width).toBeCloseTo(448, 3);
    expect(filterBounds.width).toBeGreaterThan(standardWidth);
    expect(await scene.boundingBox()).toEqual(initial);
    await tools.getByRole("button", { name: "Autres outils" }).click();
    await tools
      .getByRole("button", { name: "Informations sur la scène" })
      .click();
    await expect(
      page.getByRole("complementary", { name: "Informations sur la scène" }),
    ).toContainText("Maillages");
    await tools.getByRole("button", { name: "Autres outils" }).click();
    await page.keyboard.press("Escape");
    await expect(
      tools.getByRole("button", { name: "Autres outils" }),
    ).toBeFocused();
    await tools
      .getByRole("button", { name: "Maquettes et relevés", exact: true })
      .click();
    const pin = layers.getByRole("button", { name: "Épingler les maquettes" });
    await expect(pin).toHaveClass(/ri-pushpin-line/);
    const outlineMask = await pin.evaluate(
      (button) => getComputedStyle(button, "::before").maskImage,
    );
    expect(outlineMask).not.toBe("none");
    await pin.click();
    const unpin = layers.getByRole("button", {
      name: "Désépingler les maquettes",
    });
    await expect(unpin).toHaveAttribute("aria-pressed", "true");
    await expect(unpin).toHaveClass(/ri-pushpin-fill/);
    const filledMask = await unpin.evaluate(
      (button) => getComputedStyle(button, "::before").maskImage,
    );
    expect(filledMask).not.toBe("none");
    expect(filledMask).not.toBe(outlineMask);
    await unpin.click();
    await expect(pin).toHaveClass(/ri-pushpin-line/);
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    await pin.click();
    await cuts.click();
    await expect(layers).toBeVisible();
    await tools
      .getByRole("button", { name: "Filtres IFC", exact: true })
      .click();
    const dockedLayers = (await layers.boundingBox())!;
    const pinnedFilterBounds = (await filters.boundingBox())!;
    expect(pinnedFilterBounds.width).toBeCloseTo(448, 3);
    expect(pinnedFilterBounds.x).toBeGreaterThan(
      dockedLayers.x + dockedLayers.width,
    );
    // Only the pinned explorer moves the scene; the tool panel covers it.
    expect((await scene.boundingBox())!.x).toBeCloseTo(
      dockedLayers.x + dockedLayers.width,
      0,
    );
    await cuts.click();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) =>
          document.documentElement.setAttribute("data-fr-theme", value),
        theme,
      );
      await page.screenshot({
        path: test.info().outputPath(`viewer-ux-${theme}.png`),
      });
    }
    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(panel).toBeVisible();
    await expect(layers).not.toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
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

test("hides the site header and footer while the viewer is full screen", async ({
  page,
}) => {
  const name = `Viewer plein écran ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(name);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");
  try {
    await gotoHydrated(page, `${href}/viewer`);
    const tools = page.getByRole("group", { name: "Outils de la visionneuse" });
    const scene = page.getByRole("region", {
      name: "Visionneuse 3D du projet",
    });
    const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
    const original = await canvas.elementHandle();
    const header = page.getByRole("banner");
    const footer = page.getByRole("contentinfo");
    await expect(header).toBeVisible();
    await expect(footer).toBeVisible();

    await tools.getByRole("button", { name: "Plein écran" }).click();
    await expect(
      tools.getByRole("button", { name: "Quitter le plein écran" }),
    ).toBeVisible();
    await expect(header).toBeHidden();
    await expect(footer).toBeHidden();
    await expect
      .poll(async () => {
        const bounds = (await scene.boundingBox())!;
        return [bounds.y, bounds.y + bounds.height];
      })
      .toEqual([0, page.viewportSize()!.height]);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) =>
          document.documentElement.setAttribute("data-fr-theme", value),
        theme,
      );
      await page.screenshot({
        path: test.info().outputPath(`viewer-fullscreen-${theme}.png`),
      });
    }

    await tools.getByRole("button", { name: "Quitter le plein écran" }).click();
    await expect(header).toBeVisible();
    await expect(footer).toBeVisible();
    await expect(
      tools.getByRole("button", { name: "Plein écran" }),
    ).toBeVisible();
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
