import { describe, expect, it } from "vitest";
import { History } from "./history";

describe("History", () => {
  it("undoes the last action, then redoes it", () => {
    const h = new History<string>();
    h.record({ undo: "un-a", redo: "a" });
    h.record({ undo: "un-b", redo: "b" });
    expect(h.undo()).toBe("un-b");
    expect(h.redo()).toBe("b");
    expect(h.undo()).toBe("un-b");
    expect(h.undo()).toBe("un-a");
    expect(h.undo()).toBeNull();
  });

  it("forgets the redo trail after a new action", () => {
    const h = new History<string>();
    h.record({ undo: "un-a", redo: "a" });
    h.undo();
    h.record({ undo: "un-c", redo: "c" });
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
  });

  it("keeps the last 50 actions", () => {
    const h = new History<number>();
    for (let n = 0; n < 60; n++) h.record({ undo: n, redo: n });
    let count = 0;
    while (h.undo() !== null) count++;
    expect(count).toBe(50);
  });
});
