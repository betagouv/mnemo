import type { ObjectStorage, StoredObject } from "@mnemo/storage";
import { describe, expect, it, vi } from "vitest";

import type {
  ProjectForActor,
  ProjectRepository,
} from "@/server/projects/application/project-repository";

import { UnsupportedAssetFileError } from "./asset-errors";
import type {
  AssetForActor,
  AssetRepository,
  PendingAsset,
} from "./asset-repository";
import { AssetService } from "./asset-service";

const now = new Date("2026-09-09T10:00:00.000Z");
const project: ProjectForActor = {
  id: "8017a38c-385e-4ef4-87da-7cc1fb2a5e3b",
  title: "Projet test",
  address: null,
  description: null,
  role: "owner",
  createdAt: now,
  updatedAt: now,
};

class ProjectRepositoryStub implements ProjectRepository {
  async listForActor() {
    return [project];
  }

  async findForActor(_actorId: string, projectId: string) {
    return projectId === project.id ? project : undefined;
  }

  async createForActor() {
    return project;
  }

  async updateForActor(): Promise<ProjectForActor | undefined> {
    throw new Error("not used");
  }

  async requestDeletion() {
    return [];
  }
}

class AssetRepositoryStub implements AssetRepository {
  private asset: AssetForActor | undefined;
  enqueuedAssetIds: string[] = [];
  deletionRequests: string[] = [];

  async listForActor() {
    return this.asset ? [this.asset] : [];
  }

  async findForActor() {
    return this.asset
      ? { asset: this.asset, role: "owner" as const }
      : undefined;
  }

  async createPending(input: PendingAsset) {
    this.asset = {
      ...input,
      status: "upload_pending",
      errorMessage: null,
      uploadedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    return this.asset;
  }

  async completeUpload(
    assetId: string,
    uploadedAt: Date,
    { processIfc }: { processIfc: boolean },
  ) {
    if (!this.asset) {
      throw new Error("Missing test asset");
    }

    if (this.asset.kind === "point_cloud" || processIfc)
      this.enqueuedAssetIds.push(assetId);
    this.asset = {
      ...this.asset,
      status: this.asset.kind === "ifc" ? "ready" : "uploaded",
      uploadedAt,
      updatedAt: uploadedAt,
    };
    return this.asset;
  }

  async requestDeletion(assetId: string) {
    this.deletionRequests.push(assetId);
  }
}

class ObjectStorageStub implements ObjectStorage {
  downloadRequests: Array<{ objectKey: string; expiresInSeconds: number }> = [];
  storedObject: StoredObject | null = {
    contentLength: 42,
    contentType: "application/octet-stream",
    etag: "test-etag",
  };

  async createUploadUrl() {
    return "http://storage.local/upload";
  }

  async createDownloadUrl(input: {
    objectKey: string;
    expiresInSeconds: number;
  }) {
    this.downloadRequests.push(input);
    return "http://storage.local/download";
  }

  async createInternalDownloadUrl() {
    return "http://storage.local/internal-download";
  }

  async statObject() {
    return this.storedObject;
  }

  async readObject() {
    return new Uint8Array();
  }

  async readObjectStream() {
    return (async function* () {
      yield new Uint8Array();
    })();
  }

  async writeObject() {}

  async writeObjectStream() {}

