import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("réglages utilisateur", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const toolBar = page.getByRole("group", { name: "Outils de la visionneuse" });
  await evidence.capture("barre-d-outils", { target: toolBar });
  await evidence.capture("rendu-couleur");

  // A panel opens above the scene, which no longer moves.
  const layers = toolBar.getByRole("button", { name: "Maquettes et relevés" });
  await layers.click();
  await expect(
    page.getByRole("complementary", { name: "Maquettes et relevés" }),
  ).toBeVisible();
  await evidence.capture("panneau-maquettes");
  await layers.click();

  await toolBar.getByRole("button", { name: "Réglages" }).click();
  const panel = page.getByRole("complementary", { name: "Réglages" });
  await expect(panel).toBeVisible();
  await evidence.capture("panneau-reglages", {
    themes: ["light", "dark"],
  });

  // One family is unfolded at a time.
  await panel.getByRole("button", { name: "Éléments masqués" }).click();
  await expect(
    panel.getByRole("checkbox", { name: "Masquer les ouvertures" }),
  ).toBeVisible();
  await evidence.capture("reglages-elements-masques", {
    themes: ["light", "dark"],
  });
  await panel.getByRole("button", { name: "Affichage 3D" }).click();

  const canvas = page.locator("canvas[data-phase]");
  const lines = panel.getByText("Lignes de séparation", { exact: true });
  const choose = (style: string) =>
    panel
      .getByRole("group", { name: "Style de rendu" })
      .locator("label", { hasText: new RegExp(`^${style}`) })
      .click();
  for (const [label, style, name] of [
    ["Noir et blanc", "grayscale", "rendu-noir-et-blanc"],
    ["Ensoleillé", "realistic", "rendu-ensoleille"],
  ] as const) {
    await choose(label);
    await expect(canvas).toHaveAttribute("data-render-style", style);
    await evidence.capture(name);
    if (style !== "grayscale") continue;
    await lines.click();
    await evidence.capture("noir-et-blanc-sans-lignes");
    await lines.click();
  }
  // Leave the account as it was found: the preference is global.
  await choose("Couleur");
  await expect(canvas).toHaveAttribute("data-render-style", "color");

  const contact = panel.getByText("Ombrage de contact", { exact: true });
  await lines.click();
  await contact.click();
  await panel.getByText("Fluide", { exact: true }).click();
  await evidence.capture("fluide-ombrage-sans-lignes");
  await lines.click();
  await contact.click();
  await panel.getByText("Détaillé", { exact: true }).click();
  await expect(panel.getByRole("radio", { name: "Détaillé" })).toBeChecked();
});
