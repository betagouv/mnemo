import { expect, openViewer, test } from "./fixtures";

test("tableaux de données", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  await evidence.capture("viewer");

  await page.getByRole("button", { name: "Données", exact: true }).click();
  await page.getByRole("button", { name: "Fenêtres" }).click();
  const table = page.getByRole("region", { name: "Tableau de données" });
  await expect(table.getByRole("status")).toHaveText(/éléments/);
  await evidence.capture("fenetres");
});
