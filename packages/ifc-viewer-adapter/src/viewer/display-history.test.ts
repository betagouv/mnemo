import { describe, expect, it } from "vitest";

import { DisplayHistory, type DisplayHistorySnapshot } from "./display-history";

function setup() {
  const published: DisplayHistorySnapshot[] = [];
  const history = new DisplayHistory((snapshot) => published.push(snapshot));
  const log: string[] = [];
  const change = (label: string) => ({
    label,
    undo: () => log.push(`undo ${label}`),
    redo: () => log.push(`redo ${label}`),
  });
  return { history, published, log, change };
}

describe("DisplayHistory", () => {
  it("undoes the latest change first and redoes it back", () => {
    const { history, published, log, change } = setup();
    history.record(change("A"));
    history.record(change("B"));

    history.undo();
    history.undo();
    history.redo();

    expect(log).toEqual(["undo B", "undo A", "redo A"]);
    expect(published.at(-1)).toEqual({ undoLabel: "A", redoLabel: "B" });
  });

  it("forgets the undone changes once a new change is made", () => {
    const { history, published, change } = setup();
    history.record(change("A"));
    history.undo();
    history.record(change("B"));

    expect(published.at(-1)).toEqual({ undoLabel: "B", redoLabel: null });
  });

  it("does not record what an undo changes", () => {
    const { history, published } = setup();
    history.record({
      label: "A",
      undo: () =>
        history.record({ label: "echo", undo: () => {}, redo: () => {} }),
      redo: () => {},
    });

    history.undo();

    expect(published.at(-1)).toEqual({ undoLabel: null, redoLabel: "A" });
  });

  it("undoes a group in reverse order as one step", () => {
    const { history, log, change } = setup();
    history.group("Tout afficher", () => {
      history.record(change("A"));
      history.record(change("B"));
    });

    history.undo();

    expect(log).toEqual(["undo B", "undo A"]);
  });

  it("keeps the 100 latest changes", () => {
    const { history, log, change } = setup();
    for (let index = 0; index < 101; index += 1)
      history.record(change(String(index)));

    for (let index = 0; index < 101; index += 1) history.undo();

    expect(log).toHaveLength(100);
    expect(log.at(-1)).toBe("undo 1");
  });
});
