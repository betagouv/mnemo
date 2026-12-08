import { copyFile, cp, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const template = join(repoRoot, "infrastructure/scalingo-copc");
const ifcServer = join(repoRoot, "infrastructure/scalingo-ifc-rust");
const dist = join(repoRoot, "apps/processing-worker/dist");
const output = process.argv[2] && resolve(process.argv[2]);

if (!output) {
  throw new Error(
    "Usage: node apps/processing-worker/scripts/package-scalingo.mjs <empty-output-directory>",
  );
}
if ((await readdir(output).catch(() => [])).length) {
  throw new Error(
    "Output directory must be empty to avoid overwriting user files",
  );
}
const entryPoints = ["process-point-cloud-once.js", "process-ifc-once.js"];
const built = await readdir(dist);
if (!entryPoints.every((entryPoint) => built.includes(entryPoint))) {
  throw new Error("Build @mnemo/processing-worker before packaging");
}

await mkdir(output, { recursive: true });
await cp(template, output, { recursive: true });
await mkdir(join(output, "dist"), { recursive: true });
for (const entryPoint of entryPoints) {
  await copyFile(join(dist, entryPoint), join(output, "dist", entryPoint));
}
// The IFC one-off runs the server pinned for mnemo-ifc-rust (ADR 0024).
await copyFile(
  join(ifcServer, "ifc-lite-server.json"),
  join(output, "ifc-lite-server.json"),
);
await copyFile(
  join(ifcServer, "scripts/install-server.mjs"),
  join(output, "scripts/install-server.mjs"),
);
console.info(`Scalingo one-off source ready in ${output}`);
