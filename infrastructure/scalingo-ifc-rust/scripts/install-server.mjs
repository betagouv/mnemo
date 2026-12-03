// Downloads the IFC-Lite server binary pinned in ifc-lite-server.json and
// installs it at bin/ifc-lite-server after checking its SHA-256 (ADR 0024).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { url, sha256 } = JSON.parse(
  readFileSync(join(root, "ifc-lite-server.json"), "utf8"),
);

const downloadTimeoutMs = 120_000;
const downloadAttempts = 3;

async function download() {
  let failure;
  for (let attempt = 1; attempt <= downloadAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(downloadTimeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`IFC-Lite server download failed from ${url}: ${failure}`);
}

const archive = await download();
const digest = createHash("sha256").update(archive).digest("hex");
if (digest !== sha256)
  throw new Error(
    `IFC-Lite server checksum mismatch: expected ${sha256}, got ${digest}`,
  );

const workDir = mkdtempSync(join(tmpdir(), "ifc-lite-server-"));
try {
  const archivePath = join(workDir, "server.tar.gz");
  writeFileSync(archivePath, archive);
  mkdirSync(join(root, "bin"), { recursive: true });
  execFileSync("tar", [
    "-xzf",
    archivePath,
    "-C",
    join(root, "bin"),
    "ifc-lite-server",
  ]);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
console.log(`IFC-Lite server installed from ${url}`);
