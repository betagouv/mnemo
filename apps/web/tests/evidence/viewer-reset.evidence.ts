import { openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("cadrer le visible et réinitialiser la vue", async ({
  page,
  demoProject,
  evidence,
}) => {
  await openViewer(page, demoProject);
  const toolbar = page.getByRole("group", { name: "Outils de la visionneuse" });
  const cube = page.getByRole("navigation", {
    name: "Orientation de la vue 3D",
  });
  await evidence.capture("barre-outils", { target: toolbar });
  await evidence.capture("cube", { target: cube });

  // Without the terrain, the visible scene is the house alone.
  const layers = page.getByRole("button", {
    name: "Maquettes et relevés",
    exact: true,
  });
  await layers.click();
  const terrain = page.getByRole("checkbox", {
    name: "01-terrain-lambert93.ifc : ",
  });
  while ((await terrain.getAttribute("aria-checked")) !== "false")
    await terrain.click();
  await layers.click();
  await cube.getByRole("button", { name: "Vue de dessus" }).click();
  await evidence.capture("terrain-masque-vu-de-dessus");

  await cube.getByRole("button", { name: "Tout cadrer" }).click();
  await evidence.capture("visible-cadre");

  await toolbar.getByRole("button", { name: "Réinitialiser la vue" }).click();
  await evidence.capture("vue-reinitialisee");

  // A transparent terrain does not count either.
  await layers.click();
  while ((await terrain.getAttribute("aria-checked")) !== "mixed")
    await terrain.click();
  await layers.click();
  await cube.getByRole("button", { name: "Tout cadrer" }).click();
  await evidence.capture("terrain-transparent-cadre");
});
