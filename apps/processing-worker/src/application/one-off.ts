/**
 * The finite processes run outside the web application: the entry point of
 * each in the one-off image's `dist` folder, and the variable that carries its
 * job as JSON.
 */
export const oneOffKinds = {
  pointCloud: {
    script: "process-point-cloud-once.js",
    jobVariable: "MNEMO_POINT_CLOUD_JOB",
  },
  ifc: { script: "process-ifc-once.js", jobVariable: "MNEMO_IFC_JOB" },
} as const;

export type OneOffKind = keyof typeof oneOffKinds;

/** One run of a one-off, with its job in its environment. */
export type OneOff = { kind: OneOffKind; job: unknown };

export interface OneOffLauncher {
  /** Start the process; its outcome is read from object storage. */
  launch(oneOff: OneOff): Promise<void>;
}
