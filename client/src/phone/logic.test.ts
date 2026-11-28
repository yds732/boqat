import { describe, expect, it } from "vitest";
import type { Collision, Idea } from "@idea-collider/shared/protocol";
import {
  IDENTITY_TTL_MS,
  emptyKeptLog,
  formatClock,
  ideaError,
  isMyCollision,
  isReset,
  mergeIdeas,
  nicknameError,
  parseKeptLog,
  parseSaved,
  recordKept,
  recordWinner,
  secondsLeft,
  takeHomeSessionId,
  tidy,
  attachLine,
  keptLogFromSummary,
  sessionIdFromUrl,
  withLine,
} from "./logic";

const idea = (id: string, authorId: string | null, createdAt = 0): Idea => ({
  id,
  text: `idea ${id}`,
  authorId,
  source: authorId ? "player" : "wildcard",
  createdAt,
});

const collision = (id: string, kept?: boolean): Collision => ({
  id,
  a: idea(`${id}a`, "p1"),
  b: idea(`${id}b`, "p2"),
  keep: 0,
  bin: 0,
  kept,
  createdAt: 1,
});

describe("validation", () => {
  it("tidies whitespace and newlines", () => {
    expect(tidy("  silent \n\n disco  ")).toBe("silent disco");
  });

  it("accepts nicknames of 1–16 characters after trimming", () => {
    expect(nicknameError("Sam")).toBeNull();
    expect(nicknameError("  a  ")).toBeNull();
    expect(nicknameError("x".repeat(16))).toBeNull();
    expect(nicknameError("   ")).not.toBeNull();
    expect(nicknameError("x".repeat(17))).not.toBeNull();
  });

  it("accepts ideas of 1–80 characters after trimming", () => {
    expect(ideaError("a laundry rave")).toBeNull();
    expect(ideaError("x".repeat(80))).toBeNull();
    expect(ideaError(` ${"x".repeat(80)} `)).toBeNull();
    expect(ideaError("")).not.toBeNull();
    expect(ideaError("x".repeat(81))).not.toBeNull();
  });
});

describe("timers", () => {
  it("counts whole seconds down and stops at zero", () => {
    expect(secondsLeft(null, 1000)).toBeNull();
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 10_000)).toBe(0);
    expect(secondsLeft(10_000, 20_000)).toBe(0);
  });

  it("formats a clock", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(9)).toBe("0:09");
    expect(formatClock(90)).toBe("1:30");
  });

  it("spots a reset only when the phase moves backwards", () => {
    expect(isReset(undefined, "LOBBY")).toBe(false);
    expect(isReset("LOBBY", "WRITE")).toBe(false);
    expect(isReset("COLLIDE", "COLLIDE")).toBe(false);
    expect(isReset("DONE", "LOBBY")).toBe(true);
    expect(isReset("COLLIDE", "WRITE")).toBe(true);
  });
});

describe("own ideas", () => {
  it("merges the server's list with accepted ideas still on their way, newest first, without duplicates", () => {
    const merged = mergeIdeas([idea("1", "me", 10), idea("2", "me", 30)], [
      { id: "2", text: "dupe", createdAt: 30 },
      { id: "3", text: "new", createdAt: 40 },
    ]);
    expect(merged.map((i) => i.id)).toEqual(["3", "2", "1"]);
    expect(merged.find((i) => i.id === "2")?.text).toBe("idea 2");
  });

  it("knows when a collision contains my idea", () => {
    expect(isMyCollision(collision("c"), "p2")).toBe(true);
    expect(isMyCollision(collision("c"), "p9")).toBe(false);
    expect(isMyCollision(collision("c"), undefined)).toBe(false);
  });
});

describe("saved state", () => {
  const identity = { nickname: "Sam", playerId: "p1", sessionId: "s1", savedAt: 1000 };

  it("restores a fresh identity with votes, pick and reveal", () => {
    const saved = parseSaved(
      { identity, votes: { c1: "keep", c2: "bin", c3: "maybe" }, finalPick: "c1", reveal: null, lines: { c1: "A line.", c2: 7 } },
      2000,
    );
    expect(saved.identity).toEqual(identity);
    expect(saved.votes).toEqual({ c1: "keep", c2: "bin" });
    expect(saved.finalPick).toBe("c1");
    expect(saved.lines).toEqual({ c1: "A line." });
  });

  it("ignores junk and expired identities", () => {
    expect(parseSaved(null, 0).identity).toBeNull();
    expect(parseSaved("nope", 0).identity).toBeNull();
    expect(parseSaved({ identity: { nickname: "Sam" } }, 0).identity).toBeNull();
    expect(parseSaved({ identity, votes: { c1: "keep" } }, 1000 + IDENTITY_TTL_MS).identity).toBeNull();
    expect(parseSaved({ identity, votes: { c1: "keep" } }, 1000 + IDENTITY_TTL_MS).votes).toEqual({});
  });
});

