import { describe, expect, it } from "vitest";

import { GpuFrameBacklog } from "./gpu-frame-backlog";

function createDevice() {
  const frames: Array<{ finish: () => void; fail: () => void }> = [];
  const device = {
    queue: {
      onSubmittedWorkDone: () =>
        new Promise<undefined>((resolve, reject) => {
          frames.push({
            finish: () => resolve(undefined),
            fail: () => reject(new Error("device lost")),
          });
        }),
    },
  };
  return { device, frames };
}

describe("GpuFrameBacklog", () => {
  it("is full once the GPU holds two frames, until one is drawn", async () => {
    const { device, frames } = createDevice();
    const backlog = new GpuFrameBacklog();

    backlog.frameSubmitted(device);
    expect(backlog.isFull).toBe(false);
    backlog.frameSubmitted(device);
    expect(backlog.isFull).toBe(true);

    frames[0]?.finish();
    await Promise.resolve();
    expect(backlog.isFull).toBe(false);
  });

  it("counts a frame of a lost device as drawn", async () => {
    const { device, frames } = createDevice();
    const backlog = new GpuFrameBacklog();
    backlog.frameSubmitted(device);
    backlog.frameSubmitted(device);

    frames[1]?.fail();
    await Promise.resolve();
    await Promise.resolve();

    expect(backlog.isFull).toBe(false);
  });
});
