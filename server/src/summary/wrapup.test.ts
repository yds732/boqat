import { describe, expect, it, vi } from "vitest";
import { iterationsOf, lineage, marksFromVotes, tally, topVoted, wrapUpMarkdown, type WrapUpState, type WrapUpWriting } from "@idea-collider/shared/summary";
import type { PitchClient } from "../ai";
import { Workspace } from "../workspace/workspace";
import { WrapUp } from "./wrapup";
import { createWrapUpWriter, parseWriting, templateWriting, type WrapUpWriter } from "./writer";

const clean = () => false;

function setup(writer: WrapUpWriter | null = null) {
  let wrapUp: WrapUp | undefined;
  const ws = new Workspace({ placer: null, isProfane: clean, onChange: () => wrapUp?.sync() });
  const ann = ws.join("Ann").userId;
  const bo = ws.join("Bo").userId;
  ws.setup("Make Week 5 less miserable", ["Cost", "Fun"]);
  const states: WrapUpState[] = [];
  wrapUp = new WrapUp({ workspace: () => ws.state(), writer, onChange: (s) => states.push(s) });
  const add = (user: string, title: string, details = "") => {
    const res = ws.add(user, title, details);
    if (!res.ok || !res.id) throw new Error("add failed");
    return res.id;
  };
  return { ws, wrapUp, ann, bo, add, states };
}

const AI_WRITING: WrapUpWriting = {
  summary: "The group explored cheap ways to have fun.",
  questions: ["Which room?"],
  hints: ["Borrow the snacks idea."],
  tasks: [{ title: "Book a room", detail: "Ask the porters for the bar." }],
};

describe("WrapUp", () => {
  it("counts one vote per person, and the votes decide kept and dropped", () => {
    const { ws, wrapUp, ann, bo, add } = setup();
    const a = add(ann, "Laundry rave");
    const b = add(bo, "Snack swap");
    wrapUp.vote(a, "v1", 1);
    wrapUp.vote(a, "v1", 1); // the same vote twice still counts once
    wrapUp.vote(a, "v2", 1);
    wrapUp.vote(b, "v1", -1);
    wrapUp.vote(b, "v2", 1);
    wrapUp.vote(b, "v2", -1); // switching flips it
    const st = wrapUp.state();
    expect(tally(st.votes, a)).toEqual({ up: 2, down: 0, net: 2 });
    expect(tally(st.votes, b)).toEqual({ up: 0, down: 2, net: -2 });
    const ids = ws.state().ideas.map((i) => i.id);
    expect(marksFromVotes(st.votes, ids)).toEqual({ [a]: "kept", [b]: "dropped" });
    expect(topVoted(st.votes, ids)).toBe(a);
    // Taking a vote back.
    wrapUp.vote(a, "v1", 0);
    wrapUp.vote(a, "v2", 0);
    expect(wrapUp.state().votes[a]).toBeUndefined();
    // The final idea counts as kept even when it's voted down.
    wrapUp.final(b);
    expect(marksFromVotes(wrapUp.state().votes, ids, b)[b]).toBe("kept");
    expect(wrapUp.vote("nope", "v1", 1).ok).toBe(false);
    expect(wrapUp.vote(a, "", 1).ok).toBe(false);
    expect(wrapUp.vote(a, "v1", 2).ok).toBe(false);
  });

  it("needs a final idea before writing", () => {
    const { wrapUp } = setup();
    expect(wrapUp.write().ok).toBe(false);
  });

  it("writes with the AI when it answers, and with the template when it doesn't", async () => {
    const writer = vi.fn<WrapUpWriter>(async () => AI_WRITING);
    const { wrapUp, ann, add } = setup(writer);
    const a = add(ann, "Laundry rave");
    wrapUp.final(a);
    wrapUp.write();
    expect(wrapUp.state().writing).toBe(true);
    await wrapUp.settled();
    expect(wrapUp.state().doc).toMatchObject({ finalId: a, by: "ai", writing: AI_WRITING });

    writer.mockResolvedValueOnce(null);
    wrapUp.write();
    await wrapUp.settled();
    expect(wrapUp.state().doc?.by).toBe("template");
    expect(wrapUp.state().doc?.writing.tasks.length).toBeGreaterThan(0);
  });

  it("uses the template with no AI at all", async () => {
    const { wrapUp, ann, add } = setup(null);
    wrapUp.final(add(ann, "Laundry rave"));
    wrapUp.write();
    await wrapUp.settled();
    expect(wrapUp.state().doc?.by).toBe("template");
  });

  it("forgets votes for removed ideas and starts fresh on a new project", () => {
    const { ws, wrapUp, ann, add } = setup();
    const a = add(ann, "Laundry rave");
    wrapUp.vote(a, "v1", 1);
    wrapUp.final(a);
    ws.reset();
    expect(wrapUp.state().votes).toEqual({});
    expect(wrapUp.state().finalId).toBeNull();
  });
});

