import { expect } from "@playwright/test";

import { openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("montrer le point d'ancrage d'une rotation, d'une translation et d'un zoom", async ({
  page,
  demoProject,
  evidence,
}) => {
  await openViewer(page, demoProject);
  const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
  const marker = page.getByTestId("navigation-anchor");
  const box = (await canvas.boundingBox())!;
  const onModel = {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
  const besideModel = {
    x: box.x + box.width * 0.2,
    y: box.y + box.height * 0.8,
  };

  const drag = async (
    from: { x: number; y: number },
    button: "left" | "middle",
    capture: string,
  ) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button });
    await page.mouse.move(from.x + 60, from.y + 20, { steps: 6 });
    await expect(marker).toHaveAttribute("data-visible", "true");
    await evidence.capture(capture, {
      duringGesture: true,
      themes: ["light", "dark"],
    });
    await page.mouse.up({ button });
    await expect(marker).toHaveAttribute("data-visible", "false");
  };

  await drag(onModel, "left", "rotation-autour-de-la-surface");
  await drag(besideModel, "left", "rotation-autour-du-sol");
  await drag(onModel, "middle", "translation");

  await page.mouse.move(onModel.x, onModel.y);
  await page.mouse.wheel(0, -100);
  await expect(marker).toHaveAttribute("data-visible", "true");
  await evidence.capture("zoom", { duringGesture: true });
});
