import { defineConfig, devices } from "@playwright/test";

// Evidence scenarios capture screens for a pull request; they are not tests
// and never run in CI. `scripts/pr-evidence.mjs` runs them against the
// development server of the version to show: main for "before", the branch
// for "after".
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3200";
if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)) {
  throw new Error("Evidence may only be captured on a local server");
}

export default defineConfig({
  testDir: "./tests/evidence",
  testMatch: "**/*.evidence.ts",
  globalSetup: "./tests/e2e/auth-setup.ts",
  globalTeardown: "./tests/e2e/auth-teardown.ts",
  outputDir: "./test-results/evidence",
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 60_000 },
  reporter: "list",
  use: {
    baseURL,
    video:
      process.env.MNEMO_EVIDENCE_VIDEO === "1"
        ? { mode: "on", size: { width: 1440, height: 900 } }
        : "off",
  },
  projects: [
    {
      name: "chrome",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          args: [
            "--enable-gpu",
            "--enable-webgpu",
            "--enable-unsafe-webgpu",
            "--use-angle=default",
            "--ignore-gpu-blocklist",
          ],
        },
      },
    },
  ],
});
