import { spawn } from "node:child_process";

import type { OneOff, OneOffLauncher } from "../application/one-off";

/** A built entry point to run with Node instead of the Compose image. */
const bundledScriptVariables: Record<OneOff["script"], string> = {
  "process-point-cloud-once.js": "MNEMO_LOCAL_COPC_BINARY",
  "process-ifc-once.js": "MNEMO_LOCAL_IFC_ONE_OFF",
};

/** Runs a one-off on the development machine and waits for it to end. */
export class LocalOneOffLauncher implements OneOffLauncher {
  async launch(oneOff: OneOff) {
    const bundled = process.env[bundledScriptVariables[oneOff.script]];
    const [command, args] = bundled
      ? ["node", [bundled]]
      : [
          "docker",
          [
            "compose",
            "--env-file",
            process.env.MNEMO_ENV_FILE ?? ".env.local",
            "run",
            "--rm",
            "--no-deps",
            "-e",
            oneOff.jobVariable,
            "processing-worker",
            "node",
            `dist/${oneOff.script}`,
          ],
        ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: process.env.MNEMO_REPO_ROOT ?? process.cwd(),
        env: {
          ...process.env,
          [oneOff.jobVariable]: JSON.stringify(oneOff.job),
        },
        stdio: "inherit",
      });
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`Local one-off exited with code ${code}`)),
      );
    });
  }
}
