export const processingJobTypes = [
  "process_point_cloud",
  "process_ifc",
] as const;
export type ProcessingJobType = (typeof processingJobTypes)[number];

export const processingJobStatuses = [
  "queued",
  "running",
  "succeeded",
  "failed",
] as const;
export type ProcessingJobStatus = (typeof processingJobStatuses)[number];
