import type { AssetSummary } from "@mnemo/contracts/assets";
import { describe, expect, it } from "vitest";

import { awaitsProcessing } from "./awaits-processing";

const asset = (overrides: Partial<AssetSummary>): AssetSummary => ({
  id: "e7371b07-6646-4b62-b559-4ced9e1a56d1",
  projectId: "1a6e6575-6179-4096-a50d-96b0950c7760",
  kind: "ifc",
  originalFileName: "model.ifc",
  mediaType: "application/x-step",
  sizeBytes: 42,
  status: "ready",
  errorMessage: null,
  processingProgress: null,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
  ...overrides,
});
const queued = {
  phase: "queued" as const,
  percent: null,
  updatedAt: "2026-12-10T12:00:00.000Z",
};

describe("awaitsProcessing", () => {
  it("follows a point cloud until its conversion ends", () => {
    const cloud = { kind: "point_cloud" as const };
    expect(awaitsProcessing(asset({ ...cloud, status: "uploaded" }))).toBe(
      true,
    );
    expect(awaitsProcessing(asset({ ...cloud, status: "processing" }))).toBe(
      true,
    );
    expect(awaitsProcessing(asset({ ...cloud, status: "ready" }))).toBe(false);
    expect(awaitsProcessing(asset({ ...cloud, status: "failed" }))).toBe(false);
  });

  it("follows a ready IFC only while its processing is reported", () => {
    expect(awaitsProcessing(asset({ processingProgress: queued }))).toBe(true);
    expect(awaitsProcessing(asset({}))).toBe(false);
  });
});
