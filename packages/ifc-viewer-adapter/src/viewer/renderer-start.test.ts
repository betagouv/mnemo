import { describe, expect, it, vi } from "vitest";

import { startRenderer } from "./renderer-start";

const adapterTimeout = () => new Error("GPU adapter request timed out");

describe("renderer start", () => {
  it("asks again for an adapter the browser was slow to give", async () => {
    const init = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(adapterTimeout())
      .mockRejectedValueOnce(adapterTimeout())
      .mockResolvedValue(undefined);

    await startRenderer({ init }, () => false);

    expect(init).toHaveBeenCalledTimes(3);
  });

  it("gives up after six unanswered requests", async () => {
    const init = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(adapterTimeout());

    await expect(startRenderer({ init }, () => false)).rejects.toThrow(
      "GPU adapter request timed out",
    );
    expect(init).toHaveBeenCalledTimes(6);
  });

  it("reports any other failure at once", async () => {
    const init = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("WebGPU not available"));

    await expect(startRenderer({ init }, () => false)).rejects.toThrow(
      "WebGPU not available",
    );
    expect(init).toHaveBeenCalledOnce();
  });

  it("stops asking once the viewer is disposed", async () => {
    const init = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(adapterTimeout());

    await expect(startRenderer({ init }, () => true)).rejects.toThrow();
    expect(init).toHaveBeenCalledOnce();
  });
});
