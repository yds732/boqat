import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WorkspaceState } from "@idea-collider/shared/workspace";
import type { Placer, PlaceRequest } from "./placer";
import { Workspace } from "./workspace";

/** A fake AI: scores come from a table keyed by idea title. */
function fakePlacer(table: Record<string, number[]>) {
  const calls: PlaceRequest[] = [];
  const placer: Placer = async (req) => {
    calls.push(req);
    const out: Record<string, number[]> = {};
    for (const idea of req.ideas) {
      const score = table[idea.title];
      if (score) out[idea.id] = score;
    }
    return out;
  };
  return { placer, calls };
}

function setup(placer: Placer | null) {
  const states: WorkspaceState[] = [];
  const ws = new Workspace({ placer, isProfane: (t) => t.includes("rude"), onChange: (s) => states.push(s) });
  const ann = ws.join("Ann").userId;
  const bo = ws.join("Bo").userId;
  return { ws, ann, bo, states };
}

const byTitle = (ws: Workspace, title: string) => ws.state().ideas.find((i) => i.title === title)!;

describe("Workspace", () => {
  it("takes a prompt and at most three priorities", () => {
    const { ws } = setup(null);
    expect(ws.setup("Make Week 5 less miserable", ["Cost", "Fun", "Effort", "Extra"]).ok).toBe(false);
    expect(ws.setup("Make Week 5 less miserable", []).ok).toBe(false);
    expect(ws.setup("Make Week 5 less miserable", [" Cost ", "Fun"]).ok).toBe(true);
    expect(ws.state().axes).toEqual(["Cost", "Fun"]);
  });

  it("waits for three ideas before plotting anything", async () => {
    const { placer, calls } = fakePlacer({ A: [1, 1, 1], B: [2, 2, 2] });
    const { ws, ann, bo } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    ws.add(ann, "A", "");
    ws.add(bo, "B", "");
    await ws.settled();
    expect(calls).toHaveLength(0);
    expect(ws.state().ideas.every((i) => i.position === null && i.placement === "waiting")).toBe(true);
  });

  it("spreads a widely scored first round over -6 to 6, leaving room up to 10", async () => {
    const { placer } = fakePlacer({ A: [-8, -9, -7], B: [8, 9, -7], C: [0, 0, 9] });
    const { ws, ann, bo } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    ws.add(ann, "A", "");
    ws.add(bo, "B", "");
    ws.add(ann, "C", "");
    await ws.settled();
    expect(ws.state().calibrated).toBe(true);
    expect(byTitle(ws, "A").position).toEqual([-6, -6, -6]);
    expect(byTitle(ws, "B").position).toEqual([6, 6, -6]);
    expect(byTitle(ws, "C").position).toEqual([0, 0, 6]);
    expect(byTitle(ws, "A").placement).toBe("ai");
  });

  it("never stretches a first round that scored close together", async () => {
    const { placer } = fakePlacer({ A: [0, 4, 5], B: [2, 6, 5], C: [1, 5, 9], D: [-6, 5, 5] });
    const { ws, ann } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    // The AI's own numbers: 0..2 stays 0..2, not stretched to -6..6.
    expect(byTitle(ws, "A").position).toEqual([0, 4, 5]);
    expect(byTitle(ws, "B").position).toEqual([2, 6, 5]);
    // So a later idea that scores well outside the first round isn't pushed to the edge.
    ws.add(ann, "D", "");
    await ws.settled();
    expect(byTitle(ws, "D").position).toEqual([-6, 5, 5]);
  });

  it("keeps an iteration that scores past the first round's scale on the edge of the cube", async () => {
    const { placer, calls } = fakePlacer({ A: [0, 0, 0], B: [10, 10, 10], C: [5, 5, 5], "A plus": [15, 0, 5] });
    const { ws, ann, bo } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const parent = byTitle(ws, "A");
    expect(ws.iterate(bo, [parent.id], "A plus", "adds a free bus").ok).toBe(true);
    await ws.settled();
    const child = byTitle(ws, "A plus");
    expect(child.parentIds).toEqual([parent.id]);
    expect(child.position).toEqual([10, 0, 5]); // scored 15: held at 10
    // The AI is told what the new idea builds on, and where that idea sits.
    const last = calls.at(-1)!;
    expect(last.ideas[0].parents).toEqual([{ title: "A", details: "", score: [0, 0, 0] }]);
  });

  it("lets anyone edit an idea, and re-plots it after the edit", async () => {
    const { placer } = fakePlacer({ A: [0, 0, 0], B: [10, 10, 10], C: [5, 5, 5], "C v2": [10, 0, 0] });
    const { ws, ann, bo } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const c = byTitle(ws, "C");
    expect(ws.edit(bo, c.id, "C v2", "now cheaper").ok).toBe(true);
    await ws.settled();
    expect(byTitle(ws, "C v2").position).toEqual([10, 0, 0]);
  });

  it("lets anyone move an idea by hand, clamped to -10..10", async () => {
    const { placer } = fakePlacer({ A: [0, 0, 0], B: [10, 10, 10], C: [5, 5, 5] });
    const { ws, ann, bo } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const c = byTitle(ws, "C");
    expect(c.position).toEqual([5, 5, 5]);

    expect(ws.move(ann, c.id, [1, 2]).ok).toBe(false); // one value per priority
    expect(ws.move(ann, c.id, [1, Number.NaN, 3]).ok).toBe(false);
    expect(ws.move(ann, "missing", [1, 2, 3]).ok).toBe(false);
    expect(ws.move(bo, c.id, [4.5, -25, 12]).ok).toBe(true); // Bo didn't write C
    expect(byTitle(ws, "C")).toMatchObject({ position: [4.5, -10, 10], placement: "manual" });

    // A text edit re-scores the idea but keeps the hand-set spot.
    ws.edit(ann, c.id, "C v2", "");
    await ws.settled();
    expect(byTitle(ws, "C v2")).toMatchObject({ position: [4.5, -10, 10], placement: "manual" });

    // Null hands it back to the AI.
    expect(ws.move(ann, c.id, null).ok).toBe(true);
    expect(byTitle(ws, "C v2").placement).toBe("estimate"); // the fake AI has no score for "C v2"
  });

  it("builds one idea on several, placed near the middle of them without the AI", async () => {
    const { ws, ann, bo } = setup(null);
    ws.setup("p", ["Cost", "Fun"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const [a, b] = [byTitle(ws, "A"), byTitle(ws, "B")];
    expect(ws.iterate(bo, [a.id, b.id, a.id], "A and B", "").ok).toBe(true);
    await ws.settled();
    const ab = byTitle(ws, "A and B");
    expect(ab.parentIds).toEqual([a.id, b.id]); // duplicates dropped
    expect(ab.position).not.toBeNull();
    expect(ws.iterate(bo, [], "nothing", "").ok).toBe(false);
    expect(ws.iterate(bo, [a.id, "missing"], "half", "").ok).toBe(false);
  });

  it("tells the AI about every idea an iteration builds on", async () => {
    const { placer, calls } = fakePlacer({ A: [0, 0], B: [10, 10], C: [5, 5], AB: [5, 0] });
    const { ws, ann } = setup(placer);
    ws.setup("p", ["Cost", "Fun"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    ws.iterate(ann, [byTitle(ws, "A").id, byTitle(ws, "B").id], "AB", "");
    await ws.settled();
    expect(calls.at(-1)!.ideas[0].parents?.map((p) => p.title)).toEqual(["A", "B"]);
  });

  it("replaces an idea's links in both directions, without moving anything", async () => {
    const { ws, ann } = setup(null);
    ws.setup("p", ["Cost"]);
    for (const t of ["A", "B", "C", "D"]) ws.add(ann, t, "");
    await ws.settled();
    const id = (t: string) => byTitle(ws, t).id;
    ws.iterate(ann, [id("A")], "E", "");
    await ws.settled();
    const before = ws.state().ideas.map((i) => i.position);

    // C: inspired by A and B, and inspires D and E.
    expect(ws.connect(id("C"), [id("A"), id("B")], [id("D"), id("E")]).ok).toBe(true);
    expect(byTitle(ws, "C").parentIds).toEqual([id("A"), id("B")]);
    expect(byTitle(ws, "D").parentIds).toEqual([id("C")]);
    expect(byTitle(ws, "E").parentIds).toEqual([id("A"), id("C")]);

    // Turn C -> E round and drop D: C is now inspired by E, and inspires nothing.
    expect(ws.connect(id("C"), [id("E")], []).ok).toBe(true);
    expect(byTitle(ws, "C").parentIds).toEqual([id("E")]);
    expect(byTitle(ws, "D").parentIds).toEqual([]);
    expect(byTitle(ws, "E").parentIds).toEqual([id("A")]);
    expect(ws.state().ideas.map((i) => i.position)).toEqual(before);

    expect(ws.connect(id("C"), [id("C")], []).ok).toBe(false); // itself
    expect(ws.connect(id("C"), [id("A")], [id("A")]).ok).toBe(false); // both ways
    expect(ws.connect(id("C"), ["missing"], []).ok).toBe(false);
    expect(ws.connect("missing", [], []).ok).toBe(false);
  });

  it("reads older saves, where an idea had a single parentId", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ws-save-"));
    const file = path.join(dir, "workspace.json");
    const idea = (id: string, parentId: string | null) => ({
      id, title: id, details: "", authorId: "u", authorName: "Ann", parentId, position: [0, 0, 30], placement: "ai", createdAt: 1,
    });
    writeFileSync(file, JSON.stringify({ prompt: "p", axes: ["Cost"], ideas: [idea("a", null), idea("b", "a")], users: [["u", "Ann"]], raw: [], rawBy: [], scales: null }));
    const ws = new Workspace({ placer: null, isProfane: () => false, onChange: () => {}, file });
    expect(ws.state().ideas.map((i) => i.parentIds)).toEqual([[], ["a"]]);
    expect(ws.state().ideas.every((i) => !("parentId" in i))).toBe(true);
    expect(ws.state().ideas[0].position).toEqual([0, 0, 10]); // clamped
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps line breaks in details and notes, for Markdown", async () => {
    const { ws, ann } = setup(null);
    ws.setup("p", ["Cost"]);
    expect(ws.add(ann, "A", "First line  \r\n- point one\n- point two\n\n\n\nLast").ok).toBe(true);
    expect(byTitle(ws, "A").details).toBe("First line\n- point one\n- point two\n\nLast");
  });

  it("lets anyone set pros and cons, without moving the idea", async () => {
    const { ws, ann, bo } = setup(null);
    ws.setup("p", ["Cost"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const a = byTitle(ws, "A");
    const before = a.position;
    expect(ws.notes(a.id, "- **Cheap**\n- Quick", "- Loud").ok).toBe(true);
    await ws.settled();
    expect(byTitle(ws, "A")).toMatchObject({ pros: "- **Cheap**\n- Quick", cons: "- Loud", position: before });
    expect(ws.notes(a.id, "x".repeat(6001), "").ok).toBe(false);
    expect(ws.notes(a.id, "a rude point", "").ok).toBe(false);
    expect(ws.notes("missing", "", "").ok).toBe(false);
    void bo;
  });

  it("doesn't place an idea again when its title and details are saved unchanged", async () => {
    const { placer, calls } = fakePlacer({ A: [0, 0, 0], B: [10, 10, 10], C: [5, 5, 5] });
    const { ws, ann } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const before = calls.length;
    expect(ws.edit(ann, byTitle(ws, "A").id, "A", "").ok).toBe(true);
    await ws.settled();
    expect(calls.length).toBe(before);
  });

  it("can't move an idea before it has been placed", () => {
    const { ws, ann } = setup(null);
    ws.setup("p", ["Cost"]);
    ws.add(ann, "A", "");
    expect(ws.move(ann, byTitle(ws, "A").id, [3]).ok).toBe(false);
  });

  it("drops hand-set spots when the priorities change", async () => {
    const { placer } = fakePlacer({ A: [0, 0], B: [10, 10], C: [5, 5] });
    const { ws, ann } = setup(placer);
    ws.setup("p", ["Cost", "Fun"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    ws.move(ann, byTitle(ws, "C").id, [9, 9]);
    ws.setup("p", ["Speed", "Fun"]);
    await ws.settled();
    expect(byTitle(ws, "C")).toMatchObject({ position: [5, 5, 0], placement: "ai" });
  });

  it("re-plots every idea when the priorities change", async () => {
    const { placer, calls } = fakePlacer({ A: [0, 0, 0], B: [10, 10, 10], C: [5, 5, 5] });
    const { ws, ann } = setup(placer);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    const before = calls.length;
    ws.setup("p", ["Speed", "Fun"]);
    await ws.settled();
    expect(calls.length).toBe(before + 1);
    expect(calls.at(-1)!.axes).toEqual(["Speed", "Fun"]);
    expect(calls.at(-1)!.ideas).toHaveLength(3);
    // A third coordinate is unused with two priorities.
    expect(byTitle(ws, "B").position).toEqual([10, 10, 0]);
  });

  it("gives a rough spot, marked as an estimate, when the AI is unavailable", async () => {
    const { ws, ann } = setup(null);
    ws.setup("p", ["Cost", "Fun", "Effort"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    for (const idea of ws.state().ideas) {
      expect(idea.placement).toBe("estimate");
      expect(idea.position).not.toBeNull();
      for (const v of idea.position!) expect(Math.abs(v)).toBeLessThanOrEqual(10);
    }
  });

  it("falls back to an estimate when the AI call fails", async () => {
    const failing: Placer = async () => null;
    const { ws, ann } = setup(failing);
    ws.setup("p", ["Cost"]);
    for (const t of ["A", "B", "C"]) ws.add(ann, t, "");
    await ws.settled();
    expect(ws.state().ideas.every((i) => i.placement === "estimate")).toBe(true);
  });

  it("rejects empty, too long and rude ideas, and ideas before a prompt is set", () => {
    const { ws, ann } = setup(null);
    expect(ws.add(ann, "A", "").ok).toBe(false);
    ws.setup("p", ["Cost"]);
    expect(ws.add(ann, "  ", "").ok).toBe(false);
    expect(ws.add(ann, "x".repeat(61), "").ok).toBe(false);
    expect(ws.add(ann, "a rude idea", "").ok).toBe(false);
    expect(ws.add("nobody", "A", "").ok).toBe(false);
    expect(ws.add(ann, "A", "details").ok).toBe(true);
  });

  it("gives a returning user the same id", () => {
    const { ws, ann } = setup(null);
    expect(ws.join("Ann again", ann).userId).toBe(ann);
  });

  it("starts a new project on reset", async () => {
    const { ws, ann } = setup(null);
    ws.setup("p", ["Cost"]);
    ws.add(ann, "A", "");
    ws.reset();
    expect(ws.state()).toMatchObject({ prompt: "", axes: [], ideas: [], calibrated: false });
  });
});
