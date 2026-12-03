import { describe, expect, it } from "vitest";

import type { IfcServerRecording } from "./ifc-model-cache";
import { openRecording, sealRecording } from "./ifc-model-cipher";

const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

const recording: IfcServerRecording = {
  maxExpressId: 42,
  cacheKey: "server-key",
  stats: { from_cache: true } as IfcServerRecording["stats"],
  metadata: { entity_count: 3 } as IfcServerRecording["metadata"],
  batches: [new Uint8Array([1, 2]).buffer, new Uint8Array([3]).buffer],
  dataModel: new Uint8Array([4, 5, 6]).buffer,
  site: null,
};

const bytes = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)];

describe("IFC model cipher", () => {
  it("opens what it sealed", async () => {
    const opened = await openRecording(
      secret,
      "asset-1",
      await sealRecording(secret, "asset-1", recording),
    );

    expect(opened).toMatchObject({
      maxExpressId: 42,
      cacheKey: "server-key",
      metadata: { entity_count: 3 },
    });
    expect(opened.batches.map(bytes)).toEqual([[1, 2], [3]]);
    expect(bytes(opened.dataModel)).toEqual([4, 5, 6]);
  });

  it("derives a new key for every copy", async () => {
    const first = await sealRecording(secret, "asset-1", recording);
    const second = await sealRecording(secret, "asset-1", recording);

    expect(bytes(first.salt)).not.toEqual(bytes(second.salt));
    expect(bytes(first.dataModel)).not.toEqual(bytes(second.dataModel));
  });

  it("refuses a copy of another asset", async () => {
    const sealed = await sealRecording(secret, "asset-1", recording);

    await expect(openRecording(secret, "asset-2", sealed)).rejects.toThrow();
  });

  it("refuses an altered copy", async () => {
    const sealed = await sealRecording(secret, "asset-1", recording);
    const altered = new Uint8Array(sealed.dataModel.slice(0));
    altered[0]! ^= 1;

    await expect(
      openRecording(secret, "asset-1", {
        ...sealed,
        dataModel: altered.buffer,
      }),
    ).rejects.toThrow();
  });
});
