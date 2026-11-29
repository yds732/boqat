import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WorkspaceState, WsIdea } from "@idea-collider/shared/workspace";
import type { MindMapState, MmAck } from "@idea-collider/shared/mindmap";
import { MindMap } from "./mindmap";
import type { StarterWriter } from "./starter";

const idea = (id: string, parentIds: string[] = []): WsIdea => ({
  id,
  title: `Idea ${id}`,
  details: `Details ${id}`,
  authorId: "u",
  authorName: "Sam",
  parentIds,
  position: null,
  placement: "waiting",
  createdAt: 0,
});

function setup(opts: { ideas?: WsIdea[]; writer?: StarterWriter | null; file?: string } = {}) {
  const ws: WorkspaceState = {
    prompt: "Week 5",
    axes: ["Fun"],
    ideas: opts.ideas ?? [idea("a"), idea("b"), idea("c", ["b"]), idea("d")],
    userCount: 1,
    calibrated: false,
    aiAvailable: false,
  };
  let last: MindMapState | null = null;
  const map = new MindMap({ workspace: () => ws, writer: opts.writer ?? null, onChange: (s) => (last = s), file: opts.file });
  return { ws, map, last: () => last };
}

const id = (ack: MmAck) => {
  if (!ack.ok || !ack.id) throw new Error(`expected an id, got ${JSON.stringify(ack)}`);
  return ack.id;
};

/** Builds a map with a, b, c, d kept: a in the centre (2 votes), b → c, d. */
async function built() {
  const s = setup();
  s.map.vote("a", "v1", 1);
  s.map.vote("a", "v2", 1);
  for (const i of ["b", "c", "d"]) s.map.mark(i, "keep");
  expect(s.map.build()).toEqual({ ok: true });
  await s.map.settled();
  const st = s.map.state();
  const card = (ideaId: string) => st.cards.find((c) => c.sourceIds.includes(ideaId))!.id;
  return { ...s, A: card("a"), B: card("b"), C: card("c"), D: card("d") };
}

const parentOf = (map: MindMap, cardId: string) => map.state().cards.find((c) => c.id === cardId)?.parentId;

describe("votes and marks", () => {
  it("suggests a mark from votes and lets anyone override it", () => {
    const { map } = setup();
    map.vote("a", "v1", 1);
    map.vote("b", "v1", -1);
    expect(map.state().marks.a).toEqual({ suggested: "keep", override: null });
    expect(map.state().marks.b).toEqual({ suggested: "dim", override: null });
    expect(map.state().marks.c).toEqual({ suggested: "maybe", override: null });
    map.mark("b", "keep");
    expect(map.state().marks.b).toEqual({ suggested: "dim", override: "keep" });
    map.mark("b", null);
    expect(map.state().marks.b.override).toBeNull();
  });

  it("takes a vote back with 0 and refuses unknown ideas", () => {
    const { map } = setup();
    map.vote("a", "v1", 1);
    map.vote("a", "v1", 0);
    expect(map.state().votes).toEqual({});
    expect(map.vote("zzz", "v1", 1).ok).toBe(false);
    expect(map.mark("a", "great" as never).ok).toBe(false);
  });
});

describe("building", () => {
  it("refuses with nothing picked or kept", () => {
    const { map } = setup();
    expect(map.build()).toEqual({ ok: false, error: "Pick at least one idea first." });
  });

  it("builds the template map from Keeps only, unless Maybe is included", async () => {
    const { map } = setup();
    map.mark("a", "keep");
    map.build();
    await map.settled();
    expect(map.state().cards.map((c) => c.sourceIds[0])).toEqual(["a"]);
    expect(map.state().starterBy).toBe("template");
    map.clear();
    map.setIncludeMaybe(true);
    map.build();
    await map.settled();
    expect(map.state().cards).toHaveLength(4);
  });

  it("nests arrow links and sets the centre", async () => {
    const { map, A, B, C } = await built();
    expect(map.state().centreId).toBe(A);
    expect(parentOf(map, B)).toBe(A);
    expect(parentOf(map, C)).toBe(B);
  });

  it("uses the AI plan when there is one", async () => {
    const writer: StarterWriter = async () => ({
      centre: { title: "Main", description: "", kind: "idea", sourceIds: ["a"], children: [] },
      branches: [{ title: "Who?", description: "", kind: "question", sourceIds: [], children: [] }],
    });
    const { map } = setup({ writer });
    map.mark("a", "keep");
    map.build();
    expect(map.state().building).toBe(true);
    await map.settled();
    const st = map.state();
    expect(st.starterBy).toBe("ai");
    expect(st.cards.map((c) => c.title)).toEqual(["Main", "Who?"]);
    expect(st.building).toBe(false);
  });

  it("refuses to build twice", async () => {
    const { map } = await built();
    expect(map.build().ok).toBe(false);
  });
});

