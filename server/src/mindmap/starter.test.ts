import { describe, expect, it, vi } from "vitest";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { createStarterWriter, parseStarter, templateStarter, type StarterCard, type StarterRequest } from "./starter";

const idea = (id: string, parentIds: string[] = [], createdAt = 0): WsIdea => ({
  id,
  title: `Idea ${id}`,
  details: `Details ${id}`,
  authorId: "u",
  authorName: "Sam",
  parentIds,
  position: null,
  placement: "waiting",
  createdAt,
});

const req = (ideas: WsIdea[], votes: StarterRequest["votes"] = {}, included = ideas.map((i) => i.id)): StarterRequest => ({
  prompt: "Make Week 5 less miserable",
  axes: ["Fun", "Cost"],
  ideas,
  votes,
  included,
});

const ids = (cards: StarterCard[]): unknown[] => cards.map((c) => (c.children.length ? [c.sourceIds[0], ids(c.children)] : c.sourceIds[0]));
const notProfane = () => false;

describe("templateStarter", () => {
  it("puts the most voted idea in the centre", () => {
    const plan = templateStarter(req([idea("a"), idea("b"), idea("c")], { b: { x: 1, y: 1 }, a: { x: 1 } }));
    expect(plan.centre.sourceIds).toEqual(["b"]);
    expect(plan.centre.title).toBe("Idea b");
    expect(plan.centre.description).toBe("Details b");
  });

  it("breaks a vote tie by most links, then oldest", () => {
    expect(templateStarter(req([idea("a", [], 1), idea("b", [], 2), idea("c", ["b"], 3)])).centre.sourceIds).toEqual(["b"]);
    expect(templateStarter(req([idea("a", [], 5), idea("b", [], 2)])).centre.sourceIds).toEqual(["b"]);
  });

  it("nests an idea under the included idea that inspired it", () => {
    const plan = templateStarter(req([idea("a"), idea("b"), idea("c", ["b"])], { a: { x: 1 } }));
    expect(ids(plan.branches)).toEqual([["b", ["c"]]]);
  });

  it("with several parents picks the most voted one", () => {
    const plan = templateStarter(req([idea("a"), idea("b"), idea("c"), idea("d", ["b", "c"])], { a: { x: 1, y: 1 }, c: { x: 1 } }));
    expect(ids(plan.branches)).toEqual(["b", ["c", ["d"]]]);
  });

  it("ignores links to ideas that are not included", () => {
    const plan = templateStarter(req([idea("a"), idea("b"), idea("c", ["b"])], { a: { x: 1 } }, ["a", "c"]));
    expect(ids(plan.branches)).toEqual(["c"]);
  });

  it("survives a loop of links", () => {
    const plan = templateStarter(req([idea("a"), idea("b", ["c"]), idea("c", ["b"])], { a: { x: 1 } }));
    const all = JSON.stringify(plan);
    expect(all).toContain('"b"');
    expect(all).toContain('"c"');
  });
});

describe("parseStarter", () => {
  const r = req([idea("a"), idea("b"), idea("c"), idea("d")]);

  it("rejects a reply that is not JSON", () => {
    expect(parseStarter("Sure! Here is a map.", r, notProfane)).toBeNull();
  });

  it("builds cards from idea ids and new text", () => {
    const text = JSON.stringify({
      centre: { ideaId: "a" },
      branches: [
        { ideaId: "b", children: [{ title: "Badge wall", kind: "feature", sourceIds: ["c"] }] },
        { title: "Who is it for?", kind: "question" },
      ],
    });
    const plan = parseStarter(text, r, notProfane)!;
    expect(plan.centre.sourceIds).toEqual(["a"]);
    expect(plan.branches[0].title).toBe("Idea b");
    expect(plan.branches[0].children[0]).toMatchObject({ title: "Badge wall", kind: "feature", sourceIds: ["c"] });
    expect(plan.branches[1]).toMatchObject({ title: "Who is it for?", kind: "question", sourceIds: [] });
  });

  it("drops unknown ids and adds ideas the AI left out under the centre", () => {
    const text = JSON.stringify({ centre: { ideaId: "a" }, branches: [{ ideaId: "zzz" }, { ideaId: "b" }] });
    const plan = parseStarter(text, r, notProfane)!;
    expect(plan.branches.map((b) => b.sourceIds)).toEqual([["b"], ["c"], ["d"]]);
  });

  it("uses each idea once", () => {
    const text = JSON.stringify({ centre: { ideaId: "a" }, branches: [{ ideaId: "b" }, { ideaId: "b" }, { ideaId: "a" }] });
    const plan = parseStarter(text, r, notProfane)!;
    expect(plan.branches.map((b) => b.sourceIds)).toEqual([["b"], ["c"], ["d"]]);
  });

  it("rejects profanity and overlong titles", () => {
    const long = JSON.stringify({ centre: { title: "x".repeat(61) }, branches: [] });
    expect(parseStarter(long, r, notProfane)).toBeNull();
    const rude = JSON.stringify({ centre: { ideaId: "a" }, branches: [{ title: "rude", kind: "note" }] });
    expect(parseStarter(rude, r, (s) => s.includes("rude"))).toBeNull();
  });
});

describe("createStarterWriter", () => {
  const reply = (text: string, stop_reason = "end_turn") => ({ content: [{ type: "text", text }], stop_reason });

  it("returns the parsed plan", async () => {
    const create = vi.fn().mockResolvedValue(reply(JSON.stringify({ centre: { ideaId: "a" }, branches: [] })));
    const write = createStarterWriter({ client: { beta: { messages: { create } } } as never, isProfane: notProfane });
    const plan = await write(req([idea("a")]));
    expect(plan?.centre.sourceIds).toEqual(["a"]);
    const [body, options] = create.mock.calls[0];
    expect(body).toMatchObject({ output_config: { effort: "high" }, fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect(options).toMatchObject({ maxRetries: 0, timeout: 60_000 });
  });

  it("returns null on a refusal or an error", async () => {
    const refuse = vi.fn().mockResolvedValue(reply("{}", "refusal"));
    expect(await createStarterWriter({ client: { beta: { messages: { create: refuse } } } as never, isProfane: notProfane })(req([idea("a")]))).toBeNull();
    const fail = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await createStarterWriter({ client: { beta: { messages: { create: fail } } } as never, isProfane: notProfane })(req([idea("a")]))).toBeNull();
  });
});
