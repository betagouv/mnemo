import { describe, expect, it } from "vitest";
import { historyCommand } from "./use-viewer-history";

const keys = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

describe("viewer history shortcuts", () => {
  it("undoes with Ctrl+Z and Cmd+Z", () => {
    expect(historyCommand({ ...keys, key: "z", ctrlKey: true })).toBe("undo");
    expect(historyCommand({ ...keys, key: "z", metaKey: true })).toBe("undo");
  });

  it("redoes with Ctrl+Y and Ctrl+Shift+Z", () => {
    expect(historyCommand({ ...keys, key: "y", ctrlKey: true })).toBe("redo");
    expect(
      historyCommand({ ...keys, key: "Z", ctrlKey: true, shiftKey: true }),
    ).toBe("redo");
  });

  it("ignores the letters alone and with Alt", () => {
    expect(historyCommand({ ...keys, key: "z" })).toBeNull();
    expect(
      historyCommand({ ...keys, key: "z", ctrlKey: true, altKey: true }),
    ).toBeNull();
  });
});
