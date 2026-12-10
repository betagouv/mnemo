import type { ObjectStorage } from "@mnemo/storage";
import { describe, expect, it, vi } from "vitest";

import { createProcessRemoteIfcAssetHandler } from "./process-remote-ifc-asset";
import {
  remoteIfcArtifactKey,
  remoteIfcOutcomeKey,
  remoteIfcProgressKey,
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
const progressKey = remoteIfcProgressKey(job);
const result: IfcProcessingResult = {
  format: "ifc-stream-v2",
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
    saveProgress: vi.fn(async () => true),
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

  it("relays the progress the one-off publishes, then removes its snapshot", async () => {
    const progress = {
      phase: "converting" as const,
      percent: 40,
      updatedAt: "2026-12-10T12:00:00.000Z",
    };
    const { handle, repository, objects } = handlerOn({
      [progressKey]: json({
        jobId: job.jobId,
        attempt: job.attempt,
        sequence: 3,
        progress,
      }),
      [artifactKey]: new Uint8Array(64),
    });
    // The one-off ends once its progress has been read.
    repository.saveProgress.mockImplementation(async () => {
      objects[outcomeKey] = json(succeeded);
      return true;
    });

    await handle(lease);

    expect(repository.saveProgress).toHaveBeenCalledExactlyOnceWith(progress, {
      jobId: job.jobId,
      attempt: 2,
      workerId: "worker-1",
    });
    expect(objects).not.toHaveProperty(progressKey);
  });

  it("relays progress while a local launch is still running", async () => {
    const progress = {
      phase: "indexing" as const,
      percent: null,
      updatedAt: "2026-12-10T12:00:00.000Z",
    };
    const { handle, repository, launcher, objects } = handlerOn({
      [artifactKey]: new Uint8Array(64),
    });
    // The launch ends with the one-off, after it has published both.
    launcher.launch.mockImplementation(async () => {
      objects[progressKey] = json({
        jobId: job.jobId,
        attempt: job.attempt,
        sequence: 1,
        progress,
      });
      await vi.waitFor(
        () => expect(repository.saveProgress).toHaveBeenCalled(),
        { interval: 1 },
      );
      objects[outcomeKey] = json(succeeded);
    });

    await handle(lease);

    expect(repository.saveProgress).toHaveBeenCalledWith(
      progress,
      expect.anything(),
    );
  });

  it("fails with the error of a launch that could not start", async () => {
    const { handle, launcher } = handlerOn({});
    launcher.launch.mockRejectedValue(
      new Error("Local one-off exited with code 1"),
    );

    await expect(handle(lease)).rejects.toThrow("exited with code 1");
  });

  it("ignores the progress of another attempt", async () => {
    const { handle, repository } = handlerOn({
      [progressKey]: json({
        jobId: job.jobId,
        attempt: 1,
        sequence: 1,
        progress: {
          phase: "starting",
          percent: null,
          updatedAt: "2026-12-10T12:00:00.000Z",
        },
      }),
    });

    await expect(handle(lease)).rejects.toThrow("timed out");
    expect(repository.saveProgress).not.toHaveBeenCalled();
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

  it("publishes how far it has got", async () => {
    const objects: Record<string, Uint8Array> = {
      "original.ifc": new Uint8Array(job.sizeBytes),
    };
    await runRemoteIfcJob({
      job,
      storage: storageWith(objects),
      artifacts: {
        build: async (_job, reportProgress) => {
          reportProgress({ phase: "converting", percent: 40 });
          return result;
        },
      },
    });

    expect(
      JSON.parse(new TextDecoder().decode(objects[progressKey])),
    ).toMatchObject({
      jobId: job.jobId,
      attempt: job.attempt,
      sequence: 2,
      progress: { phase: "converting", percent: 40 },
    });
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
