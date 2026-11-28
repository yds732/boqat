import { describe, expect, it } from "vitest";
import type { Idea } from "@idea-collider/shared/protocol";
import { Collider, type PickInput } from "./collider";
import { extraIdea, playerIdea, seededRng } from "./testing";

function pool(authors: string[], perAuthor: number): Idea[] {
  return authors.flatMap((a) => Array.from({ length: perAuthor }, () => playerIdea(a)));
}

function input(overrides: Partial<PickInput>): PickInput {
  return {
    ideas: [],
    playerCount: 4,
    wildcards: [],
    wall: [],
    wildcardsOn: true,
    rng: seededRng(1),
    ...overrides,
  };
}

/** Picks and shows collisions until nothing is left to collide. */
function drain(collider: Collider, base: PickInput): Array<{ a: Idea; b: Idea }> {
  const pairs: Array<{ a: Idea; b: Idea }> = [];
  for (let i = 0; i < 10_000; i++) {
    const pair = collider.pick(base);
    if (!pair) return pairs;
    collider.markShown(pair.a, pair.b);
    pairs.push(pair);
  }
  throw new Error("collider never ran out of pairs");
}

const key = (p: { a: Idea; b: Idea }) => [p.a.id, p.b.id].sort().join("|");

describe("Collider", () => {
  it("never collides two ideas from the same author", () => {
    const pairs = drain(new Collider(), input({ ideas: pool(["ann", "bo", "cy", "di"], 3) }));
    expect(pairs.length).toBeGreaterThan(0);
    for (const { a, b } of pairs) expect(a.authorId).not.toBe(b.authorId);
  });

  it("never shows the same pair twice, and uses every cross-author pair", () => {
    const pairs = drain(new Collider(), input({ ideas: pool(["ann", "bo", "cy"], 2) }));
    const keys = pairs.map(key);
    expect(new Set(keys).size).toBe(keys.length);
    // 6 ideas → 15 pairs, minus 3 same-author pairs.
    expect(keys.length).toBe(12);
  });

  it("prefers the ideas that have appeared least", () => {
    const [i1, i2, i3, i4] = [playerIdea("ann"), playerIdea("bo"), playerIdea("cy"), playerIdea("di")];
    const ideas = [i1, i2, i3, i4, playerIdea("ann"), playerIdea("bo")];
    const collider = new Collider();
    for (const idea of ideas.slice(4)) collider.markShown(idea, i1);
    collider.markShown(i1, i2);
    // i3 and i4 have never appeared; everything else has.
    const pair = collider.pick(input({ ideas }));
    expect([pair?.a.id, pair?.b.id].sort()).toEqual([i3.id, i4.id].sort());
  });

  it("uses a wildcard in about 20% of collisions and a wall idea in about 15%", () => {
    const base = input({
      ideas: pool(["ann", "bo", "cy", "di"], 5),
      wildcards: [extraIdea("wildcard", "a punt"), extraIdea("wikipedia", "Lighthouse")],
      wall: [extraIdea("wall", "Laundry Rave")],
      rng: seededRng(42),
    });
    const collider = new Collider();
    const counts = { wildcard: 0, wall: 0, players: 0 };
    const runs = 4000;
    for (let i = 0; i < runs; i++) {
      const pair = collider.pick(base)!;
      const sources = [pair.a.source, pair.b.source];
      if (sources.includes("wall")) counts.wall++;
      else if (sources.includes("wildcard") || sources.includes("wikipedia")) counts.wildcard++;
      else counts.players++;
    }
    expect(counts.wildcard / runs).toBeGreaterThan(0.17);
    expect(counts.wildcard / runs).toBeLessThan(0.23);
    expect(counts.wall / runs).toBeGreaterThan(0.12);
    expect(counts.wall / runs).toBeLessThan(0.18);
  });

  it("only ever puts a wildcard or wall idea on one side", () => {
    const base = input({
      ideas: pool(["ann", "bo", "cy"], 3),
      wildcards: [extraIdea("wildcard", "your gran"), extraIdea("wildcard", "3am")],
      wall: [extraIdea("wall", "Book Speed Dating")],
      rng: seededRng(7),
    });
    const collider = new Collider();
    for (let i = 0; i < 500; i++) {
      const pair = collider.pick(base)!;
      const players = [pair.a, pair.b].filter((x) => x.source === "player");
      expect(players.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("always uses a wildcard when there are fewer than 3 players", () => {
    const base = input({
      ideas: pool(["ann", "bo"], 4),
      playerCount: 2,
      wildcards: [extraIdea("wildcard", "the UL")],
      rng: seededRng(3),
    });
    const collider = new Collider();
    for (let i = 0; i < 100; i++) {
      const pair = collider.pick(base)!;
      expect([pair.a.source, pair.b.source]).toContain("wildcard");
    }
  });

  it("always uses a wildcard when there are fewer than 6 ideas", () => {
    const base = input({
      ideas: pool(["ann", "bo", "cy"], 1),
      wildcards: [extraIdea("wildcard", "a punt")],
      rng: seededRng(4),
    });
    const collider = new Collider();
    for (let i = 0; i < 100; i++) {
      const pair = collider.pick(base)!;
      expect([pair.a.source, pair.b.source]).toContain("wildcard");
    }
  });

  it("uses no wildcards in a full room once wildcards are switched off", () => {
    const base = input({
      ideas: pool(["ann", "bo", "cy", "di"], 5),
      wildcards: [extraIdea("wildcard", "a punt")],
      wildcardsOn: false,
      rng: seededRng(5),
    });
    const collider = new Collider();
    for (let i = 0; i < 500; i++) {
      const pair = collider.pick(base)!;
      expect([pair.a.source, pair.b.source]).not.toContain("wildcard");
    }
  });

  it("falls back to two player ideas when a wildcard is due but none exist", () => {
    const pair = new Collider().pick(input({ ideas: pool(["ann", "bo"], 1), playerCount: 2 }));
    expect(pair?.a.source).toBe("player");
    expect(pair?.b.source).toBe("player");
  });

  it("returns nothing when one player is alone and there are no wildcards", () => {
    expect(new Collider().pick(input({ ideas: pool(["ann"], 3), playerCount: 1 }))).toBeNull();
  });

  it("never picks a retired idea again", () => {
    const ideas = pool(["ann", "bo", "cy"], 2);
    const collider = new Collider();
    collider.retire(ideas[0].id);
    const pairs = drain(collider, input({ ideas }));
    for (const { a, b } of pairs) {
      expect(a.id).not.toBe(ideas[0].id);
      expect(b.id).not.toBe(ideas[0].id);
    }
  });
});
