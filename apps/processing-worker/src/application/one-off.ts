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

/**
 * Follow a launch without waiting for it. On a development machine a launch
 * lasts as long as the one-off, on Scalingo it only starts it: whoever waits
 * for the outcome reads what the one-off publishes meanwhile, and stops as
 * soon as the launch has failed.
 */
export function watchLaunch(launch: () => Promise<void>) {
  const state: { failure: { error: unknown } | null } = { failure: null };
  void (async () => {
    try {
      await launch();
    } catch (error) {
      state.failure = { error };
    }
  })();
  return {
    throwIfFailed() {
      if (state.failure) throw state.failure.error;
    },
  };
}
