import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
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

test("builds, exports, saves and reopens a table of rooms", async ({
  page,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(60_000);
  const title = `Tableaux ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Project URL missing");
  const openTables = async () => {
    await gotoHydrated(page, `${href}/viewer`);
    await expect(
      page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
    ).toBeVisible({ timeout: 120_000 });
    await page.getByRole("button", { name: "Données", exact: true }).click();
  };
  const table = page.getByRole("region", { name: "Tableau de données" });
  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await expect(
      page.getByRole("heading", { name: "Ifc4_SampleHouse.ifc", exact: true }),
    ).toBeVisible();
    await openTables();
    await page.getByRole("button", { name: "Pièces et surfaces" }).click();
    await expect(table.getByText("4 éléments")).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Surface (m²)" }),
    ).toBeVisible();
    await expect(table.getByText("Niveau : Ground Floor (3)")).toBeVisible();
    await expect(table.getByText("Total (4)")).toBeVisible();

    // Any property of the file can become a column.
    const search = page.getByRole("combobox", {
      name: "Ajouter ou retirer des propriétés",
    });
    await search.fill("IsExternal");
    await page.getByRole("option", { name: /^IsExternal/ }).click();
    await search.press("Escape");
    await expect(
      table.getByRole("columnheader", { name: "IsExternal" }),
    ).toBeVisible();

    const download = page.waitForEvent("download");
    await table.getByRole("button", { name: "Exporter en CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/Pièces-et-surfaces\.csv$/);
    const csv = await readFile(await file.path(), "utf8");
    const lines = csv.replace("﻿", "").split("\r\n");
    expect(lines[0]).toBe("Niveau;Numéro;Nom;Surface (m²);IsExternal");
    expect(lines).toContain(
      "Ground Floor;1 - Living room;Living room;51,994825;Non",
    );
    expect(lines.at(-1)).toMatch(/^Total \(4\);;;[\d,]+;$/);

    // Selecting a row selects the element in the scene.
    await table
      .getByRole("gridcell", { name: "Living room", exact: true })
      .click();
    await table.getByRole("button", { name: "Voir en 3D" }).click();
    await expect(table).toHaveCount(0);
    await expect(
      page.getByRole("complementary", { name: "Élément sélectionné" }),
    ).toContainText("1 - Living room");
    await page.getByRole("button", { name: "Données", exact: true }).click();
    await expect(table.getByText("4 éléments")).toBeVisible();

    await page
      .getByRole("button", { name: "Enregistrer dans le dossier" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Enregistrer le tableau" });
    await dialog.getByLabel("Nom du tableau").fill("Surfaces par niveau");
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(dialog).toBeHidden();

    // The recipe is saved; the values are computed again.
    await openTables();
    await page.getByRole("button", { name: /Surfaces par niveau/ }).click();
    await expect(table.getByText("4 éléments")).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "IsExternal" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Enregistrer dans le dossier" }),
    ).toHaveCount(0);
  } finally {
    await gotoHydrated(page, href);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Modifier le dossier" }).click();
    await page.getByRole("button", { name: "Supprimer le dossier" }).click();
    await expect(page).toHaveURL(/\/projets$/);
  }
});
