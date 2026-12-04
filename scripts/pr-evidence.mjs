// Captures the screens of a pull request and assembles the before/after sheet.
//
//   node scripts/pr-evidence.mjs capture <before|after> [--grep <pattern>]
//        [--base-url <url>] [--video] [--env-file <profile>]
//   node scripts/pr-evidence.mjs sheet [--sha <commit>]
//
// `capture` runs the evidence scenarios of the working tree
// (apps/web/tests/evidence) against a running server: main for "before",
// the branch for "after". `sheet` pairs the captures by file name and writes
// proof.md (local image paths, ready for `gh --attach`) and index.html.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const labels = ["before", "after"];

const root = path.resolve(import.meta.dirname, "..");

function git(...args) {
  return spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
}

export function evidenceRoot(branch) {
  return path.join(root, ".evidence", branch.replaceAll("/", "-"));
}

function capture(label, options) {
  if (!labels.includes(label)) {
    throw new Error(`Label must be one of ${labels.join(", ")}`);
  }
  const directory = path.join(
    evidenceRoot(git("rev-parse", "--abbrev-ref", "HEAD")),
    label,
  );
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });

  const playwright = [
    "--filter",
    "@mnemo/web",
    "exec",
    "playwright",
    "test",
    "--config",
    "playwright.evidence.config.ts",
    ...(options.grep ? ["--grep", options.grep] : []),
  ];
  const result = spawnSync(
    "node",
    [
      "scripts/with-env-profile.mjs",
      options["env-file"],
      "pnpm",
      ...playwright,
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        MNEMO_EVIDENCE_DIR: directory,
        PLAYWRIGHT_BASE_URL: options["base-url"],
        MNEMO_EVIDENCE_VIDEO: options.video ? "1" : "0",
      },
    },
  );
  const files = readdirSync(directory);
  console.info(`\n${files.length} fichier(s) dans ${directory}`);
  if (result.status !== 0) {
    // On main, a step that drives a control added by the branch fails: the
    // captures taken before it remain and the sheet marks the rest as new.
    console.warn(
      label === "before"
        ? "Un scénario s'est arrêté sur main : les captures suivantes seront marquées « nouveau »."
        : "Un scénario a échoué : corriger avant de publier.",
    );
    if (label === "after") process.exitCode = 1;
  }
}

/** `data-tables--viewer-dark.png` → { key: "data-tables--viewer", theme: "dark" } */
export function describeCapture(file) {
  const match = /^(.+)-(light|dark)\.png$/.exec(file);
  return match
    ? { key: match[1], theme: match[2], kind: "image" }
    : { key: file.replace(/\.[^.]+$/, ""), theme: "", kind: "video" };
}

/** Pairs before/after captures by file name, in a stable order. */
export function pairCaptures(beforeFiles, afterFiles) {
  const names = [...new Set([...beforeFiles, ...afterFiles])].sort();
  return names.map((file) => ({
    file,
    ...describeCapture(file),
    before: beforeFiles.includes(file),
    after: afterFiles.includes(file),
  }));
}

function cell(directory, row, side) {
  if (!row[side]) return side === "before" ? "*nouveau*" : "*supprimé*";
  const image = path.join(directory, side, row.file);
  return `![${row.key} ${row.theme} ${side}](${image})`;
}

export function renderMarkdown(directory, rows, sha) {
  const images = rows.filter((row) => row.kind === "image");
  const videos = rows.filter((row) => row.kind === "video" && row.after);
  const lines = [`## Captures${sha ? ` — ${sha}` : ""}`, ""];
  if (images.length) {
    const hasBefore = images.some((row) => row.before);
    lines.push(
      hasBefore ? "| Écran | Avant (main) | Après |" : "| Écran | Après |",
      hasBefore ? "|---|---|---|" : "|---|---|",
    );
    for (const row of images) {
      const label = `${row.key.replace("--", " · ")} · ${row.theme === "dark" ? "sombre" : "clair"}`;
      lines.push(
        hasBefore
          ? `| ${label} | ${cell(directory, row, "before")} | ${cell(directory, row, "after")} |`
          : `| ${label} | ${cell(directory, row, "after")} |`,
      );
    }
    lines.push("");
  }
  for (const row of videos) {
    lines.push(
      `Parcours ${row.key} :`,
      "",
      path.join(directory, "after", row.file),
      "",
    );
  }
  return lines.join("\n");
}

function renderHtml(rows) {
  const figure = (row, side) =>
    row[side]
      ? `<img src="${side}/${row.file}" alt="${side}">`
      : `<p class="missing">${side === "before" ? "nouveau" : "supprimé"}</p>`;
  const sections = rows
    .filter((row) => row.kind === "image")
    .map(
      (row) => `<section><h2>${row.key} · ${row.theme}</h2>
<div class="pair"><figure><figcaption>Avant</figcaption>${figure(row, "before")}</figure>
<figure><figcaption>Après</figcaption>${figure(row, "after")}</figure></div></section>`,
    )
    .join("\n");
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Captures</title>
<style>body{font-family:system-ui;margin:16px;background:#f6f6f6}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
img{width:100%;border:1px solid #ccc}figure{margin:0}.missing{padding:48px;text-align:center;color:#666;border:1px dashed #aaa}</style>
<h1>Captures avant / après</h1>${sections}</html>`;
}

function sheet(options) {
  const directory = evidenceRoot(git("rev-parse", "--abbrev-ref", "HEAD"));
  const list = (label) => {
    const folder = path.join(directory, label);
    return existsSync(folder) ? readdirSync(folder) : [];
  };
  const rows = pairCaptures(list("before"), list("after"));
  if (!rows.some((row) => row.after)) {
    throw new Error(
      "Aucune capture « after » : lancer `capture after` d'abord",
    );
  }
  const sha = options.sha ?? git("rev-parse", "--short=9", "HEAD");
  const attachments = rows.flatMap((row) =>
    labels
      .filter(
        (label) => row[label] && (label === "after" || row.kind === "image"),
      )
      .map((label) => path.join(directory, label, row.file)),
  );
  writeFileSync(
    path.join(directory, "proof.md"),
    renderMarkdown(directory, rows, sha),
  );
  writeFileSync(path.join(directory, "index.html"), renderHtml(rows));
  writeFileSync(
    path.join(directory, "attachments.txt"),
    `${attachments.join("\n")}\n`,
  );
  console.info(
    [
      `Planche : ${path.join(directory, "index.html")}`,
      `Texte   : ${path.join(directory, "proof.md")}`,
      `Fichiers à joindre (${attachments.length}) : ${path.join(directory, "attachments.txt")}`,
    ].join("\n"),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      grep: { type: "string" },
      "base-url": { type: "string", default: "http://localhost:3200" },
      video: { type: "boolean", default: false },
      "env-file": { type: "string", default: ".env.local" },
      sha: { type: "string" },
    },
  });
  const [command, label] = positionals;
  if (command === "capture") capture(label, values);
  else if (command === "sheet") sheet(values);
  else {
    console.error("Usage: pr-evidence.mjs capture <before|after> | sheet");
    process.exit(2);
  }
}
