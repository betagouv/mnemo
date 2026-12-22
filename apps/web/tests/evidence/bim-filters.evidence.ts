import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("filtres IFC", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const toolBar = page.getByRole("group", { name: "Outils de la visionneuse" });
  await toolBar.getByRole("button", { name: "Filtres IFC" }).click();
  const filters = page.getByRole("complementary", { name: "Filtres IFC" });
  const tab = (name: RegExp) => filters.getByRole("tab", { name });
  const tabPanel = filters.locator(".fr-tabs__panel--selected");
  await expect(tab(/^Isoler/)).toBeVisible();
  await evidence.capture("panneau-filtres");

  // Colouring takes every level at once, one colour each.
  await tab(/^Colorier/).click();
  await tabPanel.getByText("Tous les niveaux", { exact: true }).click();
  await evidence.capture("colorier-niveaux", { themes: ["light", "dark"] });
  await tabPanel.getByRole("combobox", { name: "Classes IFC" }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await evidence.capture("colorier-pastilles");
  await page.keyboard.press("Escape");
  await tabPanel
    .getByRole("button", { name: "Réinitialiser cet onglet" })
    .click();

  await tab(/^Masquer/).click();
  const classes = tabPanel.getByRole("combobox", { name: "Classes IFC" });
  for (const ifcClass of ["IfcRoof", "IfcWall"]) {
    await classes.fill(ifcClass);
    await page.getByRole("option", { name: ifcClass, exact: true }).click();
  }
  await classes.press("Escape");
  await evidence.capture("masquer-classes");
  await tabPanel
    .getByRole("button", { name: "Réinitialiser cet onglet" })
    .click();

  await tab(/^Vues filtrées/).click();
  await tabPanel.getByRole("button", { name: "Nouvelle vue filtrée" }).click();
  await tabPanel.getByLabel("Nom de la vue filtrée").fill("Structure");
  await tabPanel.getByRole("button", { name: "Créer la vue filtrée" }).click();
  await expect(
    tabPanel.getByRole("form", { name: "Ajouter un filtre" }),
  ).toBeVisible();
  await evidence.capture("vues-filtrees");

  // The isolation context belongs to the account, not to the project's filters.
  await toolBar.getByRole("button", { name: "Réglages" }).click();
  const settings = page.getByRole("complementary", { name: "Réglages" });
  await settings.getByRole("button", { name: "Contexte d’isolement" }).click();
  await expect(
    settings.getByRole("slider", { name: "Opacité du contexte" }),
  ).toBeVisible();
  await evidence.capture("reglages-contexte-isolement", {
    themes: ["light", "dark"],
  });
});