describe("the document", () => {
  it("lists the final idea, its lineage, kept and dropped ideas", async () => {
    const { ws, wrapUp, ann, bo, add } = setup(async () => AI_WRITING);
    const a = add(ann, "Laundry rave", "Dance while it spins.");
    const b = add(bo, "Snack swap");
    const c = ws.iterate(bo, [a], "Laundry rave with snacks", "Bring the snack swap.");
    if (!c.ok || !c.id) throw new Error("iterate failed");
    wrapUp.final(c.id);
    wrapUp.vote(b, "v1", -1);
    wrapUp.vote(c.id, "v1", 1);
    wrapUp.write();
    await wrapUp.settled();
    const md = wrapUpMarkdown(wrapUp.state(), Date.UTC(2026, 10, 28));
    expect(md).toContain("# Make Week 5 less miserable");
    expect(md).toContain("### Laundry rave with snacks");
    expect(md).toContain("**Grew from:** Laundry rave (Ann)");
    expect(md).toContain("- **Votes:** ▲ 1 ▼ 0");
    expect(md).toContain("## Kept by vote (0)");
    expect(md).toContain("## Dropped by vote (1)");
    expect(md).toContain("- [ ] **Book a room**: Ask the porters for the bar.");
    expect(md).toContain("## Not decided (1)");
    expect(md).toContain("written by Claude");
  });
});

describe("lineage", () => {
  it("follows every inspiration back, oldest first, and finds direct iterations", () => {
    const { ws, ann, add } = setup();
    const a = add(ann, "A");
    const b = add(ann, "B");
    const unrelated = add(ann, "Unrelated");
    const c = ws.iterate(ann, [a, b], "C", "");
    if (!c.ok || !c.id) throw new Error("iterate failed");
    const d = ws.iterate(ann, [c.id], "D", "");
    if (!d.ok || !d.id) throw new Error("iterate failed");
    const ideas = ws.state().ideas;
    expect(lineage(ideas, d.id).map((i) => i.title)).toEqual(["A", "B", "C"]);
    expect(iterationsOf(ideas, a).map((i) => i.title)).toEqual(["C"]);
    expect(lineage(ideas, unrelated)).toEqual([]);
  });
});

describe("writer", () => {
  const req = () => {
    const { ws, ann, add } = setup();
    const a = add(ann, "Laundry rave", "Dance while it spins.");
    return { prompt: "Make Week 5 less miserable", axes: ["Cost", "Fun"], ideas: ws.state().ideas, marks: {}, votes: { [a]: { v1: 1 as const } }, finalId: a };
  };

  it("builds a template that mentions the final idea", () => {
    const w = templateWriting(req());
    expect(w.summary).toContain("Laundry rave");
    // Without the AI the spot is only an estimate, so the template doesn't rank the priorities.
    expect(w.summary).not.toContain("scores best");
    expect(w.questions.length).toBeGreaterThanOrEqual(3);
    expect(w.tasks.length).toBeGreaterThanOrEqual(4);
  });

  it("parses the model's JSON and rejects junk or profanity", () => {
    const json = JSON.stringify(AI_WRITING);
    expect(parseWriting(`Here you go:\n${json}`, clean)).toEqual(AI_WRITING);
    expect(parseWriting("no json", clean)).toBeNull();
    expect(parseWriting(JSON.stringify({ summary: "", questions: [] }), clean)).toBeNull();
    expect(parseWriting(json, (t) => t.includes("porters"))).toBeNull();
  });

  it("calls the API with the expected settings and returns null on refusal or error", async () => {
    const create = vi.fn(async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(AI_WRITING) }] }));
    const client = { beta: { messages: { create } } } as unknown as PitchClient;
    const writer = createWrapUpWriter({ client, isProfane: clean });
    expect(await writer(req())).toEqual(AI_WRITING);
    const [body, options] = create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body).not.toHaveProperty("thinking");
    expect(options.maxRetries).toBe(0);
    expect((body.messages as Array<{ content: string }>)[0].content).toContain("Final idea: \"Laundry rave\" by Ann");

    create.mockResolvedValueOnce({ stop_reason: "refusal", content: [] } as never);
    expect(await writer(req())).toBeNull();
    create.mockRejectedValueOnce(new Error("offline"));
    expect(await writer(req())).toBeNull();
  });
});
