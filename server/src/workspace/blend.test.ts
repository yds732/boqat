import { describe, expect, it } from "vitest";
import type { Placer } from "./placer";
import { parseBlend, parseWrapUp, type Blender } from "./blender";
import { lineage } from "./readme";
import { Workspace } from "./workspace";

const placer: Placer = async (req) => {
  const table: Record<string, number[]> = { A: [0, 0, 0], B: [10, 10, 10], C: [5, 0, 10], D: [2, 2, 2] };
  return Object.fromEntries(req.ideas.filter((i) => table[i.title]).map((i) => [i.id, table[i.title]]));
};

function setup(blender: Blender | null = null) {
  const ws = new Workspace({ placer, blender, isProfane: (t) => t.includes("rude"), onChange: () => {} });
  const ann = ws.join("Ann").userId;
  const bo = ws.join("Bo").userId;
  ws.setup("Make Week 5 less miserable", ["Cheap", "Social", "Easy"]);
  ws.add(ann, "A", "silent disco");
  ws.add(bo, "B", "laundry room");
  ws.add(ann, "C", "free toast");
  return { ws, ann, bo };
}

const byTitle = (ws: Workspace, title: string) => ws.state().ideas.find((i) => i.title === title)!;

describe("Blends", () => {
  it("sits at the weighted average of its sources", async () => {
    const { ws, bo } = setup();
    await ws.settled();
    const a = byTitle(ws, "A");
    const b = byTitle(ws, "B");
    const res = ws.blend(bo, [
      { ideaId: a.id, weight: 75 },
      { ideaId: b.id, weight: 25 },
    ]);
    expect(res.ok).toBe(true);
    const blend = ws.state().ideas.find((i) => i.id === (res as { id: string }).id)!;
    expect(blend.placement).toBe("blend");
    expect(blend.blend!.sources.map((s) => s.weight)).toEqual([0.75, 0.25]);
    expect(blend.position).toEqual([2.5, 2.5, 2.5]); // A is at 0, B at 10
    expect(blend.title).toBe("A × B");
  });

  it("can be moved by hand, stays put while its sources move, and goes back between them", async () => {
    const { ws, ann, bo } = setup();
    await ws.settled();
    const a = byTitle(ws, "A");
    const c = byTitle(ws, "C");
    const res = ws.blend(bo, [
      { ideaId: a.id, weight: 50 },
      { ideaId: c.id, weight: 50 },
    ]);
    const id = (res as { id: string }).id;
    const blendOf = () => ws.state().ideas.find((i) => i.id === id)!;
    expect(ws.move(ann, id, [-4, 3, 2]).ok).toBe(true);
    expect(blendOf()).toMatchObject({ position: [-4, 3, 2], placement: "manual" });
    ws.move(ann, a.id, [10, 10, 10]);
    expect(blendOf().position).toEqual([-4, 3, 2]);
    expect(ws.move(ann, id, null).ok).toBe(true);
    expect(blendOf()).toMatchObject({ position: [7.5, 5, 10], placement: "blend" });
  });

  it("follows its sources when one moves", async () => {
    const { ws, ann, bo } = setup();
    await ws.settled();
    const a = byTitle(ws, "A");
    const c = byTitle(ws, "C");
    const res = ws.blend(bo, [
      { ideaId: a.id, weight: 50 },
      { ideaId: c.id, weight: 50 },
    ]);
    ws.move(ann, a.id, [10, 10, 10]);
    const blend = ws.state().ideas.find((i) => i.id === (res as { id: string }).id)!;
    expect(blend.position).toEqual([7.5, 5, 10]); // C sits at [5, 0, 10]
  });

  it("refuses bad blends", async () => {
    const { ws, bo } = setup();
    await ws.settled();
    const a = byTitle(ws, "A");
    const b = byTitle(ws, "B");
    expect(ws.blend(bo, [{ ideaId: a.id, weight: 50 }]).ok).toBe(false);
    expect(ws.blend(bo, [{ ideaId: a.id, weight: 50 }, { ideaId: a.id, weight: 50 }]).ok).toBe(false);
    expect(ws.blend(bo, [{ ideaId: a.id, weight: 0 }, { ideaId: b.id, weight: 50 }]).ok).toBe(false);
    expect(ws.blend(bo, [{ ideaId: a.id, weight: 50 }, { ideaId: "nope", weight: 50 }]).ok).toBe(false);
    ws.setFinal(a.id, true);
    expect(ws.blend(bo, [{ ideaId: a.id, weight: 50 }, { ideaId: b.id, weight: 50 }]).ok).toBe(false);
  });

  it("uses the AI's text and what it takes from each source", async () => {
    const blender: Blender = {
      blend: async (req) => ({
        title: "Laundry Rave",
        details: "Dance with headphones while the wash spins.",
        takes: req.sources.map((s) => `bit of ${s.title}`),
      }),
      wrapUp: async () => ({ summary: "A wash-slot dance party.", does: ["Turns waiting into dancing"] }),
    };
    const { ws, bo } = setup(blender);
    await ws.settled();
    const res = ws.blend(bo, [
      { ideaId: byTitle(ws, "A").id, weight: 30 },
      { ideaId: byTitle(ws, "B").id, weight: 70 },
    ]);
    await ws.settled();
    const blend = ws.state().ideas.find((i) => i.id === (res as { id: string }).id)!;
    expect(blend.title).toBe("Laundry Rave");
    expect(blend.blend!.status).toBe("ready");
    expect(blend.blend!.sources.find((s) => s.ideaId === byTitle(ws, "B").id)!.takes).toBe("bit of B");

    ws.setFinal(blend.id, true);
    await ws.settled();
    const readme = byTitle(ws, "Laundry Rave").readme!;
    expect(readme.status).toBe("ready");
    expect(readme.markdown).toContain("# Laundry Rave");
    expect(readme.markdown).toContain("| 70% | B | bit of B |");
    expect(readme.markdown).toContain("A wash-slot dance party.");
    expect(readme.markdown).toContain("```mermaid");
  });
});

