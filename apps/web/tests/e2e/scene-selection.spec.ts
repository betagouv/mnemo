import { fileURLToPath } from "node:url";

import { expect, test } from "./fixtures";
import { gotoHydrated, waitForHydration } from "./hydration";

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

test("reveals the object picked in the scene inside the collapsed model tree", async ({
  page,
}) => {
  test.setTimeout(300_000);
  page.on("console", (m) => { if (m.type() === "warning" || m.type() === "error") console.log("ZZ early console", m.type(), m.text().slice(0, 300)); });
  const zzFrames = async (label: string) => {
    const started = Date.now();
    const result = await Promise.race([
      page
        .evaluate(
          () =>
            new Promise<string>((resolve) => {
              const times: number[] = [];
              const start = performance.now();
              const tick = () => {
                times.push(Math.round(performance.now() - start));
                if (times.length >= 3) resolve(times.join(","));
                else requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            }),
        )
        .catch((e) => `error ${String(e).slice(0, 80)}`),
      new Promise<string>((r) => setTimeout(() => r("NO 3 FRAMES IN 100s"), 100_000)),
    ]);
    console.log(`ZZ frames ${label}: [${result}] total ${Date.now() - started}ms`);
  };
  page.setDefaultTimeout(60_000);
  const title = `Sélection arborescence ${Date.now()}`;
  await gotoHydrated(page, "/projets");
  await page.getByRole("button", { name: "Nouveau dossier" }).click();
  await page.getByLabel("Titre du dossier").fill(title);
  await page.getByRole("button", { name: "Créer le dossier" }).click();
  const href = await page
    .getByRole("link", { name: title, exact: true })
    .getAttribute("href");
  if (!href) throw new Error("Missing project URL");
  try {
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(fixture);
    await page.locator(`a[href="${href}/viewer"]`).click();
    await expect(
      page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
    ).toBeVisible({ timeout: 120_000 });
    const notifications = page
      .locator('[aria-label="Notifications"]')
      .getByRole("button", { name: "Masquer le message" });
    while (await notifications.count()) await notifications.first().click();
    await page
      .getByRole("button", { name: "Maquettes et relevés", exact: true })
      .click();
    const tree = page.getByRole("complementary", {
      name: "Maquettes et relevés",
    });
    const model = tree.getByRole("button", {
      name: "Ifc4_SampleHouse.ifc",
      exact: true,
    });
    await model.click();
    await expect(model).toHaveAttribute("aria-expanded", "false");
    const canvas = page.locator('canvas[aria-label^="Vue 3D"]');
    const originalCanvas = await canvas.elementHandle();
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error("Missing viewer viewport");
    const selected = tree.locator('button[aria-current="true"]');
    // The sample house is initially framed around its roof. Issue one pick and
    // await its result before any other selection, including on slow software GPUs.
    const pickedPoint = { x: bounds.width * 0.5, y: bounds.height * 0.5 };
    await canvas.click({ position: pickedPoint });
    await expect(selected).toHaveCount(1, { timeout: 30_000 });
    await expect(selected).toBeInViewport();
    await expect(model).toHaveAttribute("aria-expanded", "true");
    await expect(selected).toBeVisible();
    await expect(selected).not.toBeFocused();
    let selectedTitle = await selected.getAttribute("title");
    const selectedClass = await selected
      .locator("xpath=ancestor::div[@data-mode][1]")
      .locator(":scope > button[aria-expanded]")
      .elementHandle();
    if (!selectedClass) throw new Error("Missing selected class");
    await selectedClass.click();
    await expect
      .poll(() => selectedClass.getAttribute("aria-expanded"))
      .toBe("false");
    // A new scene pick unfolds the collapsed class again, without any button.
    await canvas.click({ position: pickedPoint });
    await expect
      .poll(() => selectedClass.getAttribute("aria-expanded"))
      .toBe("true");
    await expect(selected).toBeInViewport();
    selectedTitle = await selected.getAttribute("title");

    // Select a second element from another branch without losing the scene pick.
    const floor = tree.getByRole("button", { name: /Ground Floor/ });
    if ((await floor.getAttribute("aria-expanded")) === "false")
      await floor.click();
    const walls = tree
      .locator("button")
      .filter({ has: page.locator('span[title^="IfcWall"]') })
      .first();
    if ((await walls.getAttribute("aria-expanded")) === "false")
      await walls.click();
    const other = tree
      .locator('[data-selected] > button[aria-pressed="false"]')
      .first();
    const otherTitle = await other.getAttribute("title");
    const otherButton = tree.getByTitle(otherTitle!, { exact: true });
    await otherButton.click({ modifiers: ["Control"] });
    await expect(otherButton).toHaveAttribute("aria-current", "true");
    await expect(otherButton).toBeInViewport();
    const selectedRows = tree.locator(
      '[data-selected] > button[aria-pressed="true"]',
    );
    await expect(selectedRows).toHaveCount(2);
    expect(
      await selectedRows.evaluateAll((rows) =>
        rows.map((row) => row.getAttribute("title")),
      ),
    ).toEqual(expect.arrayContaining([selectedTitle, otherTitle]));
    const third = tree
      .locator('[data-selected] > button[aria-pressed="false"]:visible')
      .first();
    const thirdTitle = await third.getAttribute("title");
    const thirdButton = tree.getByTitle(thirdTitle!, { exact: true });
    await thirdButton.click({ modifiers: ["Control"] });
    await expect(thirdButton).toHaveAttribute("aria-pressed", "true");
    await expect(thirdButton).toBeInViewport();
    await expect(selectedRows).toHaveCount(3);
    // Contextual creation snapshots the complete selection and starts a fresh
    // draft only after the user accepts discarding an existing draft.
    const selectionCard = page.getByRole("complementary", {
      name: "Élément sélectionné",
      exact: true,
    });
    const createFromSelection = selectionCard.getByRole("button", {
      name: "Créer une remarque",
      exact: true,
    });
    await createFromSelection.click();
    const bcf = page.getByRole("complementary", {
      name: "Remarques BCF",
      exact: true,
    });
    await expect(
      bcf.getByRole("radio", {
        name: "Des objets",
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      bcf.getByRole("list", { name: "Objets liés" }).getByRole("listitem"),
    ).toHaveCount(3);
    await bcf
      .getByLabel("Titre", { exact: true })
      .fill("Brouillon à conserver");
    page.once("dialog", (dialog) => void dialog.dismiss());
    await createFromSelection.click();
    await expect(bcf.getByLabel("Titre", { exact: true })).toHaveValue(
      "Brouillon à conserver",
    );
    page.once("dialog", (dialog) => void dialog.accept());
    await createFromSelection.click();
    await expect(bcf.getByLabel("Titre", { exact: true })).toHaveValue("");
    await expect(
      bcf.getByRole("list", { name: "Objets liés" }).getByRole("listitem"),
    ).toHaveCount(3);
    page.once("dialog", (dialog) => void dialog.accept());
    await bcf.getByRole("button", { name: "Annuler", exact: true }).click();
    await bcf
      .getByRole("button", { name: "Nouvelle remarque", exact: true })
      .click();
    // A new remark is about objects and takes the current selection.
    await expect(
      bcf.getByRole("radio", {
        name: "Des objets",
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      bcf.getByRole("list", { name: "Objets liés" }).getByRole("listitem"),
    ).toHaveCount(1);
    page.once("dialog", (dialog) => void dialog.accept());
    await bcf.getByRole("button", { name: "Annuler", exact: true }).click();
    await page
      .getByRole("button", { name: "Maquettes et relevés", exact: true })
      .click();
    // Resolve the canvas target again after tree scrolling and await actionability.
    await canvas.click({ position: pickedPoint, modifiers: ["Control"] });
    // The sample contains overlapping surfaces: whichever surface is hit,
    // Ctrl-click changes membership by one rather than replacing all three.
    await expect
      .poll(() => selectedRows.count(), { timeout: 30_000 })
      .not.toBe(3);
    expect([2, 4]).toContain(await selectedRows.count());
    await canvas.click({ position: pickedPoint });
    await expect(selectedRows).toHaveCount(1, { timeout: 30_000 });
    const treeTarget = tree
      .locator('[data-selected] > button[aria-pressed="false"]')
      .first();
    const treeTargetTitle = await treeTarget.getAttribute("title");
    await treeTarget.click();
    await expect(selectedRows).toHaveCount(1);
    await expect(selectedRows).toHaveAttribute("title", treeTargetTitle!);
    expect(
      await canvas.evaluate(
        (element, original) => element === original,
        originalCanvas,
      ),
    ).toBe(true);
    await selectionCard
      .getByRole("button", { name: "Propriétés", exact: true })
      .click();
    const properties = selectionCard.getByRole("region", {
      name: "Propriétés de l’élément",
      exact: true,
    });
    await expect(
      properties.getByRole("button", { name: "Identification", exact: true }),
    ).toBeVisible();
    await expect(
      properties.getByText("Express ID", { exact: true }),
    ).toBeVisible();
    // The card scrolls vertically only.
    expect(
      await selectionCard.evaluate(
        (card) => card.scrollWidth - card.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    const inspector = await selectionCard.boundingBox();
    const propertyBounds = await properties.boundingBox();
    if (!inspector || !propertyBounds)
      throw new Error("Missing property inspector bounds");
    expect(propertyBounds.height).toBeGreaterThanOrEqual(
      inspector.height * 0.49,
    );
    expect(propertyBounds.height).toBeGreaterThan(250);
    await page.screenshot({
      path: test.info().outputPath("properties-light.png"),
    });
    await page.screenshot({
      path: test.info().outputPath("selection-light.png"),
    });
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-fr-theme", "dark"),
    );
    await expect(selected).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath("selection-dark.png"),
    });
    await page.screenshot({
      path: test.info().outputPath("properties-dark.png"),
    });
    await selectionCard
      .getByRole("button", { name: "Propriétés", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Filtres IFC", exact: true })
      .click();
    const filters = page.getByRole("complementary", {
      name: "Filtres IFC",
      exact: true,
    });
    const classPicker = filters.getByRole("combobox", {
      name: "Classes IFC",
      exact: true,
    });
    await classPicker.fill("IfcWall");
    await page.getByRole("option", { name: "IfcWall", exact: true }).click();
    await classPicker.press("Escape");
    await filters
      .getByRole("button", { name: "Ajouter le filtre", exact: true })
      .click();
    await page.getByRole("button", { name: "Coupes", exact: true }).click();
    await page
      .getByRole("button", { name: "Filtres IFC", exact: true })
      .click();
    await expect(
      filters.getByRole("checkbox", { name: "Isoler · IfcWall", exact: true }),
    ).toBeChecked();
    const saveFilters = filters
      .locator("footer")
      .getByRole("button", { name: "Enregistrer", exact: true });
    await saveFilters.click();
    await expect(saveFilters).toBeDisabled();
    const isolate = selectionCard.getByRole("button", {
      name: "Isoler",
      exact: true,
    });
    await expect(isolate).toHaveAttribute("aria-pressed", "false");
    await isolate.click();
    await expect(isolate).toHaveAttribute("aria-pressed", "true");
    const temporaryIsolation = page.getByRole("button", {
      name: "Retirer Sélection isolée",
      exact: true,
    });
    await expect(temporaryIsolation).toBeVisible();
    await isolate.click();
    await expect(isolate).toHaveAttribute("aria-pressed", "false");
    await expect(temporaryIsolation).toHaveCount(0);
    await isolate.click();
    await expect(
      filters.getByRole("checkbox", { name: "Isoler · IfcWall", exact: true }),
    ).toBeChecked();
    await expect(saveFilters).toBeDisabled();
    const filterGroup = filters.getByRole("region", {
      name: "Groupe Mes filtres",
      exact: true,
    });
    await filterGroup
      .getByLabel("Actions du groupe Mes filtres", { exact: true })
      .click();
    await filterGroup
      .getByTitle("Renommer Mes filtres", { exact: true })
      .click();
    await filterGroup.getByLabel("Nom du groupe").fill("Structure");
    await filterGroup
      .getByRole("button", { name: "Renommer", exact: true })
      .click();
    await expect(temporaryIsolation).toBeVisible();
    await saveFilters.click();
    await expect(saveFilters).toBeDisabled();
    await expect(temporaryIsolation).toBeVisible();
    const contextSettings = filters.getByRole("button", {
      name: "Réglages du contexte",
      exact: true,
    });
    await contextSettings.click();
    const keepContext = filters.getByRole("checkbox", {
      name: "Garder le reste en transparence",
      exact: true,
    });
    const contextOpacity = filters.getByRole("slider", {
      name: "Opacité du contexte",
      exact: true,
    });
    await expect(keepContext).toBeChecked();
    await keepContext.press("Space");
    await expect(keepContext).not.toBeChecked();
    await expect(contextOpacity).toBeDisabled();
    await expect(temporaryIsolation).toBeVisible();
    await keepContext.press("Space");
    await expect(keepContext).toBeChecked();
    await contextOpacity.press("Home");
    await expect(contextOpacity).toHaveValue("1");
    for (let step = 0; step < 23; step++)
      await contextOpacity.press("ArrowRight");
    await expect(contextOpacity).toHaveValue("24");
    await expect(temporaryIsolation).toBeVisible();
    await expect(
      filters.getByRole("checkbox", { name: "Isoler · IfcWall", exact: true }),
    ).toBeChecked();
    await saveFilters.click();
    await expect(saveFilters).toBeDisabled();
    await expect(temporaryIsolation).toBeVisible();
    await temporaryIsolation.click();
    await expect(temporaryIsolation).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Retirer 1 filtre actif", exact: true }),
    ).toBeVisible();
    await expect(
      filters.getByRole("checkbox", { name: "Isoler · IfcWall", exact: true }),
    ).toBeChecked();
    await expect(saveFilters).toBeDisabled();
    await expect(keepContext).toBeChecked();
    await expect(contextOpacity).toHaveValue("24");
    await contextSettings.click();
    await zzFrames("before section");
    await page.getByRole("button", { name: "Coupes", exact: true }).click();
    await page
      .getByRole("group", { name: "Type de coupe" })
      .getByText("Boîte", { exact: true })
      .click();
    await zzFrames("after box section");
    const hide = selectionCard.getByRole("button", {
      name: "Masquer",
      exact: true,
    });
    await hide.click();
    await expect(hide).toHaveAttribute("aria-pressed", "true");
    await zzFrames("after hide 1");
    await hide.click();
    await expect(hide).toHaveAttribute("aria-pressed", "false");
    await zzFrames("after show");
    await hide.click();
    await zzFrames("after hide 2");
    const modifiers = page.getByLabel("Modificateurs actifs", { exact: true });
    await expect(
      modifiers.getByRole("button", { name: /^Retirer / }),
    ).toHaveCount(3);
    const modifierLayout = await modifiers.evaluate((element) => ({
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(modifierLayout.scrollHeight).toBeLessThanOrEqual(
      modifierLayout.height + 1,
    );
    expect(modifierLayout.scrollWidth).toBeLessThanOrEqual(
      modifierLayout.width + 1,
    );
    await page.screenshot({
      path: test.info().outputPath("modifiers-dark.png"),
    });
    page.on("console", (m) => console.log("ZZ console", m.type(), m.text().slice(0, 300)));
    const zzProbe = async (label: string) => {
      const started = Date.now();
      const ping = await Promise.race([
        page.evaluate(() => 1).then(() => "main-thread ok"),
        new Promise<string>((r) => setTimeout(() => r("main-thread BLOCKED 10s"), 10_000)),
      ]);
      const frame = await Promise.race([
        page
          .evaluate(() => new Promise<string>((r) => requestAnimationFrame(() => r("raf ok"))))
          .catch((e) => `raf error ${String(e).slice(0, 80)}`),
        new Promise<string>((r) => setTimeout(() => r("raf NONE 10s"), 10_000)),
      ]);
      const state = await Promise.race([
        page.evaluate(() => {
          const c = document.querySelector('canvas[aria-label^="Vue 3D"]');
          return `phase=${c?.getAttribute("data-phase")} visibility=${document.visibilityState} focus=${document.hasFocus()}`;
        }),
        new Promise<string>((r) => setTimeout(() => r("state timeout"), 5_000)),
      ]);
      console.log(`ZZ probe ${label}: ${ping} | ${frame} | ${state} | ${Date.now() - started}ms`);
    };
    const zzShot = async (label: string, options: Record<string, unknown> = {}) => {
      const started = Date.now();
      try {
        await page.screenshot({ timeout: 20_000, ...options });
        console.log(`ZZ shot ${label}: ok ${Date.now() - started}ms`);
      } catch (error) {
        console.log(`ZZ shot ${label}: FAILED ${Date.now() - started}ms ${String(error).slice(0, 120)}`);
      }
    };
    await zzProbe("before theme");
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-fr-theme", "light"),
    );
    for (let i = 0; i < 40; i++) {
      const started = Date.now();
      const frame = await Promise.race([
        page.evaluate(() => new Promise<string>((r) => requestAnimationFrame(() => r("ok")))),
        new Promise<string>((r) => setTimeout(() => r("none"), 2_000)),
      ]);
      console.log(`ZZ theme-only frame ${i}: ${frame} ${Date.now() - started}ms`);
      if (frame === "ok" && i >= 2) break;
    }
    console.log(
      "ZZ env",
      await page.evaluate(async () => {
        const adapter = await (navigator as any).gpu.requestAdapter();
        const info = adapter?.info;
        return `cores=${navigator.hardwareConcurrency} mem=${(navigator as any).deviceMemory} gpu=${info?.vendor}/${info?.architecture}/${info?.device}/${info?.description} ua=${navigator.userAgent.slice(-60)}`;
      }),
    );
    await zzShot("right after theme");
    await zzProbe("after first shot");
    await zzShot("second");
    await zzShot("canvas only", { clip: { x: 500, y: 300, width: 200, height: 200 } });
    await zzShot("no canvas area", { clip: { x: 0, y: 0, width: 300, height: 60 } });
    await zzProbe("end");
    await page.screenshot({
      path: test.info().outputPath("modifiers-light.png"),
    });
    await page
      .getByRole("button", { name: "Fermer le panneau", exact: true })
      .click();
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 1000 });
      const toolbar = page.getByRole("group", {
        name: "Outils de la visionneuse",
        exact: true,
      });
      const toolbarBounds = await toolbar.boundingBox();
      const modifierBounds = await modifiers.boundingBox();
      if (!toolbarBounds || !modifierBounds)
        throw new Error("Missing toolbar or modifier bounds");
      expect(modifierBounds.x).toBeGreaterThan(
        toolbarBounds.x + toolbarBounds.width,
      );
      await expect(
        modifiers.getByRole("button", { name: /^Retirer / }),
      ).toHaveCount(3);
      expect(
        await canvas.evaluate(
          (element, original) => element === original,
          originalCanvas,
        ),
      ).toBe(true);
    }
    await page.screenshot({
      path: test.info().outputPath("modifiers-closed-light.png"),
    });
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-fr-theme", "dark"),
    );
    await page.screenshot({
      path: test.info().outputPath("modifiers-closed-dark.png"),
    });
  } catch (error) {
    console.error(error);
    console.error(await page.locator("main").ariaSnapshot());
    await page
      .screenshot({
        path: test.info().outputPath("selection-error.png"),
        timeout: 5_000,
      })
      .catch((captureError: unknown) => console.error(captureError));
    throw error;
  } finally {
    await page.close();
    const cleanup = await page.context().newPage();
    cleanup.setDefaultTimeout(15_000);
    cleanup.setDefaultNavigationTimeout(30_000);
    try {
      await cleanup.goto(href, { waitUntil: "domcontentloaded" });
      await waitForHydration(cleanup);
      cleanup.once("dialog", (dialog) => void dialog.accept());
      await cleanup
        .getByRole("button", { name: "Modifier le dossier" })
        .click();
      await cleanup
        .getByRole("button", { name: "Supprimer le dossier" })
        .click();
      await expect(cleanup).toHaveURL(/\/projets$/);
    } finally {
      await cleanup.close();
    }
  }
});
