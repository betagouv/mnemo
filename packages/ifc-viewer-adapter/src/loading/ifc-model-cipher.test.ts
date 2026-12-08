import { describe, expect, it } from "vitest";

import { createCopyCipher } from "./ifc-model-cipher";

const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const plain = new Uint8Array([4, 5, 6]);
const bytes = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)];

describe("IFC model cipher", () => {
  it("opens what it sealed, with the salt of the copy", async () => {
    const writing = await createCopyCipher(secret, "asset-1");
    const sealed = await writing.seal(2, plain);

    const reading = await createCopyCipher(secret, "asset-1", writing.salt);

    expect(bytes(await reading.open(2, sealed))).toEqual([4, 5, 6]);
  });

  it("derives a new key for every copy", async () => {
    const first = await createCopyCipher(secret, "asset-1");
    const second = await createCopyCipher(secret, "asset-1");

    expect(bytes(first.salt)).not.toEqual(bytes(second.salt));
    expect(bytes(await first.seal(1, plain))).not.toEqual(
      bytes(await second.seal(1, plain)),
    );
  });

  it("refuses a copy of another asset", async () => {
    const writing = await createCopyCipher(secret, "asset-1");
    const sealed = await writing.seal(1, plain);

    const other = await createCopyCipher(secret, "asset-2", writing.salt);

    await expect(other.open(1, sealed)).rejects.toThrow();
  });

  it("refuses a part moved to another place in the copy", async () => {
    const cipher = await createCopyCipher(secret, "asset-1");

    await expect(cipher.open(3, await cipher.seal(2, plain))).rejects.toThrow();
  });

  it("refuses an altered part", async () => {
    const cipher = await createCopyCipher(secret, "asset-1");
    const altered = new Uint8Array(await cipher.seal(1, plain));
    altered[0]! ^= 1;

    await expect(cipher.open(1, altered.buffer)).rejects.toThrow();
  });
});