describe("take-home record", () => {
  it("keeps kept collisions, ignores undecided ones and drops ones later binned", () => {
    let log = emptyKeptLog("s1");
    log = recordKept(log, [collision("c1")], { challenge: "Make Week 5 less miserable" });
    expect(log.collisions).toHaveLength(0);
    expect(log.challenge).toBe("Make Week 5 less miserable");
    log = recordKept(log, [collision("c1", true)]);
    log = recordKept(log, [collision("c2", true)]);
    log = recordKept(log, [collision("c1", true)]);
    expect(log.collisions.map((c) => c.id)).toEqual(["c1", "c2"]);
    log = recordKept(log, [collision("c2", false)]);
    expect(log.collisions.map((c) => c.id)).toEqual(["c1"]);
  });

  it("treats the FINAL list as kept and marks the winner", () => {
    let log = recordKept(emptyKeptLog("s1"), [collision("c1"), collision("c2")], { assumeKept: true });
    expect(log.collisions.map((c) => c.id)).toEqual(["c1", "c2"]);
    log = recordWinner(log, collision("c3"));
    expect(log.winnerId).toBe("c3");
    expect(log.collisions.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("keeps AI lines that arrived separately from their collision", () => {
    expect(withLine(collision("c1"), { c1: "Laundry Rave: dance." }).aiLine).toBe("Laundry Rave: dance.");
    expect(withLine({ ...collision("c1"), aiLine: "own" }, { c1: "late" }).aiLine).toBe("own");
    expect(withLine(collision("c1"), {}).aiLine).toBeUndefined();

    const log = recordKept(emptyKeptLog("s1"), [collision("c1", true)]);
    const withIt = attachLine(log, "c1", "Laundry Rave: dance.");
    expect(withIt.collisions[0].aiLine).toBe("Laundry Rave: dance.");
    expect(attachLine(withIt, "c1", "another")).toBe(withIt);
    expect(attachLine(log, "c9", "x")).toBe(log);

    // A later copy without the line (e.g. in the FINAL list) doesn't wipe it.
    const again = recordKept(withIt, [collision("c1")], { assumeKept: true });
    expect(again.collisions[0].aiLine).toBe("Laundry Rave: dance.");
  });

  it("returns the same object when nothing changed, so it isn't rewritten", () => {
    const log = recordKept(emptyKeptLog("s1"), [collision("c1", true)], { challenge: "x" });
    expect(recordKept(log, [collision("c9")], { challenge: "x" })).toBe(log);
  });

  it("parses a stored log only for the right session", () => {
    const log = recordKept(emptyKeptLog("s1"), [collision("c1", true)]);
    const roundTrip = JSON.parse(JSON.stringify(log)) as unknown;
    expect(parseKeptLog(roundTrip, "s1").collisions).toHaveLength(1);
    expect(parseKeptLog(roundTrip, "s2").collisions).toHaveLength(0);
    expect(parseKeptLog("junk", "s1").collisions).toHaveLength(0);
  });

  it("reads the server's take-home summary", () => {
    const summary = {
      sessionId: "s1",
      challenge: "Make Week 5 less miserable",
      kept: [collision("c1", true), collision("c2", true), { junk: true }],
      winner: { collision: collision("c2", true), authors: ["Sam", "Alex"] },
    };
    const log = keptLogFromSummary(summary, "s1");
    expect(log?.collisions.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(log?.winnerId).toBe("c2");
    expect(log?.authors).toEqual(["Sam", "Alex"]);
    expect(keptLogFromSummary({ ...summary, winner: undefined }, "s1")?.winnerId).toBeNull();
    expect(keptLogFromSummary(summary, "other")).toBeNull();
    expect(keptLogFromSummary({ error: "Session not found" }, "s1")).toBeNull();
  });

  it("finds the session id in a take-home address", () => {
    expect(sessionIdFromUrl("http://192.168.1.20:3000/s/ab12cd34")).toBe("ab12cd34");
    expect(sessionIdFromUrl("/s/ab12cd34/")).toBe("ab12cd34");
    expect(sessionIdFromUrl("http://x/s/ab12?ref=qr")).toBe("ab12");
    expect(sessionIdFromUrl(undefined)).toBeNull();
    expect(sessionIdFromUrl("http://x/phone.html")).toBeNull();
  });

  it("reads the session id from /s/<sessionId>", () => {
    expect(takeHomeSessionId("/s/abc123")).toBe("abc123");
    expect(takeHomeSessionId("/s/abc-1_2/")).toBe("abc-1_2");
    expect(takeHomeSessionId("/phone.html")).toBeNull();
    expect(takeHomeSessionId("/s/")).toBeNull();
    expect(takeHomeSessionId("/s/a/b")).toBeNull();
  });
});
