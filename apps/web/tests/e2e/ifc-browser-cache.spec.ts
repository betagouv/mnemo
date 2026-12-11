import { expect, test } from "./fixtures";
import { gotoHydrated } from "./hydration";
import { largeSampleHouse } from "./large-ifc";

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

test("reopens a server-processed IFC from the browser cache without the network", async ({
  page,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(60_000);
  const title = `Cache navigateur ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Project URL missing");

  await gotoHydrated(page, href);
  await expect(page.locator('input[type="file"]')).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({
    name: "maison-volumineuse.ifc",
    mimeType: "application/octet-stream",
    buffer: await largeSampleHouse(),
  });
  await expect(
    page.getByRole("heading", { name: "maison-volumineuse.ifc", exact: true }),
  ).toBeVisible();

  const serverRequests: string[] = [];
  page.on("request", (request) => {
    if (
      /\/ifc\/(artifact|stream|data-model)$/.test(
        new URL(request.url()).pathname,
      )
    )
      serverRequests.push(new URL(request.url()).pathname);
  });
  const canvas = page.locator(
    'canvas[aria-label^="Vue 3D"][data-phase="ready"]',
  );

  await gotoHydrated(page, `${href}/viewer`);
  await expect(canvas).toBeVisible({ timeout: 180_000 });
  // The stored processing when it is ready, a live parse otherwise.
  expect(serverRequests.some((path) => path.endsWith("/artifact"))).toBe(true);
  // The copy is written once the model is shown.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open("mnemo-ifc-models");
            open.onsuccess = () => {
              const count = open.result
                .transaction("entries")
                .objectStore("entries")
                .count();
              count.onsuccess = () => resolve(count.result);
            };
          }),
      ),
    )
    .toBe(1);

  serverRequests.length = 0;
  await gotoHydrated(page, `${href}/viewer`);
  await expect(canvas).toBeVisible({ timeout: 120_000 });
  expect(serverRequests).toEqual([]);
});