  async deleteObject() {}
}

function createService(serverProcessedIfcMinBytes = Infinity) {
  const assets = new AssetRepositoryStub();
  const storage = new ObjectStorageStub();
  const service = new AssetService(
    assets,
    new ProjectRepositoryStub(),
    storage,
    {
      createId: () => "2dc84044-62d6-4e2d-99ae-a8db4446b271",
      now: () => now,
      isServerProcessedIfc: (sizeBytes) =>
        sizeBytes >= serverProcessedIfcMinBytes,
    },
  );

  return { assets, service, storage };
}

describe("AssetService", () => {
  it("creates a short-lived server-owned upload target", async () => {
    await expect(
      createService().service.beginUpload("actor-id", {
        projectId: project.id,
        kind: "point_cloud",
        fileName: "releve.laz",
        mediaType: "application/octet-stream",
        sizeBytes: 42,
      }),
    ).resolves.toMatchObject({
      uploadUrl: "http://storage.local/upload",
      requiredHeaders: { "content-type": "application/octet-stream" },
      asset: {
        status: "upload_pending",
        originalFileName: "releve.laz",
      },
    });
  });

  it("rejects a file whose extension does not match its kind", async () => {
    await expect(
      createService().service.beginUpload("actor-id", {
        projectId: project.id,
        kind: "ifc",
        fileName: "releve.laz",
        mediaType: "application/octet-stream",
        sizeBytes: 42,
      }),
    ).rejects.toBeInstanceOf(UnsupportedAssetFileError);
  });

  it("makes an IFC ready only after checking the stored size", async () => {
    const { assets, service } = createService();
    const started = await service.beginUpload("actor-id", {
      projectId: project.id,
      kind: "ifc",
      fileName: "model.ifc",
      mediaType: "application/x-step",
      sizeBytes: 42,
    });

    await expect(
      service.completeUpload("actor-id", {
        projectId: project.id,
        assetId: started.asset.id,
      }),
    ).resolves.toMatchObject({ status: "ready" });
    expect(assets.enqueuedAssetIds).toEqual([]);
  });

  it("queues the processing of an IFC the IFC server handles", async () => {
    const { assets, service } = createService(42);
    const started = await service.beginUpload("actor-id", {
      projectId: project.id,
      kind: "ifc",
      fileName: "model.ifc",
      mediaType: "application/x-step",
      sizeBytes: 42,
    });

    await expect(
      service.completeUpload("actor-id", {
        projectId: project.id,
        assetId: started.asset.id,
      }),
    ).resolves.toMatchObject({ status: "ready" });
    expect(assets.enqueuedAssetIds).toEqual([started.asset.id]);
  });

  it("opens an uploaded original through a short-lived authorized URL", async () => {
    const { service, storage } = createService();
    const started = await service.beginUpload("actor-id", {
      projectId: project.id,
      kind: "ifc",
      fileName: "model.ifc",
      mediaType: "application/x-step",
      sizeBytes: 42,
    });
    await service.completeUpload("actor-id", {
      projectId: project.id,
      assetId: started.asset.id,
    });

    await expect(
      service.open("actor-id", {
        projectId: project.id,
        assetId: started.asset.id,
      }),
    ).resolves.toMatchObject({
      asset: { id: started.asset.id, status: "ready" },
      downloadUrl: "http://storage.local/download",
      expiresAt: "2026-09-09T10:05:00.000Z",
    });
    expect(storage.downloadRequests).toEqual([
      {
        objectKey: expect.stringContaining(
          `/assets/${started.asset.id}/original.ifc`,
        ),
        expiresInSeconds: 300,
      },
    ]);
  });

  it("queues an idempotent cleanup for a project asset", async () => {
    const { assets, service } = createService();
    const started = await service.beginUpload("actor-id", {
      projectId: project.id,
      kind: "ifc",
      fileName: "model.ifc",
      mediaType: "application/x-step",
      sizeBytes: 42,
    });

    await expect(
      service.delete("actor-id", {
        projectId: project.id,
        assetId: started.asset.id,
      }),
    ).resolves.toEqual({ accepted: true });
    expect(assets.deletionRequests).toEqual([started.asset.id]);
  });
  it("requires project read permission for the processing feed", async () => {
    const projects = new ProjectRepositoryStub();
    const assets = new AssetRepositoryStub();
    const service = new AssetService(assets, projects, new ObjectStorageStub());
    vi.spyOn(projects, "findForActor").mockResolvedValueOnce(undefined);
    await expect(service.list("outsider", project.id)).rejects.toThrow(
      "Project is not available",
    );
  });
});