describe("Final ideas and READMEs", () => {
  it("writes a README down the whole chain without the AI", async () => {
    const { ws, ann, bo } = setup();
    await ws.settled();
    const iter = ws.iterate(ann, [byTitle(ws, "C").id], "C plus jam", "adds jam");
    await ws.settled();
    const first = ws.blend(bo, [
      { ideaId: byTitle(ws, "A").id, weight: 60 },
      { ideaId: byTitle(ws, "B").id, weight: 40 },
    ]) as { id: string };
    const second = ws.blend(ann, [
      { ideaId: first.id, weight: 50 },
      { ideaId: (iter as { id: string }).id, weight: 50 },
    ]) as { id: string };
    ws.setFinal(second.id, true);
    const final = ws.state().ideas.find((i) => i.id === second.id)!;
    expect(lineage(ws.state().ideas, final.id).map((i) => i.title)).toEqual(["A", "B", "C", "C plus jam", "A × B", final.title]);
    const md = final.readme!.markdown;
    expect(md).toContain("## How it came together");
    expect(md).toContain("## Step by step");
    expect(md).toContain("## Wrap-up");
    expect(md).toContain("builds on **C**");
    expect(md).toContain("**Ideas by:** Ann, Bo");
  });

  it("takes the final mark off", async () => {
    const { ws } = setup();
    await ws.settled();
    const a = byTitle(ws, "A");
    ws.setFinal(a.id, true);
    ws.setFinal(a.id, false);
    expect(byTitle(ws, "A").final).toBeUndefined();
    expect(byTitle(ws, "A").readme).toBeUndefined();
  });
});

describe("Blender reply checks", () => {
  it("parses a blend and pads missing takes", () => {
    const out = parseBlend('Here: {"title":"Laundry Rave","details":"Dance.","takes":["headphones"]}', 2, () => false);
    expect(out).toEqual({ title: "Laundry Rave", details: "Dance.", takes: ["headphones", ""] });
  });
  it("rejects broken or rude replies", () => {
    expect(parseBlend("no json", 2, () => false)).toBeNull();
    expect(parseBlend('{"title":"","details":"x"}', 2, () => false)).toBeNull();
    expect(parseBlend('{"title":"rude","details":"x"}', 2, (t) => t.includes("rude"))).toBeNull();
    expect(parseWrapUp('{"summary":"ok","does":["a","b"]}', () => false)).toEqual({ summary: "ok", does: ["a", "b"] });
    expect(parseWrapUp('{"does":["a"]}', () => false)).toBeNull();
  });
});