describe("editing the tree", () => {
  it("adds a child and refuses an unknown parent or an idea already on the map", async () => {
    const { map, A } = await built();
    const n = id(map.add({ parentId: A, title: "  New  ", kind: "question" }, "u1"));
    expect(map.state().cards.find((c) => c.id === n)).toMatchObject({ title: "New", kind: "question", parentId: A, createdBy: "u1" });
    expect(map.add({ parentId: "zzz", title: "x" }, "u1").ok).toBe(false);
    expect(map.add({ parentId: A, title: "x", sourceIds: ["b"] }, "u1").ok).toBe(false);
    expect(map.add({ parentId: A, title: "" }, "u1").ok).toBe(false);
  });

  it("edits only the fields given and enforces limits", async () => {
    const { map, B } = await built();
    map.edit({ cardId: B, notes: "note" });
    expect(map.state().cards.find((c) => c.id === B)).toMatchObject({ title: "Idea b", notes: "note" });
    expect(map.edit({ cardId: B, title: "x".repeat(61) }).ok).toBe(false);
    expect(map.edit({ cardId: B, kind: "banana" as never }).ok).toBe(false);
  });

  it("moves a sub-branch but never under itself", async () => {
    const { map, A, B, C, D } = await built();
    expect(map.move({ cardId: B, parentId: C, order: 0 })).toEqual({ ok: false, error: "A card can't move inside its own branch." });
    expect(map.move({ cardId: A, parentId: D, order: 0 }).ok).toBe(false);
    expect(map.move({ cardId: B, parentId: D, order: 0 })).toEqual({ ok: true });
    expect(parentOf(map, B)).toBe(D);
    expect(parentOf(map, C)).toBe(B);
  });

  it("orders siblings where they are dropped", async () => {
    const { map, A, B, D } = await built();
    map.move({ cardId: D, parentId: A, order: 0 });
    const kids = map.state().cards.filter((c) => c.parentId === A).sort((x, y) => x.order - y.order);
    expect(kids.map((c) => c.id)).toEqual([D, B]);
  });

  it("deletes a card, moving its children up, but never the centre", async () => {
    const { map, A, B, C } = await built();
    expect(map.delete({ cardId: A }).ok).toBe(false);
    map.delete({ cardId: B });
    expect(parentOf(map, C)).toBe(A);
    expect(map.state().cards.some((c) => c.id === B)).toBe(false);
  });

  it("merges cards into the first", async () => {
    const { map, B, C, D } = await built();
    map.add({ parentId: D, title: "kid" }, "u");
    expect(id(map.merge({ cardIds: [B, D] }))).toBe(B);
    const b = map.state().cards.find((c) => c.id === B)!;
    expect(b.title).toBe("Idea b + Idea d");
    expect(b.description).toBe("Details b\n\nDetails d");
    expect(b.sourceIds).toEqual(["b", "d"]);
    expect(map.state().cards.filter((c) => c.parentId === B).map((c) => c.title).sort()).toEqual(["Idea c", "kid"]);
  });

  it("merges a card with its own parent without making a loop", async () => {
    const { map, A, B, C } = await built();
    map.merge({ cardIds: [C, B] });
    expect(parentOf(map, C)).toBe(A);
  });

  it("makes a card the centre", async () => {
    const { map, A, B } = await built();
    map.centre({ cardId: B });
    expect(map.state().centreId).toBe(B);
    expect(parentOf(map, B)).toBeNull();
    expect(parentOf(map, A)).toBe(B);
  });

  it("restores cards for undo, and refuses a broken tree", async () => {
    const { map, B, C } = await built();
    const before = map.state().cards.filter((c) => c.id === B || c.parentId === B);
    map.delete({ cardId: B });
    expect(map.restore({ cards: before, removeIds: [] })).toEqual({ ok: true });
    expect(parentOf(map, C)).toBe(B);
    const loop = map.state().cards.find((c) => c.id === B)!;
    expect(map.restore({ cards: [{ ...loop, parentId: C }], removeIds: [] }).ok).toBe(false);
  });

  it("pins and toggles ready", async () => {
    const { map, B } = await built();
    map.pin({ cardId: B, pinned: [10, 20] });
    expect(map.state().cards.find((c) => c.id === B)!.pinned).toEqual([10, 20]);
    map.ready({ ready: true });
    expect(map.state().ready).toBe(true);
  });
});

