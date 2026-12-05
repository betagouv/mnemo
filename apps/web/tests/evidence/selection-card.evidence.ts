import { expect, openViewer, test } from "./fixtures";

test.use({ demo: { bcf: false, pointCloud: false } });

test("carte de sélection", async ({ page, demoProject, evidence }) => {
  await openViewer(page, demoProject);
  const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
  const card = page.getByRole("complementary", {
    name: "Élément sélectionné",
  });
  // The house sits at the centre of the initial view; the roof is just above.
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas missing");
  await expect
    .poll(async () => {
      await canvas.click({
        position: { x: box.width / 2, y: box.height / 2 - 40 },
      });
      return card.isVisible();
    })
    .toBe(true);
  await evidence.capture("carte", { target: card });

  await card.getByRole("button", { name: /propriétés$/i }).click();
  await evidence.capture("proprietes");
});
