import { mkdir } from "node:fs/promises";
import path from "node:path";
import { encodeBcfArchive } from "@mnemo/bcf-adapter";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { expect, test as e2eTest } from "../e2e/fixtures";
import { gotoHydrated } from "../e2e/hydration";
import {
  demoHouseModels,
  demoHouseSurvey,
  demoHouseTopics,
} from "./demo-house";

export { expect };

type Theme = "light" | "dark";

type CaptureOptions = {
  /** Light only by default; add "dark" when the change concerns the theme. */
  themes?: Theme[];
  /** Capture one region instead of the viewport. */
  target?: Locator;
  /** Leave the pointer where it is: moving it away would continue a drag. */
  duringGesture?: boolean;
};

type Evidence = {
  capture(name: string, options?: CaptureOptions): Promise<void>;
};

export type DemoProject = { title: string; href: string };

/** What the demo project contains besides its six models. */
export type DemoOptions = {
  /** Four BCF topics with comments, on elements of the house. */
  bcf: boolean;
  /** The simulated survey; its COPC conversion adds about a minute. */
  pointCloud: boolean;
};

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
  demo: DemoOptions;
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
        { themes = ["light"], target, duringGesture }: CaptureOptions = {},
      ) {
        if (taken.has(name)) throw new Error(`Capture "${name}" taken twice`);
        taken.add(name);
        const initialTheme = await page
          .locator("html")
          .getAttribute("data-fr-theme");
        await hideDevelopmentOverlay(page);
        // A hovered control would show its tooltip in the capture.
        if (!duringGesture) await page.mouse.move(0, 0);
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

  demo: [{ bcf: true, pointCloud: false }, { option: true }],

  // The demo house, built from the repository fixtures through the app's
  // own upload and BCF import paths. Never local data: pull requests are
  // public and the local database holds client models.
  demoProject: async ({ page, request, demo }, provide) => {
    // A fixed title keeps before and after captures identical; each run
    // uses a fresh account, so the title is unique within it.
    const title = "Maison de démonstration";
    await gotoHydrated(page, "/projets");
    await page.getByRole("button", { name: "Nouveau dossier" }).click();
    await page.getByLabel("Titre du dossier").fill(title);
    await page.getByRole("button", { name: "Créer le dossier" }).click();
    const href = await page
      .getByRole("link", { name: title, exact: true })
      .getAttribute("href");
    const projectId = href?.split("/").at(-1);
    if (!href || !projectId) throw new Error("Project URL missing");

    for (const model of demoHouseModels) await upload(page, href, model);
    if (demo.pointCloud) await uploadSurvey(page, request, href, projectId);
    if (demo.bcf) {
      const archive = await encodeBcfArchive({
        projectId,
        projectName: title,
        topics: demoHouseTopics,
      });
      const imported = await request.post(`/api/projects/${projectId}/bcf`, {
        data: Buffer.from(archive),
        headers: { "content-type": "application/zip" },
      });
      expect(imported.ok()).toBe(true);
    }
    // The e2e teardown deletes the projects of the temporary account.
    await provide({ title, href });
  },
});

async function upload(
  page: Page,
  href: string,
  file: { name: string; path: string },
) {
  await gotoHydrated(page, href);
  await expect(page.locator('input[type="file"]')).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles(file.path);
  await expect(
    page.getByRole("article").filter({ hasText: file.name }),
  ).toBeVisible();
}

/** Uploads the simulated survey and waits for its COPC conversion. */
async function uploadSurvey(
  page: Page,
  request: APIRequestContext,
  href: string,
  projectId: string,
) {
  await upload(page, href, demoHouseSurvey);
  const assetId = await page
    .getByRole("article")
    .filter({ hasText: demoHouseSurvey.name })
    .getAttribute("data-asset-id");
  const source = `/api/projects/${projectId}/assets/${assetId}/point-cloud/source`;
  await expect
    .poll(async () => (await request.get(source)).status(), {
      timeout: 240_000,
      intervals: [2_000, 5_000],
    })
    .toBe(200);
}

export async function openViewer(page: Page, project: DemoProject) {
  await gotoHydrated(page, `${project.href}/viewer`);
  await expect(
    page.locator('canvas[aria-label^="Vue 3D"][data-phase="ready"]'),
  ).toBeVisible({ timeout: 120_000 });
}
