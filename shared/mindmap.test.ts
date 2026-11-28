import { describe, expect, it } from "vitest";
import { childrenOf, effectiveMark, isDescendant, suggestedMark, tally, type MapCard, type Votes } from "./mindmap";

const card = (id: string, parentId: string | null, order = 0): MapCard => ({
  id,
  title: id,
  description: "",
  notes: "",
  kind: "idea",
  parentId,
  order,
  sourceIds: [],
  pinned: null,
  createdBy: "u",
  updatedAt: 0,
});

describe("marks", () => {
  const votes: Votes = { up: { a: 1 }, even: { a: 1, b: -1 }, down: { a: -1 } };

  it("suggests keep, maybe or dim from net votes", () => {
    expect(suggestedMark(votes, "up")).toBe("keep");
    expect(suggestedMark(votes, "even")).toBe("maybe");
    expect(suggestedMark(votes, "down")).toBe("dim");
    expect(suggestedMark(votes, "none")).toBe("maybe");
  });

  it("prefers an override over the vote", () => {
    expect(effectiveMark({ votes, marks: { up: { override: "dim" } } }, "up")).toBe("dim");
    expect(effectiveMark({ votes, marks: { up: { override: null } } }, "up")).toBe("keep");
    expect(effectiveMark({ votes, marks: {} }, "down")).toBe("dim");
  });

  it("tallies up and down", () => {
    expect(tally(votes, "even")).toEqual({ up: 1, down: 1, net: 0 });
  });
});

describe("tree helpers", () => {
  const cards = [card("c", null), card("b2", "c", 1), card("b1", "c", 0), card("leaf", "b1")];

  it("sorts children by order", () => {
    expect(childrenOf(cards, "c").map((c) => c.id)).toEqual(["b1", "b2"]);
  });

  it("finds descendants, not siblings or itself", () => {
    expect(isDescendant(cards, "c", "leaf")).toBe(true);
    expect(isDescendant(cards, "b2", "leaf")).toBe(false);
    expect(isDescendant(cards, "b1", "b1")).toBe(false);
  });
});
