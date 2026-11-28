import { describe, expect, it } from "vitest";
import type { Collision } from "@idea-collider/shared/protocol";
import { playerIdea } from "./testing";
import { Ballot, decide, pickWinner, topThree } from "./votes";

function collision(id: string, keep: number, bin: number, createdAt = 0): Collision {
  return { id, a: playerIdea("ann"), b: playerIdea("bo"), keep, bin, kept: true, createdAt };
}

describe("decide", () => {
  it("keeps a collision when at least half of 2 or more votes say keep", () => {
    expect(decide(1, 1)).toBe(true);
    expect(decide(3, 1)).toBe(true);
  });

  it("bins a collision when fewer than half the votes say keep", () => {
    expect(decide(1, 2)).toBe(false);
    expect(decide(0, 2)).toBe(false);
  });

  it("leaves it to the host when there are fewer than 2 votes", () => {
    expect(decide(0, 0)).toBeUndefined();
    expect(decide(1, 0)).toBeUndefined();
    expect(decide(0, 1)).toBeUndefined();
  });
});

describe("Ballot", () => {
  it("counts one vote per voter, using their latest choice", () => {
    const ballot = new Ballot<"keep" | "bin">();
    ballot.cast("ann", "keep");
    ballot.cast("bo", "keep");
    ballot.cast("ann", "bin");
    expect(ballot.count("keep")).toBe(1);
    expect(ballot.count("bin")).toBe(1);
    expect(ballot.total).toBe(2);
  });
});

describe("topThree", () => {
  it("ranks kept collisions by keep share and returns the best three", () => {
    const ranked = topThree([
      collision("half", 2, 2),
      collision("all", 4, 0),
      collision("most", 3, 1),
      collision("barely", 5, 5, 9),
    ]);
    expect(ranked.map((c) => c.id)).toEqual(["all", "most", "half"]);
  });

  it("breaks a tie on keep share with the earlier collision", () => {
    const ranked = topThree([collision("later", 2, 0, 20), collision("earlier", 2, 0, 10)]);
    expect(ranked.map((c) => c.id)).toEqual(["earlier", "later"]);
  });
});

describe("pickWinner", () => {
  const finalists = [collision("first", 4, 0), collision("second", 3, 1), collision("third", 2, 2)];

  it("picks the finalist with the most votes", () => {
    const ballot = new Ballot<string>();
    ballot.cast("ann", "third");
    ballot.cast("bo", "third");
    ballot.cast("cy", "first");
    expect(pickWinner(finalists, ballot)?.id).toBe("third");
  });

  it("picks the top-ranked finalist when nobody votes or votes are tied", () => {
    expect(pickWinner(finalists, new Ballot<string>())?.id).toBe("first");
    const tied = new Ballot<string>();
    tied.cast("ann", "second");
    tied.cast("bo", "third");
    expect(pickWinner(finalists, tied)?.id).toBe("second");
  });

  it("returns nothing when there are no finalists", () => {
    expect(pickWinner([], new Ballot<string>())).toBeUndefined();
  });
});
