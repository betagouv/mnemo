// Runs the browser tests that cover the files changed since main, against the
// running development server. Prints which tests it picked and why.
//
//   node scripts/qa.mjs [--base main] [--list] [--all] [--screenshots]
//        [--headed] [--env-file .env.local]
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const specDirectory = "apps/web/tests/e2e";

// Source area → browser tests that walk through it. Keep in step with the
// feature table of AGENTS.md when a slice or a spec is added.
export const coverage = [
  ["apps/web/src/features/configure-point-cloud/", ["point-cloud"]],
  [
    "apps/web/src/features/configure-user-settings/",
    ["user-settings", "section-caps"],
  ],
  [
    "apps/web/src/features/control-section/",
    ["section-gizmos", "section-caps"],
  ],
  ["apps/web/src/features/delete-asset/", ["project-detail"]],
  ["apps/web/src/features/delete-project/", ["project-detail"]],
  ["apps/web/src/features/explore-bim-model/", ["scene-selection"]],
  ["apps/web/src/features/filter-bim-model/", ["bim-filters"]],
  [
    "apps/web/src/features/manage-bcf-topics/",
    ["bcf-workspace", "bcf-exchange"],
  ],
  ["apps/web/src/features/manage-data-tables/", ["data-tables"]],
  ["apps/web/src/features/manage-measurements/", ["measurements"]],
  ["apps/web/src/features/manage-project-access/", ["project-access"]],
  ["apps/web/src/features/manage-project-metadata/", ["project-detail"]],
  ["apps/web/src/features/manage-users/", ["admin-users"]],
  ["apps/web/src/features/measure-scene/", ["measurements"]],
  ["apps/web/src/features/track-asset-processing/", ["processing-progress"]],
  ["apps/web/src/features/upload-asset/", ["project-detail"]],
  ["apps/web/src/features/view-floor-plans/", ["floor-plan"]],
  ["apps/web/src/entities/bcf/", ["bcf-workspace"]],
  ["apps/web/src/entities/measurement/", ["measurements"]],
  ["apps/web/src/screens/account/", ["auth"]],
  ["apps/web/src/screens/auth/", ["auth"]],
  ["apps/web/src/screens/admin-users/", ["admin-users"]],
  ["apps/web/src/screens/home/", ["home"]],
  ["apps/web/src/screens/project-access/", ["project-access"]],
  ["apps/web/src/screens/project-detail/", ["project-detail"]],
  ["apps/web/src/screens/projects/", ["project-detail"]],
  ["apps/web/src/screens/project-viewer/", ["viewer-tools"]],
  ["apps/web/src/widgets/ifc-viewer/", ["viewer-tools", "scene-selection"]],
  ["apps/web/src/widgets/project-assets/", ["project-detail"]],
  ["apps/web/src/widgets/site-shell/", ["home", "display-settings"]],
  ["apps/web/src/server/accounts/", ["admin-users"]],
  ["apps/web/src/server/bcf/", ["bcf-workspace", "bcf-exchange"]],
  ["apps/web/src/server/measurements/", ["measurements"]],
  ["apps/web/src/server/user-settings/", ["user-settings"]],
  [
    "packages/ifc-viewer-adapter/src/section/",
    ["section-gizmos", "section-caps"],
  ],
  [
    "packages/ifc-viewer-adapter/",
    ["ifc-federation", "ifc-browser-cache", "scene-selection"],
  ],
  ["packages/point-cloud-viewer-adapter/", ["point-cloud"]],
  [
    "packages/point-cloud-processing-adapter/",
    ["point-cloud", "processing-progress"],
  ],
  ["packages/bcf-adapter/", ["bcf-exchange"]],
];

/** Returns each picked spec with the changed files that picked it. */
export function selectSpecs(changedFiles) {
  const picked = new Map();
  const unmapped = [];
  const pick = (spec, reason) =>
    picked.set(spec, [...(picked.get(spec) ?? []), reason]);
  for (const file of changedFiles) {
    const spec = /^apps\/web\/tests\/e2e\/([\w-]+)\.spec\.ts$/.exec(file)?.[1];
    if (spec) {
      pick(spec, file);
      continue;
    }
    const specs = coverage.find(([prefix]) => file.startsWith(prefix))?.[1];
    if (specs) specs.forEach((name) => pick(name, file));
    else if (/^(apps\/web\/src|packages)\//.test(file)) unmapped.push(file);
  }
  return { picked, unmapped };
}

function changedSince(base) {
  const git = (...args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" })
      .stdout.split("\n")
      .filter(Boolean);
  const mergeBase = git("merge-base", base, "HEAD")[0];
  return [
    ...new Set([
      ...git("diff", "--name-only", mergeBase),
      ...git("ls-files", "--others", "--exclude-standard"),
    ]),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "main" },
      list: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      screenshots: { type: "boolean", default: false },
      headed: { type: "boolean", default: false },
      "env-file": { type: "string", default: ".env.local" },
      "base-url": { type: "string", default: "http://localhost:3200" },
    },
  });

  let specs;
  if (values.all) {
    specs = readdirSync(path.join(root, specDirectory))
      .filter((file) => file.endsWith(".spec.ts"))
      .map((file) => file.replace(/\.spec\.ts$/, ""));
    console.info(`Tous les tests navigateur (${specs.length}).`);
  } else {
    const { picked, unmapped } = selectSpecs(changedSince(values.base));
    for (const [spec, reasons] of picked) {
      console.info(
        `${spec}.spec.ts ← ${reasons.slice(0, 3).join(", ")}${reasons.length > 3 ? ` (+${reasons.length - 3})` : ""}`,
      );
    }
    if (unmapped.length) {
      console.info(`Sans test navigateur associé : ${unmapped.join(", ")}`);
    }
    specs = [...picked.keys()];
  }
  if (!specs.length) {
    console.info("Aucun test navigateur concerné par le diff.");
    process.exit(0);
  }
  if (values.list) process.exit(0);

  const result = spawnSync(
    "node",
    [
      "scripts/with-env-profile.mjs",
      values["env-file"],
      "pnpm",
      "--filter",
      "@mnemo/web",
      "exec",
      "playwright",
      "test",
      "--workers=1",
      ...(values.headed ? ["--headed"] : []),
      ...specs.map((spec) => `tests/e2e/${spec}.spec.ts`),
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        PLAYWRIGHT_BASE_URL: values["base-url"],
        MNEMO_QA_SCREENSHOTS: values.screenshots ? "1" : "0",
      },
    },
  );
  if (values.screenshots) {
    console.info(`Captures : ${path.join(root, "apps/web/test-results")}`);
  }
  process.exit(result.status ?? 1);
}
