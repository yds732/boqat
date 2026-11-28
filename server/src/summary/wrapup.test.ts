import { describe, expect, it, vi } from "vitest";
import { iterationsOf, lineage, wrapUpMarkdown, type WrapUpState, type WrapUpWriting } from "@idea-collider/shared/summary";
import type { PitchClient } from "../ai";
import { MindMap } from "../mindmap/mindmap";
import { Workspace } from "../workspace/workspace";
import { WrapUp } from "./wrapup";
import { createWrapUpWriter, parseWriting, templateWriting, type WrapUpWriter, type WriteRequest } from "./writer";

const clean = () => false;

function setup(writer: WrapUpWriter | null = null) {
  let wrapUp: WrapUp | undefined;
  let map: MindMap | undefined;
  const ws = new Workspace({
    placer: null,
    isProfane: clean,
    onChange: () => {
      map?.sync();
      wrapUp?.sync();
    },
  });
  const ann = ws.join("Ann").userId;
  const bo = ws.join("Bo").userId;
  ws.setup("Make Week 5 less miserable", ["Cost", "Fun"]);
  map = new MindMap({ workspace: () => ws.state(), writer: null, onChange: () => wrapUp?.sync() });
  const states: WrapUpState[] = [];
  wrapUp = new WrapUp({ workspace: () => ws.state(), map: () => map!.state(), writer, onChange: (s) => states.push(s) });
  const add = (user: string, title: string, details = "") => {
    const res = ws.add(user, title, details);
    if (!res.ok || !res.id) throw new Error("add failed");
    return res.id;
  };
  /** Laundry rave (kept, centre) ← Laundry rave with snacks (kept); Snack swap dimmed; a question card. */
  const ready = async () => {
    const a = add(ann, "Laundry rave", "Dance while it spins.");
    const b = add(bo, "Snack swap");
    const c = ws.iterate(bo, [a], "Laundry rave with snacks", "Bring the snack swap.");
    if (!c.ok || !c.id) throw new Error("iterate failed");
    map!.vote(a, "v1", 1);
    map!.vote(a, "v2", 1);
    map!.vote(b, "v1", -1);
    map!.mark(c.id, "keep");
    map!.build();
    await map!.settled();
    const centre = map!.state().centreId!;
    map!.add({ parentId: centre, title: "Which room?", kind: "question" }, ann);
    map!.ready({ ready: true });
    return { a, b, c: c.id, centre };
  };
  return { ws, map, wrapUp, ann, bo, add, states, ready };
}

const AI_WRITING: WrapUpWriting = {
  summary: "The group explored cheap ways to have fun.",
  questions: ["Which porters to ask?"],
  hints: ["Borrow the snacks idea."],
  tasks: [{ title: "Book a room", detail: "Ask the porters for the bar." }],
};

describe("WrapUp", () => {
  it("waits for the map to be ready", async () => {
    const { wrapUp, map, ready } = setup();
    expect(wrapUp.write()).toEqual({ ok: false, error: "Finish the map first." });
    await ready();
    map.ready({ ready: false });
    expect(wrapUp.write().ok).toBe(false);
  });

  it("writes with the AI when it answers, and with the template when it doesn't", async () => {
    const writer = vi.fn<WrapUpWriter>(async () => AI_WRITING);
    const { wrapUp, ready } = setup(writer);
    const { centre } = await ready();
    wrapUp.write();
    expect(wrapUp.state().writing).toBe(true);
    await wrapUp.settled();
    expect(wrapUp.state().doc).toMatchObject({ finalId: centre, by: "ai", writing: AI_WRITING });
    expect(writer.mock.calls[0][0].map.centreId).toBe(centre);

    writer.mockResolvedValueOnce(null);
    wrapUp.write();
    await wrapUp.settled();
    expect(wrapUp.state().doc?.by).toBe("template");
    expect(wrapUp.state().doc?.writing.tasks.length).toBeGreaterThan(0);
  });

  it("drops the document on a new project", async () => {
    const { ws, wrapUp, ready } = setup();
    await ready();
    wrapUp.write();
    await wrapUp.settled();
    ws.reset();
    expect(wrapUp.state().doc).toBeNull();
  });
});

describe("the document", () => {
  it("follows the map: main idea, branches, open questions, decisions", async () => {
    const { wrapUp, ready } = setup(async () => AI_WRITING);
    await ready();
    wrapUp.write();
    await wrapUp.settled();
    const md = wrapUpMarkdown(wrapUp.state(), Date.UTC(2026, 10, 28));
    expect(md).toContain("# Make Week 5 less miserable");
    expect(md).toContain("## Main idea\n\n### Laundry rave");
    expect(md).toContain("## Key branches");
    expect(md).toContain("### 💡 Laundry rave with snacks");
    expect(md).toContain("from *Laundry rave with snacks*, Bo");
    expect(md).toContain("## Open questions");
    expect(md).toContain("- Which room?");
    expect(md).toContain("- Which porters to ask? _(suggested)_");
    expect(md).toContain("## Decisions");
    expect(md).toContain("Laundry rave with snacks (Bo) · ▲ 0 ▼ 0 · set by hand");
    expect(md).toContain("**Dimmed:** Snack swap (Bo) · ▲ 0 ▼ 1");
    expect(md).toContain("- [ ] **Book a room**: Ask the porters for the bar.");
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
  const req = async (): Promise<WriteRequest> => {
    const { ws, map, ready } = setup();
    await ready();
    const st = ws.state();
    return { prompt: st.prompt, axes: st.axes, ideas: st.ideas, map: map.state() };
  };

  it("builds a template from the map", async () => {
    const w = templateWriting(await req());
    expect(w.summary).toContain("Laundry rave");
    expect(w.questions[0]).toBe("Which room?");
    expect(w.tasks.some((t) => t.title.includes("Laundry rave with snacks"))).toBe(true);
  });

  it("parses the model's JSON and rejects junk or profanity", () => {
    const json = JSON.stringify(AI_WRITING);
    expect(parseWriting(`Here you go:\n${json}`, clean)).toEqual(AI_WRITING);
    expect(parseWriting("no json", clean)).toBeNull();
    expect(parseWriting(JSON.stringify({ summary: "", questions: [] }), clean)).toBeNull();
    expect(parseWriting(json, (t) => t.includes("porters"))).toBeNull();
  });

  it("calls the API with the map and the expected settings, and returns null on refusal or error", async () => {
    const create = vi.fn(async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(AI_WRITING) }] }));
    const client = { beta: { messages: { create } } } as unknown as PitchClient;
    const writer = createWrapUpWriter({ client, isProfane: clean });
    const r = await req();
    expect(await writer(r)).toEqual(AI_WRITING);
    const [body, options] = create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body).not.toHaveProperty("thinking");
    expect(options.maxRetries).toBe(0);
    const content = (body.messages as Array<{ content: string }>)[0].content;
    expect(content).toContain("Main idea: Laundry rave");
    expect(content).toContain("  - [question] Which room?");

    create.mockResolvedValueOnce({ stop_reason: "refusal", content: [] } as never);
    expect(await writer(r)).toBeNull();
    create.mockRejectedValueOnce(new Error("offline"));
    expect(await writer(r)).toBeNull();
  });
});
