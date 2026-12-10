import { spawn } from "node:child_process";

import {
  oneOffKinds,
  type OneOff,
  type OneOffKind,
  type OneOffLauncher,
} from "../application/one-off";

/** A built entry point to run with Node instead of the Compose image. */
const bundledScriptVariables: Record<OneOffKind, string> = {
  pointCloud: "MNEMO_LOCAL_COPC_BINARY",
  ifc: "MNEMO_LOCAL_IFC_ONE_OFF",
};

/** Runs a one-off on the development machine and waits for it to end. */
export class LocalOneOffLauncher implements OneOffLauncher {
  async launch({ kind, job }: OneOff) {
    const { script, jobVariable } = oneOffKinds[kind];
    const bundled = process.env[bundledScriptVariables[kind]];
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
            jobVariable,
            "processing-worker",
            "node",
            `dist/${script}`,
          ],
        ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: process.env.MNEMO_REPO_ROOT ?? process.cwd(),
        env: {
          ...process.env,
          [jobVariable]: JSON.stringify(job),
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
