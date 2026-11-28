import { describe, expect, it } from "vitest";
import type { MapCard } from "@idea-collider/shared/mindmap";
import { layoutTree } from "./layout";

const card = (id: string, parentId: string | null, order = 0, pinned: [number, number] | null = null): MapCard => ({
  id,
  title: id,
  description: "",
  notes: "",
  kind: "idea",
  parentId,
  order,
  sourceIds: [],
  pinned,
  createdBy: "",
  updatedAt: 0,
});

describe("layoutTree", () => {
  const cards = [card("c", null), card("r", "c", 0), card("l", "c", 1), card("r1", "r", 0), card("r2", "r", 1)];
  const at = layoutTree(cards, "c");

  it("puts the centre at the origin", () => {
    expect(at.get("c")).toMatchObject({ x: 0, y: 0, side: 0, depth: 0 });
  });

  it("splits first-level branches right and left", () => {
    expect(at.get("r")!.side).toBe(1);
    expect(at.get("l")!.side).toBe(-1);
    expect(at.get("r")!.x).toBeGreaterThan(0);
    expect(at.get("l")!.x).toBeLessThan(0);
  });

  it("places children further out than their parent, on the same side", () => {
    expect(at.get("r1")!.x).toBeGreaterThan(at.get("r")!.x);
    expect(at.get("r1")!.side).toBe(1);
    expect(at.get("r1")!.depth).toBe(2);
  });

  it("spreads siblings apart and centres the parent between them", () => {
    const [a, b] = [at.get("r1")!.y, at.get("r2")!.y];
    expect(b).toBeGreaterThan(a);
    expect(at.get("r")!.y).toBeCloseTo((a + b) / 2);
  });

  it("keeps a pinned card where it was put", () => {
    const pinned = layoutTree([card("c", null), card("p", "c", 0, [500, -300])], "c");
    expect(pinned.get("p")).toMatchObject({ x: 500, y: -300 });
  });

  it("lays out nothing without a centre", () => {
    expect(layoutTree([], null).size).toBe(0);
  });
});
