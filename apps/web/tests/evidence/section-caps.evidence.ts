import type { Page } from "@playwright/test";

import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

/** The cut surfaces are computed after the cut: wait until the scene stops changing. */
async function sceneSettled(page: Page) {
  const canvas = page.locator("canvas[data-phase]");
  let previous = "";
  await expect
    .poll(
      async () => {
        const current = (await canvas.screenshot()).toString("base64");
        const unchanged = current === previous;
        previous = current;
        return unchanged;
      },
      { intervals: [300] },
    )
    .toBe(true);
}

test("surfaces coupées", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const toolBar = page.getByRole("group", { name: "Outils de la visionneuse" });
  const cutType = page.getByRole("group", { name: "Type de coupe" });

  await toolBar.getByRole("button", { name: "Coupes", exact: true }).click();
  await cutType.getByText("Boîte", { exact: true }).click();
  await expect(page.locator("[data-box-handle]")).toHaveCount(6);
  // Bring two faces into the house: the fitted box only trims the terrain.
  await page
    .getByRole("button", { name: "Position précise des faces", exact: true })
    .click();
  const top = page.getByLabel("Haut (m)", { exact: true });
  await top.click();
  for (let metre = 0; metre < 3; metre += 1) await top.press("Shift+ArrowDown");
  const left = Number(
    await page.getByLabel("Gauche (m)", { exact: true }).inputValue(),
  );
  const right = page.getByLabel("Droite (m)", { exact: true });
  await right.fill(String((left + Number(await right.inputValue())) / 2));
  await right.blur();
  await sceneSettled(page);
  await evidence.capture("boite-de-coupe", { themes: ["light", "dark"] });

  await cutType.getByText("Plan", { exact: true }).click();
  await expect(
    page.getByText("Cliquez sur une face de la maquette."),
  ).toBeVisible();
  await page.locator("canvas[data-phase]").click();
  const planeArrow = page.getByRole("button", {
    name: "Déplacer le plan de coupe",
    exact: true,
  });
  await expect(planeArrow).toBeVisible();
  // Push the plane from the picked face into the house.
  for (let step = 0; step < 12; step += 1) await planeArrow.press("ArrowDown");
  await sceneSettled(page);
  await evidence.capture("plan-de-coupe", { themes: ["light", "dark"] });

  await toolBar.getByRole("button", { name: "Réglages" }).click();
  const panel = page.getByRole("complementary", { name: "Réglages" });
  const capSwitch = panel.getByText("Pochage des coupes", { exact: true });
  await expect(capSwitch).toBeVisible();
  await evidence.capture("reglage-pochage", { themes: ["light", "dark"] });

  const capStyle = panel.getByRole("group", { name: "Style de pochage" });
  await capStyle.getByText("Hachuré", { exact: true }).click();
  await sceneSettled(page);
  await evidence.capture("pochage-hachure", { themes: ["light", "dark"] });
  await capStyle.getByText("Plein", { exact: true }).click();

  await capSwitch.click();
  await sceneSettled(page);
  await evidence.capture("pochage-desactive");

  // Leave the account as it was found: the preference is global.
  const saved = page.waitForResponse(
    (response) => response.request().method() === "POST",
  );
  await capSwitch.click();
  await saved;
  await expect(panel.getByRole("alert")).toHaveCount(0);
});
