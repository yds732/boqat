// Per-person undo and redo: each action records what reverses it.

export interface HistoryEntry<T> {
  undo: T;
  redo: T;
}

export class History<T> {
  private done: HistoryEntry<T>[] = [];
  private undone: HistoryEntry<T>[] = [];

  constructor(private readonly limit = 50) {}

  record(entry: HistoryEntry<T>): void {
    this.done.push(entry);
    if (this.done.length > this.limit) this.done.shift();
    this.undone = [];
  }

  /** The call that reverses the last action, or null when there is nothing to undo. */
  undo(): T | null {
    const entry = this.done.pop();
    if (!entry) return null;
    this.undone.push(entry);
    return entry.undo;
  }

  redo(): T | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    this.done.push(entry);
    return entry.redo;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }
}
