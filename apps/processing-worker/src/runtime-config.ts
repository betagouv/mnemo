import { fileURLToPath } from "node:url";

import { oneOffKinds } from "./application/one-off";
import { remoteIfcJobSchema } from "./application/remote-ifc-protocol";
import { remotePointCloudJobSchema } from "./application/remote-point-cloud-protocol";

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function storageConfig() {
  return {
    endpoint: required("S3_ENDPOINT"),
    region: required("S3_REGION"),
    bucket: required("S3_BUCKET"),
    accessKeyId: required("S3_ACCESS_KEY"),
    secretAccessKey: required("S3_SECRET_KEY"),
  };
}

function positiveInteger(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim() || fallback);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive integer`);
  return value;
}

export function getIfcOneOffConfig() {
  return {
    job: remoteIfcJobSchema.parse(
      JSON.parse(required(oneOffKinds.ifc.jobVariable)) as unknown,
    ),
    storage: storageConfig(),
    serverBinaryPath:
      process.env.IFC_SERVER_BINARY?.trim() ||
      fileURLToPath(new URL("../bin/ifc-lite-server", import.meta.url)),
    workerThreads: positiveInteger("IFC_WORKER_THREADS", 2),
    // Compared with the decompressed size of an .ifczip.
    maxFileSizeMb: positiveInteger("IFC_MAX_FILE_SIZE_MB", 4_096),
  };
}

export function getPointCloudOneOffConfig() {
  return {
    job: remotePointCloudJobSchema.parse(
      JSON.parse(required(oneOffKinds.pointCloud.jobVariable)) as unknown,
    ),
    storage: storageConfig(),
    untwinePath:
      process.env.UNTWINE_PATH?.trim() ||
      fileURLToPath(new URL("../bin/untwine", import.meta.url)),
  };
}
