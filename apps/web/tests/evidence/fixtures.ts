import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Locator, Page } from "@playwright/test";

import { expect, test as e2eTest } from "../e2e/fixtures";
import { gotoHydrated } from "../e2e/hydration";

export { expect };

type Theme = "light" | "dark";

type CaptureOptions = {
  /** Both themes by default: AGENTS.md asks to check light and dark. */
  themes?: Theme[];
  /** Capture one region instead of the viewport. */
  target?: Locator;
};

type Evidence = {
  capture(name: string, options?: CaptureOptions): Promise<void>;
};

export type DemoProject = { title: string; href: string };

const sampleHouse = fileURLToPath(
  new URL("../fixtures/Ifc4_SampleHouse.ifc", import.meta.url),
);

function evidenceDirectory() {
  const directory = process.env.MNEMO_EVIDENCE_DIR;
  if (!directory) {
    throw new Error(
      "MNEMO_EVIDENCE_DIR is required: run scripts/pr-evidence.mjs",
    );
  }
  return directory;
}

/** `data-tables.evidence.ts` → `data-tables`, the prefix of its captures. */
function scenarioPrefix(testFile: string) {
  return path.basename(testFile).replace(/\.evidence\.ts$/, "");
}

async function waitForTwoFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

function isTheme(value: string | null): value is Theme {
  return value === "light" || value === "dark";
}

/** The Next.js development indicator would cover the site footer. */
async function hideDevelopmentOverlay(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
}

async function setTheme(page: Page, theme: Theme) {
  await page.evaluate(
    (value) => document.documentElement.setAttribute("data-fr-theme", value),
    theme,
  );
  await waitForTwoFrames(page);
}

export const test = e2eTest.extend<{
  evidence: Evidence;
  demoProject: DemoProject;
}>({
  evidence: async ({ page }, provide, testInfo) => {
    const directory = evidenceDirectory();
    const prefix = scenarioPrefix(testInfo.file);
    await mkdir(directory, { recursive: true });
    const taken = new Set<string>();

    await provide({
      async capture(
        name: string,
        { themes = ["light", "dark"], target }: CaptureOptions = {},
      ) {
        if (taken.has(name)) throw new Error(`Capture "${name}" taken twice`);
        taken.add(name);
        const initialTheme = await page
          .locator("html")
          .getAttribute("data-fr-theme");
        await hideDevelopmentOverlay(page);
        for (const theme of themes) {
          await setTheme(page, theme);
          const file = path.join(directory, `${prefix}--${name}-${theme}.png`);
          const options = {
            path: file,
            animations: "disabled",
            caret: "hide",
          } as const;
          if (target) await target.screenshot(options);
          else await page.screenshot(options);
        }
        if (isTheme(initialTheme)) await setTheme(page, initialTheme);
      },
    });

    const video = page.video();
    if (video) {
      await page.close();
      await video.saveAs(path.join(directory, `${prefix}.webm`));
    }
  },

  // A project built from the repository fixtures, never from local data:
  // pull requests are public and the local database holds client models.
  demoProject: async ({ page }, provide) => {
    // A fixed title keeps before and after captures identical; each run
    // uses a fresh account, so the title is unique within it.
    const title = "Projet de démonstration";
    await gotoHydrated(page, "/projets");
    await page.getByRole("button", { name: "Nouveau dossier" }).click();
    await page.getByLabel("Titre du dossier").fill(title);
    await page.getByRole("button", { name: "Créer le dossier" }).click();
    const href = await page
      .getByRole("link", { name: title, exact: true })
      .getAttribute("href");
    if (!href) throw new Error("Project URL missing");
    await gotoHydrated(page, href);
    await page.locator('input[type="file"]').setInputFiles(sampleHouse);
    await expect(
      page.getByRole("heading", { name: "Ifc4_SampleHouse.ifc", exact: true }),
    ).toBeVisible();
    // The e2e teardown deletes the projects of the temporary account.
    await provide({ title, href });
  },
});

export async function openViewer(page: Page, project: DemoProject) {
  await gotoHydrated(page, `${project.href}/viewer`);
  await expect(
    page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
  ).toBeVisible({ timeout: 120_000 });
}
