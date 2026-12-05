import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: true, pointCloud: false } });

test("panneau des remarques", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  await page
    .getByRole("button", { name: "Remarques BCF", exact: true })
    .click();
  const panel = page.getByRole("complementary", { name: "Remarques BCF" });
  await expect(
    panel.getByText("Cheminée : distance au faîtage à vérifier"),
  ).toBeVisible();
  await evidence.capture("liste");

  await panel.getByRole("button", { name: "Nouvelle remarque" }).click();
  await panel.getByLabel("Titre", { exact: true }).fill("Fissure en façade");
  // A click in the scene: the house sits at the centre of the initial view.
  const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas missing");
  await canvas.click({
    position: { x: box.width / 2 - 120, y: box.height / 2 - 40 },
  });
  await expect(
    page.getByRole("complementary", { name: "Élément sélectionné" }),
  ).toBeVisible();
  await evidence.capture("nouvelle-remarque");
  await panel.getByText("Ajouter par nom ou classe IFC").click();
  await evidence.capture("ajout-par-classe");
  await panel.getByLabel("Étiquettes", { exact: true }).fill("Façade sud");
  await panel.getByLabel("Étiquettes", { exact: true }).press("Enter");
  await panel.getByLabel("Étiquettes", { exact: true }).focus();
  await evidence.capture("suivi-et-point-de-vue");
});
