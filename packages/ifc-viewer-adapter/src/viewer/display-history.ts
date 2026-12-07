/** A display change that can be reverted and applied again. */
export type DisplayChange = {
  /** What the change did, for the undo and redo buttons: "Maquette masquée". */
  label: string;
  undo(): void;
  redo(): void;
};

export type DisplayHistorySnapshot = {
  undoLabel: string | null;
  redoLabel: string | null;
};

export const emptyDisplayHistory: DisplayHistorySnapshot = {
  undoLabel: null,
  redoLabel: null,
};

/** Long sessions keep their recent changes without growing without bound. */
const maxChanges = 100;

/**
 * Undo and redo stacks of display changes. A change made while another is
 * being undone or redone is part of that step and is not recorded.
 */
export class DisplayHistory {
  private readonly done: DisplayChange[] = [];
  private undone: DisplayChange[] = [];
  private replaying = false;
  private grouped: DisplayChange[] | null = null;

  constructor(
    private readonly onChange: (history: DisplayHistorySnapshot) => void,
  ) {}

  get replayingChange() {
    return this.replaying;
  }

  record(change: DisplayChange) {
    if (this.replaying) return;
    if (this.grouped) {
      this.grouped.push(change);
      return;
    }
    this.done.push(change);
    if (this.done.length > maxChanges) this.done.shift();
    this.undone = [];
    this.publish();
  }

  /** Record the changes made by `run` as a single step. */
  group(label: string, run: () => void) {
    if (this.replaying || this.grouped) {
      run();
      return;
    }
    const changes: DisplayChange[] = [];
    this.grouped = changes;
    try {
      run();
    } finally {
      this.grouped = null;
    }
    if (!changes.length) return;
    this.record({
      label,
      undo: () => changes.toReversed().forEach((change) => change.undo()),
      redo: () => changes.forEach((change) => change.redo()),
    });
  }

  undo() {
    const change = this.done.pop();
    if (!change) return;
    this.replay(() => change.undo());
    this.undone.push(change);
    this.publish();
  }

  redo() {
    const change = this.undone.pop();
    if (!change) return;
    this.replay(() => change.redo());
    this.done.push(change);
    this.publish();
  }

  clear() {
    if (!this.done.length && !this.undone.length) return;
    this.done.length = 0;
    this.undone = [];
    this.publish();
  }

  private replay(step: () => void) {
    this.replaying = true;
    try {
      step();
    } finally {
      this.replaying = false;
    }
  }

  private publish() {
    this.onChange({
      undoLabel: this.done.at(-1)?.label ?? null,
      redoLabel: this.undone.at(-1)?.label ?? null,
    });
  }
}
