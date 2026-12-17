import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";

const fixture = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);
test.use({
  viewport: { width: 1440, height: 1000 },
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

test("combines the filter tabs with saved, named filtered views", async ({
  page,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(60_000);
  const title = `Filtres IFC ${Date.now()}`;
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
    await expect(
      page.getByRole("heading", { name: "Ifc4_SampleHouse.ifc", exact: true }),
    ).toBeVisible();
    await gotoHydrated(page, href);
    await expect(page.locator('input[type="file"]')).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles({
      name: "Second.ifc",
      mimeType: "application/octet-stream",
      buffer: await readFile(fixture),
    });
    await expect(
      page.getByRole("heading", { name: "Second.ifc", exact: true }),
    ).toBeVisible();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    await gotoHydrated(page, `${href}/viewer`);
    const canvas = page.locator(
      'canvas[aria-label^="Vue 3D"][data-phase="ready"]',
    );
    await expect(canvas).toBeVisible({ timeout: 120_000 });
    const originalCanvas = await canvas.elementHandle();
    const notifications = page
      .locator('[aria-label="Notifications"]')
      .getByRole("button", { name: "Masquer le message" });
    while (await notifications.count()) await notifications.first().click();
    const tools = page.getByRole("group", { name: "Outils de la visionneuse" });
    const filterTool = tools.getByRole("button", {
      name: "Filtres IFC",
      exact: true,
    });
    const filterBadge = filterTool.getByText(/^\d+$/);
    await filterTool.click();
    const panel = page.getByRole("complementary", {
      name: "Filtres IFC",
      exact: true,
    });
    const tab = (name: RegExp) => panel.getByRole("tab", { name });
    const tabPanel = panel.locator(".fr-tabs__panel--selected");
    const resetTab = tabPanel.getByRole("button", {
      name: "Réinitialiser cet onglet",
      exact: true,
    });
    const picker = (scope: typeof panel, label: string) =>
      scope.getByRole("combobox", { name: label, exact: true });
    const selectOption = async (
      input: ReturnType<typeof picker>,
      value: string,
    ) => {
      await input.fill(value);
      await page.getByRole("option", { name: value, exact: true }).click();
      await expect(input).toHaveAttribute("aria-expanded", "true");
      await input.press("Escape");
    };
    const chip = (scope: typeof panel, value: string, label: string) =>
      scope.getByRole("button", {
        name: `Retirer ${value} de ${label}`,
        exact: true,
      });
    const toggle = async (checkbox: ReturnType<typeof panel.getByRole>) =>
      checkbox.locator("..").locator("label").click();
    const activeFilters = (count: number) =>
      page.getByRole("button", {
        name: `Retirer ${count} filtre${count > 1 ? "s" : ""} actif${count > 1 ? "s" : ""}`,
        exact: true,
      });
    await expect(
      panel.getByRole("slider", { name: "Opacité du contexte" }),
    ).toHaveCount(0);
    await expect(filterBadge).toHaveCount(0);

    // Each tab applies its own lists; the tool counts one filter per tab in use.
    await tab(/^Masquer/).click();
    await expect(resetTab).toBeDisabled();
    await expect(
      tabPanel.getByRole("checkbox", { name: "Toutes les classes" }),
    ).toHaveCount(0);
    await selectOption(picker(tabPanel, "Classes IFC"), "IfcDoor");
    await expect(chip(tabPanel, "IfcDoor", "Classes IFC")).toBeVisible();
    await expect(filterBadge).toHaveText("1");
    await expect(filterTool).toHaveAccessibleDescription("1 filtre actif");
    await expect(tab(/^Masquer/)).toContainText("(actif)");
    await expect(tab(/^Colorier/)).not.toContainText("(actif)");

    // Colouring alone takes every value of a list at once; its list stays in place.
    await tab(/^Colorier/).click();
    const allLevels = tabPanel.getByRole("checkbox", {
      name: "Tous les niveaux",
      exact: true,
    });
    await expect(picker(tabPanel, "Niveaux")).toBeEnabled();
    await toggle(allLevels);
    await expect(allLevels).toBeChecked();
    await expect(picker(tabPanel, "Niveaux")).toBeDisabled();
    await expect(filterBadge).toHaveText("2");

    await tab(/^Isoler/).click();
    await selectOption(picker(tabPanel, "Maquettes"), "Second.ifc");
    await expect(filterBadge).toHaveText("3");

    // Resetting a tab is one step of the display history.
    await resetTab.click();
    await expect(chip(tabPanel, "Second.ifc", "Maquettes")).toHaveCount(0);
    await expect(filterBadge).toHaveText("2");
    await page.keyboard.press("Control+z");
    await expect(chip(tabPanel, "Second.ifc", "Maquettes")).toBeVisible();
    await expect(filterBadge).toHaveText("3");
    await page.keyboard.press("Control+y");
    await expect(chip(tabPanel, "Second.ifc", "Maquettes")).toHaveCount(0);
    await expect(filterBadge).toHaveText("2");

    // Filtered views are named, target models and hold their own filters.
    await tab(/^Vues filtrées/).click();
    await tabPanel
      .getByRole("button", { name: "Nouvelle vue filtrée", exact: true })
      .click();
    const newView = tabPanel.getByRole("form", {
      name: "Nouvelle vue filtrée",
      exact: true,
    });
    await newView.getByLabel("Nom de la vue filtrée").fill("Structure");
    await newView
      .getByRole("button", { name: "Créer la vue filtrée", exact: true })
      .click();
    const structure = panel.getByRole("region", {
      name: "Vue filtrée Structure",
      exact: true,
    });
    const form = structure.getByRole("form", { name: /un filtre/ });
    const rules = structure.getByRole("list", { name: "Filtres configurés" });
    const classes = picker(structure, "Classes IFC");
    const levels = picker(structure, "Niveaux");
    const enabled = (view: typeof structure) =>
      view.getByRole("checkbox", { name: /^Activer la vue filtrée/ });
    // Every class and level by default: a list opens once its box is unticked.
    const allClasses = form.getByRole("checkbox", {
      name: "Toutes les classes",
      exact: true,
    });
    await expect(allClasses).toBeChecked();
    await expect(classes).toBeDisabled();
    await toggle(allClasses);
    await expect(classes).toBeFocused();
    await selectOption(classes, "IfcWall");
    await classes.fill("IfcDoor");
    await classes.press("Enter");
    await expect(
      page.getByRole("option", { name: "IfcWall", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await classes.press("Escape");
    await expect(chip(structure, "IfcWall", "Classes IFC")).toBeVisible();
    await chip(structure, "IfcDoor", "Classes IFC").click();
    await expect(chip(structure, "IfcDoor", "Classes IFC")).toHaveCount(0);
    await expect(classes).toHaveAttribute("aria-expanded", "false");
    await expect(chip(structure, "IfcWall", "Classes IFC")).toBeFocused();
    await classes.focus();
    await classes.press("ArrowDown");
    await expect(classes).toHaveAttribute("aria-expanded", "true");
    await selectOption(classes, "IfcDoor");
    await toggle(
      form.getByRole("checkbox", { name: "Tous les niveaux", exact: true }),
    );
    await selectOption(levels, "Ground Floor · Ifc4_SampleHouse.ifc");
    await selectOption(levels, "Ground Floor · Second.ifc");
    await form
      .getByRole("button", { name: "Ajouter le filtre", exact: true })
      .click();
    await expect(rules.getByRole("listitem")).toHaveCount(1);
    await expect(filterBadge).toHaveText("3");
    await expect(tab(/^Vues filtrées/)).toContainText("(actif)");

    // Removing the filters from the scene keeps their definitions and can be undone.
    await activeFilters(3).click();
    await expect(enabled(structure)).not.toBeChecked();
    await expect(filterBadge).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(enabled(structure)).toBeChecked();
    await expect(filterBadge).toHaveText("3");
    await expect(activeFilters(3)).toBeVisible();
    await page.keyboard.press("Control+y");
    await expect(enabled(structure)).not.toBeChecked();
    await page.keyboard.press("Control+z");
    await expect(enabled(structure)).toBeChecked();
    await toggle(enabled(structure));
    await expect(filterBadge).toHaveText("2");
    await toggle(enabled(structure));
    await expect(filterBadge).toHaveText("3");

    // A filter without criteria takes every element.
    await structure
      .getByRole("button", { name: "Ajouter un filtre", exact: true })
      .click();
    await form.getByText("Colorier", { exact: true }).click();
    await form
      .getByRole("button", { name: "Ajouter le filtre", exact: true })
      .click();
    let color = rules.getByRole("listitem", {
      name: "Colorier · Tous les éléments",
      exact: true,
    });
    await color.getByRole("button", { name: /^Dupliquer/ }).click();
    await expect(rules.getByRole("listitem")).toHaveCount(3);
    await toggle(form.getByRole("checkbox", { name: "Toutes les classes" }));
    await selectOption(classes, "IfcDoor");
    await form
      .getByRole("button", { name: "Enregistrer", exact: true })
      .click();
    color = rules.getByRole("listitem", {
      name: "Colorier · IfcDoor",
      exact: true,
    });
    await toggle(color.getByRole("checkbox"));
    await expect(color.getByRole("checkbox")).not.toBeChecked();
    await toggle(enabled(structure));
    await expect(filterBadge).toHaveText("2");
    await expect(
      rules.getByRole("checkbox", { name: /^Isoler/ }),
    ).toBeChecked();
    await toggle(enabled(structure));
    await expect(filterBadge).toHaveText("3");
    await expect(color.getByRole("checkbox")).not.toBeChecked();

    await structure
      .getByLabel("Actions de la vue filtrée Structure", { exact: true })
      .click();
    await structure
      .getByTitle("Dupliquer la vue filtrée Structure", { exact: true })
      .click();
    const copy = panel.getByRole("region", {
      name: "Vue filtrée Structure (copie)",
      exact: true,
    });
    await expect(
      copy
        .getByRole("list", { name: "Filtres configurés" })
        .getByRole("listitem"),
    ).toHaveCount(3);
    await expect(filterBadge).toHaveText("4");
    await expect(filterTool).toHaveAccessibleDescription("4 filtres actifs");
    await copy
      .getByLabel("Actions de la vue filtrée Structure (copie)", {
        exact: true,
      })
      .click();
    await copy
      .getByTitle("Renommer Structure (copie)", { exact: true })
      .click();
    await copy.getByLabel("Nom de la vue filtrée").fill("Portes");
    await copy.getByRole("button", { name: "Renommer", exact: true }).click();
    const doors = panel.getByRole("region", {
      name: "Vue filtrée Portes",
      exact: true,
    });
    // A view applies to every model until its box is unticked.
    const allModels = doors.getByRole("checkbox", {
      name: "Toutes les maquettes",
      exact: true,
    });
    await expect(picker(doors, "Maquettes ciblées")).toBeDisabled();
    await toggle(allModels);
    await chip(doors, "Ifc4_SampleHouse.ifc", "Maquettes ciblées").click();
    await expect(allModels).not.toBeChecked();
    await expect(filterBadge).toHaveText("4");

    // The tab's reset unticks every view without deleting any.
    await resetTab.click();
    await expect(enabled(structure)).not.toBeChecked();
    await expect(enabled(doors)).not.toBeChecked();
    await expect(filterBadge).toHaveText("2");
    await page.keyboard.press("Control+z");
    await expect(enabled(structure)).toBeChecked();
    await expect(enabled(doors)).toBeChecked();
    await toggle(enabled(doors));
    await expect(filterBadge).toHaveText("3");

    await page.setViewportSize({ width: 390, height: 844 });
    const bounds = await panel.boundingBox();
    for (const button of await structure.getByRole("button").all()) {
      if (!(await button.isVisible())) continue;
      const buttonBounds = await button.boundingBox();
      expect(buttonBounds!.x + buttonBounds!.width).toBeLessThanOrEqual(
        bounds!.x + bounds!.width,
      );
    }
    const save = panel
      .locator("footer")
      .getByRole("button", { name: "Enregistrer", exact: true });
    await expect(save).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(save).toBeEnabled();
    expect(
      await canvas.evaluate(
        (node, original) => node === original,
        originalCanvas,
      ),
    ).toBe(true);
    // A failed save retains the local draft and can be retried.
    await page.route("**/viewer", async (route) => {
      if (route.request().method() === "POST") await route.abort();
      else await route.continue();
    });
    await save.click();
    await expect(panel.getByText(/Enregistrement impossible/)).toBeVisible();
    await page.unroute("**/viewer");
    await save.click();
    await expect(
      panel.getByText("Filtres enregistrés dans le dossier.", { exact: true }),
    ).toBeVisible();
    await expect(save).toBeDisabled();

    // Tabs and views come back as they were saved.
    await gotoHydrated(page, `${href}/viewer`);
    await expect(canvas).toBeVisible({ timeout: 120_000 });
    await expect(filterBadge).toHaveText("3");
    await filterTool.click();
    await tab(/^Masquer/).click();
    await expect(chip(tabPanel, "IfcDoor", "Classes IFC")).toBeVisible();
    await tab(/^Colorier/).click();
    await expect(allLevels).toBeChecked();
    await tab(/^Isoler/).click();
    await expect(resetTab).toBeDisabled();
    await tab(/^Vues filtrées/).click();
    await expect(enabled(structure)).toBeChecked();
    await expect(enabled(doors)).not.toBeChecked();
    await expect(
      structure.getByRole("checkbox", {
        name: "Toutes les maquettes",
        exact: true,
      }),
    ).toBeChecked();
    // An inactive view comes back folded.
    await doors
      .getByRole("button", { name: "Déplier Portes", exact: true })
      .click();
    await expect(allModels).not.toBeChecked();
    await expect(rules.getByRole("listitem")).toHaveCount(3);
    await expect(
      structure.getByRole("checkbox", {
        name: "Colorier · IfcDoor",
        exact: true,
      }),
    ).not.toBeChecked();
    // The scene counts each filter of a view, the tool each view.
    await expect(
      page
        .locator('[aria-label="Modificateurs actifs"]')
        .getByRole("button", { name: /^4 filtres actifs/ }),
    ).toBeVisible();
    await activeFilters(4).click();
    await expect(enabled(structure)).not.toBeChecked();
    await expect(rules.getByRole("listitem")).toHaveCount(3);
    await expect(filterBadge).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
