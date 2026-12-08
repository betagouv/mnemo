import type { ObjectStorage } from "@mnemo/storage";
import { describe, expect, it, vi } from "vitest";

import { AssetAccessDeniedError } from "@/server/assets/application/asset-errors";
import type { AssetService } from "@/server/assets/application/asset-service";

import { IfcArtifactService, type IfcArtifact } from "./ifc-artifact-service";

const stored: IfcArtifact = {
  format: "ifc-stream-v1",
  objectKey: "projects/p/assets/a/derived/model.ifcstream",
  sizeBytes: 5,
  batchCount: 2,
};

function serviceFor(input: {
  asset?: { kind: "ifc" | "point_cloud"; status: string } | null;
  artifact?: IfcArtifact | null;
}) {
  const asset =
    input.asset === undefined ? { kind: "ifc", status: "ready" } : input.asset;
  const released = vi.fn();
  const storage = {
    readObjectStream: vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        try {
          yield new Uint8Array([1, 2]);
          yield new Uint8Array([3, 4, 5]);
        } finally {
          released();
        }
      },
    })),
  } as unknown as ObjectStorage;
  const assets = {
    locateOriginal: vi.fn(async () => {
      if (!asset) throw new AssetAccessDeniedError("not a member");
      return asset;
    }),
  } as unknown as AssetService;
  const service = new IfcArtifactService(assets, storage, {
    find: async () => (input.artifact === undefined ? stored : input.artifact),
  });
  return { service, storage, released };
}

const open = (service: IfcArtifactService) =>
  service.open("actor", "project", "asset");

describe("IFC artifact service", () => {
  it("streams the stored artifact with its length and batch count", async () => {
    const { service, storage } = serviceFor({});

    const response = (await open(service))!;

    expect(storage.readObjectStream).toHaveBeenCalledWith(stored.objectKey);
    expect(response.headers.get("content-length")).toBe("5");
    expect(response.headers.get("x-mnemo-ifc-batch-count")).toBe("2");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it("releases the object when the reader stops", async () => {
    const { service, released } = serviceFor({});

    const reader = (await open(service))!.body!.getReader();
    await reader.read();
    await reader.cancel();

    expect(released).toHaveBeenCalledOnce();
  });

  it("has nothing to serve before the model is processed", async () => {
    const { service, storage } = serviceFor({ artifact: null });

    expect(await open(service)).toBeNull();
    expect(storage.readObjectStream).not.toHaveBeenCalled();
  });

  it("does not serve a format this version cannot replay", async () => {
    const { service } = serviceFor({
      artifact: { ...stored, format: "ifc-stream-v2" },
    });

    expect(await open(service)).toBeNull();
  });

  it("serves nothing for a model that is not a ready IFC", async () => {
    for (const asset of [
      { kind: "point_cloud" as const, status: "ready" },
      { kind: "ifc" as const, status: "failed" },
    ])
      expect(await open(serviceFor({ asset }).service)).toBeNull();
  });

  it("refuses an actor outside the project", async () => {
    const { service, storage } = serviceFor({ asset: null });

    await expect(open(service)).rejects.toBeInstanceOf(AssetAccessDeniedError);
    expect(storage.readObjectStream).not.toHaveBeenCalled();
  });
});
