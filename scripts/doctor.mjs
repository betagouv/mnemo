// Read-only check of the local environment before driving or capturing the
// app. One line per check; a failure names the command that fixes it.
//
//   node scripts/doctor.mjs [--env-file .env.local]
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseArgs, parseEnv } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: { "env-file": { type: "string", default: ".env.local" } },
});
const envFile = values["env-file"];
const profile = parseEnv(readFileSync(path.join(root, envFile), "utf8"));
const port = (name, fallback) => profile[name] ?? fallback;
const webPort = port("MNEMO_WEB_PORT", "3200");

async function httpOk(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
    return response.ok;
  } catch {
    return false;
  }
}

function tcpOpen(portNumber) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: Number(portNumber) });
    socket.setTimeout(2_000);
    socket.once("connect", () => resolve(socket.end() && true));
    socket.once("timeout", () => resolve(socket.destroy() && false));
    socket.once("error", () => resolve(false));
  });
}

/** The directory of the process listening on the port, on Linux. */
function listenerDirectory(portNumber) {
  const sockets = spawnSync("ss", ["-ltnpH", `sport = :${portNumber}`], {
    encoding: "utf8",
  });
  const pid = /pid=(\d+)/.exec(sockets.stdout ?? "")?.[1];
  if (!pid) return null;
  try {
    return realpathSync(`/proc/${pid}/cwd`);
  } catch {
    return null;
  }
}

const startServices = `make dev ENV_FILE=${envFile}`;
const checks = [
  {
    name: `PostgreSQL :${port("MNEMO_POSTGRES_PORT", "5436")}`,
    run: () => tcpOpen(port("MNEMO_POSTGRES_PORT", "5436")),
    fix: startServices,
  },
  {
    name: `MinIO :${port("MNEMO_MINIO_PORT", "9200")}`,
    run: () =>
      httpOk(
        `http://localhost:${port("MNEMO_MINIO_PORT", "9200")}/minio/health/live`,
      ),
    fix: startServices,
  },
  {
    name: `Serveur IFC-Lite :${port("MNEMO_IFC_SERVER_PORT", "3301")}`,
    run: () =>
      httpOk(
        `http://localhost:${port("MNEMO_IFC_SERVER_PORT", "3301")}/api/v1/health`,
      ),
    fix: startServices,
  },
  {
    name: `Next.js :${webPort} répond`,
    run: () => httpOk(`http://localhost:${webPort}/api/health`),
    fix: startServices,
  },
  {
    name: `Next.js :${webPort} sert ce dépôt (${root})`,
    run: () => {
      const directory = listenerDirectory(webPort);
      return directory !== null && directory.startsWith(realpathSync(root));
    },
    fix: `arrêter le serveur d'un autre checkout, puis ${startServices}`,
  },
  {
    name: "Aucun e-mail réel (BREVO_API_KEY vide)",
    run: () => !profile.BREVO_API_KEY,
    fix: `vider BREVO_API_KEY dans ${envFile} avant un parcours qui invite ou inscrit`,
    warning: true,
  },
];

let failed = false;
for (const check of checks) {
  const ok = await check.run();
  const mark = ok ? "ok  " : check.warning ? "warn" : "FAIL";
  console.info(`${mark} ${check.name}${ok ? "" : ` → ${check.fix}`}`);
  if (!ok && !check.warning) failed = true;
}
process.exitCode = failed ? 1 : 0;