describe("following the workspace", () => {
  it("drops a deleted idea from votes, marks and card sources but keeps the card", async () => {
    const { ws, map, B } = await built();
    ws.ideas = ws.ideas.filter((i) => i.id !== "b");
    map.sync();
    const st = map.state();
    expect(st.cards.find((c) => c.id === B)).toMatchObject({ title: "Idea b", sourceIds: [] });
    expect(st.marks.b).toBeUndefined();
  });

  it("starts afresh on a new prompt", async () => {
    const { ws, map } = await built();
    ws.prompt = "Something else";
    map.sync();
    expect(map.state().cards).toEqual([]);
    expect(map.state().votes).toEqual({});
  });

  it("saves and restores", async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "mm-")), "mindmap.json");
    const s = setup({ file });
    s.map.mark("a", "keep");
    s.map.build();
    await s.map.settled();
    s.map.ready({ ready: true });
    const again = new MindMap({ workspace: () => s.ws, writer: null, onChange: () => {}, file });
    expect(again.state().cards).toEqual(s.map.state().cards);
    expect(again.state().ready).toBe(true);
    expect(again.state().marks.a.override).toBe("keep");
  });
});

describe("picks", () => {
  it("builds the map by itself once everyone connected has picked, from the picked ideas only", async () => {
    const { map } = setup();
    map.setPeople([
      { userId: "u1", name: "Sam" },
      { userId: "u2", name: "Ali" },
    ]);
    expect(map.pick("u1", "a")).toEqual({ ok: true });
    expect(map.state().building).toBe(false);
    map.pick("u2", "d");
    expect(map.state().building).toBe(true);
    await map.settled();
    const sources = map.state().cards.flatMap((c) => c.sourceIds);
    expect(sources.sort()).toEqual(["a", "d"]);
  });

  it("lets a person change or take back a pick, and someone leaving can complete the picks", async () => {
    const { map } = setup();
    map.setPeople([
      { userId: "u1", name: "Sam" },
      { userId: "u2", name: "Ali" },
    ]);
    map.pick("u1", "a");
    map.pick("u1", "b");
    expect(map.state().picks).toEqual({ u1: "b" });
    map.pick("u1", null);
    expect(map.state().picks).toEqual({});
    map.pick("u1", "c");
    map.setPeople([{ userId: "u1", name: "Sam" }]);
    await map.settled();
    expect(map.state().cards.length).toBeGreaterThan(0);
  });

  it("puts the most picked idea in the centre", async () => {
    const { map } = setup();
    map.setPeople(["u1", "u2", "u3"].map((userId) => ({ userId, name: userId })));
    map.pick("u1", "a");
    map.pick("u2", "d");
    map.pick("u3", "d");
    await map.settled();
    const st = map.state();
    expect(st.cards.find((c) => c.id === st.centreId)?.sourceIds).toEqual(["d"]);
  });

  it("forgets picks when the map is thrown away, so people pick again", async () => {
    const { map } = setup();
    map.setPeople([{ userId: "u1", name: "Sam" }]);
    map.pick("u1", "a");
    await map.settled();
    map.clear();
    expect(map.state().picks).toEqual({});
    expect(map.state().cards).toEqual([]);
  });

  it("refuses a pick for an idea that doesn't exist", () => {
    const { map } = setup();
    expect(map.pick("u1", "nope").ok).toBe(false);
  });
});
