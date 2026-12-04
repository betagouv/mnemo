import { expect, openViewer, test } from "./fixtures";

// The whole demo project: six federated models, the simulated survey and
// the BCF topics. Also checks that the demo fixture still builds.
test.use({ demo: { bcf: true, pointCloud: true } });

test("maison de démonstration", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  await evidence.capture("maquettes-et-releve");

  await page
    .getByRole("button", { name: "Maquettes et relevés", exact: true })
    .click();
  await expect(page.getByText("maison.laz")).toBeAttached();
  await evidence.capture("panneau-maquettes");

  await page
    .getByRole("button", { name: "Remarques BCF", exact: true })
    .click();
  await expect(
    page.getByText("Cheminée : distance au faîtage à vérifier"),
  ).toBeVisible();
  await evidence.capture("remarques-bcf");
});
