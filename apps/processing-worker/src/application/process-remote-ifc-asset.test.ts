import type { ObjectStorage } from "@mnemo/storage";
import { describe, expect, it, vi } from "vitest";

import { createProcessRemoteIfcAssetHandler } from "./process-remote-ifc-asset";
import {
  remoteIfcArtifactKey,
  remoteIfcOutcomeKey,
  type IfcProcessingResult,
  type RemoteIfcJob,
  type RemoteIfcOutcome,
} from "./remote-ifc-protocol";
import { runRemoteIfcJob } from "./run-remote-ifc-job";

const job: RemoteIfcJob = {
  jobId: "0291d65a-a810-4ca2-8c27-28f98b11fb94",
  attempt: 2,
  assetId: "e7371b07-6646-4b62-b559-4ced9e1a56d1",
  projectId: "1a6e6575-6179-4096-a50d-96b0950c7760",
  originalObjectKey: "original.ifc",
  sizeBytes: 1_000,
};
const lease = {
  id: job.jobId,
  assetId: job.assetId,
  type: "process_ifc" as const,
  attempt: job.attempt,
  maxAttempts: 3,
};
const artifactKey = remoteIfcArtifactKey(job);
const outcomeKey = remoteIfcOutcomeKey(job);
const result: IfcProcessingResult = {
  format: "ifc-stream-v1",
  processor: "ifc-lite-server",
  processorVersion: "20.4.0",
  objectKey: artifactKey,
  sizeBytes: 64,
  batchCount: 2,
  meshCount: 3,
};

/** Object storage holding `objects`, by key. */
function storageWith(objects: Record<string, Uint8Array>) {
  const stat = (key: string) =>
    key in objects
      ? {
          contentLength: objects[key]!.byteLength,
          contentType: null,
          etag: null,
        }
      : null;
  return {
    createUploadUrl: vi.fn(),
    createDownloadUrl: vi.fn(),
    createInternalDownloadUrl: vi.fn(),
    statObject: vi.fn(async (key: string) => stat(key)),
    readObject: vi.fn(async (key: string) => objects[key]!),
    readObjectStream: vi.fn(),
    writeObject: vi.fn<ObjectStorage["writeObject"]>(async (input) => {
      objects[input.objectKey] = input.body;
    }),
    writeObjectStream: vi.fn(),
    deleteObject: vi.fn(async (key: string) => {
      delete objects[key];
    }),
  } satisfies ObjectStorage;
}

const json = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

function published(outcome: RemoteIfcOutcome, artifactBytes = 64) {
  return {
    [outcomeKey]: json(outcome),
    [artifactKey]: new Uint8Array(artifactBytes),
    "original.ifc": new Uint8Array(job.sizeBytes),
  };
}

function handlerOn(
  objects: Record<string, Uint8Array>,
  saved: { replacedObjectKey: string | null } | null = {
    replacedObjectKey: null,
  },
) {
  const storage = storageWith(objects);
  const repository = {
    findIfcAsset: vi.fn(async () => ({
      id: job.assetId,
      projectId: job.projectId,
      originalObjectKey: job.originalObjectKey,
      sizeBytes: job.sizeBytes,
    })),
    saveResult: vi.fn(async () => saved),
  };
  const launcher = { launch: vi.fn(async () => {}) };
  const handle = createProcessRemoteIfcAssetHandler({
    repository,
    storage,
    launcher,
    pollIntervalMs: 1,
    resultTimeoutMs: 50,
    workerId: "worker-1",
  });
  return { handle, storage, repository, launcher, objects };
}

const succeeded: RemoteIfcOutcome = {
  jobId: job.jobId,
  attempt: job.attempt,
  status: "succeeded",
  result,
};

