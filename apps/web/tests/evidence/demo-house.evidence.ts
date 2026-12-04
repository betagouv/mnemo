import { demoHouseModels } from "./demo-house";
import { expect, openViewer, test } from "./fixtures";

// The whole demo project: six federated models, the simulated survey and
// the BCF topics. Also checks that the demo fixture still builds.
test.use({ demo: { bcf: true, pointCloud: true } });

test("maison de démonstration", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  await evidence.capture("maquettes-et-releve");

  const layers = page.getByRole("button", {
    name: "Maquettes et relevés",
    exact: true,
  });
  await layers.click();
  await expect(page.getByText("maison.laz")).toBeAttached();
  await evidence.capture("panneau-maquettes");

  await page
    .getByRole("button", { name: "Remarques BCF", exact: true })
    .click();
  await expect(
    page.getByText("Cheminée : distance au faîtage à vérifier"),
  ).toBeVisible();
  await evidence.capture("remarques-bcf");

  await layers.click();
  await page.getByRole("tab", { name: /^Relevés/ }).click();
  await expect(page.getByText("Prêt", { exact: true })).toBeVisible();
  await evidence.capture("panneau-releves");

  // The survey alone, where the models were: it shows whether it overlays them.
  await page.getByRole("tab", { name: /^Maquettes/ }).click();
  for (const { name } of demoHouseModels) {
    const visibility = page.getByRole("checkbox", { name: `${name} : ` });
    while ((await visibility.getAttribute("aria-checked")) !== "false")
      await visibility.click();
  }
  await layers.click();
  await evidence.capture("releve-seul");
});
