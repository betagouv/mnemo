import { openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("annuler et rétablir l’affichage", async ({
  page,
  demoProject,
  evidence,
}) => {
  await openViewer(page, demoProject);
  const toolbar = page.getByRole("group", { name: "Outils de la visionneuse" });
  await evidence.capture("barre-outils", { target: toolbar });

  // Hide the roof: model visibility cycles show → transparent → hidden.
  const layers = page.getByRole("button", {
    name: "Maquettes et relevés",
    exact: true,
  });
  await layers.click();
  const roof = page.getByRole("checkbox", { name: "05-toiture-cc50.ifc : " });
  while ((await roof.getAttribute("aria-checked")) !== "false")
    await roof.click();
  await layers.click();
  await evidence.capture("toiture-masquee");

  await page.locator('canvas[aria-label^="Vue 3D"]').focus();
  await page.keyboard.press("Control+z");
  await evidence.capture("apres-ctrl-z");

  await page.getByRole("button", { name: /^Rétablir/ }).click();
  await evidence.capture("apres-retablir");
});
