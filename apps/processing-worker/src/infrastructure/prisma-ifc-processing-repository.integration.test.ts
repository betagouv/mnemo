import { randomUUID } from "node:crypto";

import { createPrismaDatabase } from "@mnemo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IfcProcessingResult } from "../application/remote-ifc-protocol";
import { PrismaIfcProcessingRepository } from "./prisma-ifc-processing-repository";
import { PrismaProcessingJobQueue } from "./prisma-processing-job-queue";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for worker integration tests");
}

const database = createPrismaDatabase({
  connectionString: databaseUrl,
  maxConnections: 4,
});
const actorId = randomUUID();
const projectId = randomUUID();
// Keep fixtures in the future so a concurrently running worker cannot lease them.
const now = new Date(Date.now() + 24 * 60 * 60 * 1_000);
const availableAt = new Date(now.getTime() - 60_000);
const workerId = `ifc-worker-${randomUUID()}`;

async function createQueuedIfcJob(maxAttempts = 3) {
  const assetId = randomUUID();
  await database.db.assets.create({
    data: {
      id: assetId,
      project_id: projectId,
      kind: "ifc",
      original_file_name: "model.ifc",
      media_type: "application/x-step",
      size_bytes: 42n,
      original_object_key: `projects/${projectId}/assets/${assetId}/original.ifc`,
      status: "ready",
      created_by: actorId,
      upload_expires_at: new Date("2030-01-01T00:00:00.000Z"),
      uploaded_at: now,
      processing_jobs: {
        create: {
          type: "process_ifc",
          max_attempts: maxAttempts,
          available_at: availableAt,
          created_at: availableAt,
          updated_at: availableAt,
        },
      },
    },
  });
  return assetId;
}

function claim(queue: PrismaProcessingJobQueue) {
  return queue.claim({
    workerId,
    supportedTypes: ["process_ifc"],
    claimedAt: now,
    staleBefore: new Date(now.getTime() - 60_000),
  });
}

const assetStatus = async (assetId: string) =>
  (await database.db.assets.findUniqueOrThrow({ where: { id: assetId } }))
    .status;

function resultAt(objectKey: string): IfcProcessingResult {
  return {
    format: "ifc-stream-v2",
    processor: "ifc-lite-server",
    processorVersion: "20.4.0",
    objectKey,
    sizeBytes: 2_048,
    batchCount: 4,
    meshCount: 12,
  };
}

describe("IFC processing jobs", () => {
  beforeAll(async () => {
    await database.db.users.create({
      data: {
        id: actorId,
        email: `${actorId}@test.mnemo.local`,
        display_name: "IFC worker actor",
      },
    });
    await database.db.projects.create({
      data: {
        id: projectId,
        title: "IFC worker project",
        created_by: actorId,
        project_members: { create: { user_id: actorId, role: "owner" } },
      },
    });
  });

  afterAll(async () => {
    await database.db.projects.deleteMany({ where: { id: projectId } });
    await database.db.users.deleteMany({ where: { id: actorId } });
    await database.close();
  });

  it("leaves the IFC ready while its job runs, and after it fails for good", async () => {
    const assetId = await createQueuedIfcJob(1);
    const queue = new PrismaProcessingJobQueue(database.db);

    const lease = await claim(queue);
    expect(lease?.assetId).toBe(assetId);
    expect(await assetStatus(assetId)).toBe("ready");

    await queue.fail({
      job: lease!,
      workerId,
      error: "one-off failed",
      failedAt: now,
      retryAt: new Date(now.getTime() + 5_000),
    });
    await expect(
      database.db.processing_jobs.findUniqueOrThrow({
        where: { id: lease!.id },
        select: { status: true, last_error: true },
      }),
    ).resolves.toEqual({ status: "failed", last_error: "one-off failed" });
    expect(await assetStatus(assetId)).toBe("ready");
  });

  it("records the artifact of the running lease and reports the one it replaces", async () => {
    const assetId = await createQueuedIfcJob();
    const queue = new PrismaProcessingJobQueue(database.db);
    const repository = new PrismaIfcProcessingRepository(database.db);
    const lease = await claim(queue);
    const owner = { jobId: lease!.id, attempt: lease!.attempt, workerId };

    await expect(repository.findIfcAsset(assetId)).resolves.toEqual({
      id: assetId,
      projectId,
      originalObjectKey: `projects/${projectId}/assets/${assetId}/original.ifc`,
      sizeBytes: 42,
    });
    await expect(
      repository.saveResult(assetId, resultAt("first"), now, {
        ...owner,
        workerId: "another-worker",
      }),
    ).resolves.toBeNull();
    await expect(
      repository.saveResult(assetId, resultAt("first"), now, owner),
    ).resolves.toEqual({ replacedObjectKey: null });
    await expect(
      repository.saveResult(assetId, resultAt("second"), now, owner),
    ).resolves.toEqual({ replacedObjectKey: "first" });
    await expect(
      database.db.ifc_processing_results.findUniqueOrThrow({
        where: { asset_id: assetId },
        select: { object_key: true, size_bytes: true, batch_count: true },
      }),
    ).resolves.toEqual({
      object_key: "second",
      size_bytes: 2_048n,
      batch_count: 4,
    });

    await queue.complete({ job: lease!, workerId, completedAt: now });
    expect(await assetStatus(assetId)).toBe("ready");
  });

  it("records the progress of the running lease only, and clears it when the job ends", async () => {
    const assetId = await createQueuedIfcJob();
    const queue = new PrismaProcessingJobQueue(database.db);
    const repository = new PrismaIfcProcessingRepository(database.db);
    const lease = await claim(queue);
    const owner = { jobId: lease!.id, attempt: lease!.attempt, workerId };
    const progress = {
      phase: "converting" as const,
      percent: 40,
      updatedAt: now.toISOString(),
    };
    const storedProgress = async () =>
      (
        await database.db.processing_jobs.findUniqueOrThrow({
          where: { id: lease!.id },
          select: { progress: true },
        })
      ).progress;

    await expect(
      repository.saveProgress(progress, {
        ...owner,
        attempt: owner.attempt + 1,
      }),
    ).resolves.toBe(false);
    expect(await storedProgress()).toBeNull();
    await expect(repository.saveProgress(progress, owner)).resolves.toBe(true);
    expect(await storedProgress()).toEqual(progress);

    await queue.complete({ job: lease!, workerId, completedAt: now });
    expect(await storedProgress()).toBeNull();
    expect(await assetStatus(assetId)).toBe("ready");
  });

  it("records nothing for an asset being deleted", async () => {
    const assetId = await createQueuedIfcJob();
    const queue = new PrismaProcessingJobQueue(database.db);
    const repository = new PrismaIfcProcessingRepository(database.db);
    const lease = await claim(queue);
    await database.db.assets.update({
      where: { id: assetId },
      data: { status: "deleting" },
    });

    await expect(repository.findIfcAsset(assetId)).resolves.toBeNull();
    await expect(
      repository.saveResult(assetId, resultAt("late"), now, {
        jobId: lease!.id,
        attempt: lease!.attempt,
        workerId,
      }),
    ).resolves.toBeNull();
    await expect(
      database.db.ifc_processing_results.count({
        where: { asset_id: assetId },
      }),
    ).resolves.toBe(0);
  });
});
