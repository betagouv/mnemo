/** A finite process run outside the web application, with its job in its environment. */
export type OneOff = {
  /** Entry point in the one-off image's `dist` folder. */
  script: "process-point-cloud-once.js" | "process-ifc-once.js";
  /** The variable that carries the job, as JSON. */
  jobVariable: "MNEMO_POINT_CLOUD_JOB" | "MNEMO_IFC_JOB";
  job: unknown;
};

export interface OneOffLauncher {
  /** Start the process; its outcome is read from object storage. */
  launch(oneOff: OneOff): Promise<void>;
}