describe("remote IFC job handler", () => {
  it("launches the one-off and records the artifact it published", async () => {
    const { handle, repository, launcher, objects } = handlerOn(
      published(succeeded),
    );

    await handle(lease);

    expect(launcher.launch).toHaveBeenCalledWith(job);
    expect(repository.saveResult).toHaveBeenCalledWith(
      job.assetId,
      result,
      expect.any(Date),
      { jobId: job.jobId, attempt: 2, workerId: "worker-1" },
    );
    expect(Object.keys(objects).sort()).toEqual(
      [artifactKey, "original.ifc"].sort(),
    );
  });

  it("removes the artifact a new one replaces", async () => {
    const previous = "projects/p/assets/a/derived/previous.ifcstream";
    const { handle, objects } = handlerOn(
      { ...published(succeeded), [previous]: new Uint8Array(8) },
      { replacedObjectKey: previous },
    );

    await handle(lease);

    expect(objects).not.toHaveProperty(previous);
    expect(objects).toHaveProperty(artifactKey);
  });

  it("fails with the one-off's error", async () => {
    const { handle, repository } = handlerOn(
      published({
        jobId: job.jobId,
        attempt: job.attempt,
        status: "failed",
        error: "Unsupported schema",
      }),
    );

    await expect(handle(lease)).rejects.toThrow("Unsupported schema");
    expect(repository.saveResult).not.toHaveBeenCalled();
  });

  it("rejects the result of another attempt", async () => {
    const { handle, repository } = handlerOn(
      published({ ...succeeded, attempt: 1 }),
    );

    await expect(handle(lease)).rejects.toThrow("job attempt");
    expect(repository.saveResult).not.toHaveBeenCalled();
  });

  it("rejects a result that names an object outside its attempt", async () => {
    const { handle } = handlerOn(
      published({
        ...succeeded,
        result: { ...result, objectKey: "projects/other/model.ifcstream" },
      }),
    );

    await expect(handle(lease)).rejects.toThrow("unexpected object");
  });

  it("rejects an artifact shorter than announced", async () => {
    const { handle, repository } = handlerOn(published(succeeded, 12));

    await expect(handle(lease)).rejects.toThrow("missing or incomplete");
    expect(repository.saveResult).not.toHaveBeenCalled();
  });

  it("discards the artifact when the asset was deleted meanwhile", async () => {
    const { handle, objects } = handlerOn(published(succeeded), null);

    await expect(handle(lease)).rejects.toThrow("deleted");
    expect(objects).not.toHaveProperty(artifactKey);
  });

  it("gives up when no result is published in time", async () => {
    const { handle } = handlerOn({});

    await expect(handle(lease)).rejects.toThrow("timed out");
  });
});

describe("remote IFC one-off", () => {
  const build = vi.fn(async () => result);

  it("publishes the result of its attempt", async () => {
    const objects: Record<string, Uint8Array> = {
      "original.ifc": new Uint8Array(job.sizeBytes),
    };
    await runRemoteIfcJob({
      job,
      storage: storageWith(objects),
      artifacts: { build },
    });

    expect(JSON.parse(new TextDecoder().decode(objects[outcomeKey]))).toEqual(
      succeeded,
    );
  });

  it("publishes the failure before failing", async () => {
    const objects: Record<string, Uint8Array> = {
      "original.ifc": new Uint8Array(job.sizeBytes),
    };
    const artifacts = {
      build: async () => {
        throw new Error("The IFC server answered HTTP 413");
      },
    };

    await expect(
      runRemoteIfcJob({ job, storage: storageWith(objects), artifacts }),
    ).rejects.toThrow("HTTP 413");
    expect(
      JSON.parse(new TextDecoder().decode(objects[outcomeKey])),
    ).toMatchObject({
      status: "failed",
      error: "The IFC server answered HTTP 413",
    });
  });

  it("refuses an original whose size changed", async () => {
    const objects: Record<string, Uint8Array> = {
      "original.ifc": new Uint8Array(12),
    };

    await expect(
      runRemoteIfcJob({
        job,
        storage: storageWith(objects),
        artifacts: { build },
      }),
    ).rejects.toThrow("missing or incomplete");
  });

  it("does not run an attempt whose outcome is already published", async () => {
    const started = vi.fn(async () => result);
    await runRemoteIfcJob({
      job,
      storage: storageWith(published(succeeded)),
      artifacts: { build: started },
    });

    expect(started).not.toHaveBeenCalled();
  });
});
