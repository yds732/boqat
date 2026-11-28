import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Collision,
  CollisionLinePayload,
  CollisionPayload,
  PhoneState,
  RevealPayload,
  ScreenState,
  VoteUpdatePayload,
} from "@idea-collider/shared/protocol";
import { createProfanityCheck } from "./profanity";
import { Session, type Outbox, type SessionOptions } from "./session";
import { Store, type WallEntry } from "./store";
import { playerIdea, seededRng } from "./testing";

interface Sent {
  type: string;
  to?: string;
  payload: unknown;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "collider-session-"));
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function setup(overrides: Partial<SessionOptions> = {}) {
  const sent: Sent[] = [];
  const record = (type: string, payload: unknown, to?: string) =>
    sent.push({ type, to, payload: structuredClone(payload) });
  const out: Outbox = {
    screenState: (s) => record("state:screen", s),
    phoneState: (id, s) => record("state:phone", s, id),
    collision: (p) => record("collision", p),
    collisionLine: (p) => record("collision:line", p),
    voteUpdate: (p) => record("vote:update", p),
    reveal: (p) => record("reveal", p),
  };
  const store = overrides.store ?? new Store(dir);
  const session = new Session({
    out,
    store,
    deck: { wildcards: [], wikipedia: [] },
    challenges: [],
    seedPlayers: [],
    isProfane: createProfanityCheck(),
    pitch: null,
    joinUrl: "http://10.0.0.1:3000/phone.html",
    takeHomeUrl: (id) => `http://10.0.0.1:3000/s/${id}`,
    rng: seededRng(1),
    ...overrides,
  });
  const of = <T>(type: string) => sent.filter((e) => e.type === type).map((e) => e.payload as T);
  return {
    session,
    store,
    sent,
    collisions: () => of<CollisionPayload>("collision").map((p) => p.collision),
    lines: () => of<CollisionLinePayload>("collision:line"),
    voteUpdates: () => of<VoteUpdatePayload>("vote:update"),
    reveals: () => of<RevealPayload>("reveal"),
  };
}

let socketCount = 0;
function join(session: Session, nickname: string, extra: { address?: string; playerId?: string } = {}) {
  socketCount += 1;
  const socketId = `socket-${socketCount}`;
  const ack = session.join({ nickname, socketId, ...extra });
  return { ...ack, socketId };
}

/** Joins players, runs WRITE with `ideasEach` ideas per player, and moves on to COLLIDE. */
function fillRoom(session: Session, names = ["Ann", "Bo", "Cy"], ideasEach = 2) {
  const ids = names.map((n) => join(session, n).playerId);
  session.next();
  for (let round = 0; round < ideasEach; round++) {
    for (const [i, id] of ids.entries()) {
      const ack = session.submitIdea(id, `${names[i]} idea ${round + 1}`);
      expect(ack.ok).toBe(true);
    }
    vi.advanceTimersByTime(3000);
  }
  session.next();
  expect(session.phase).toBe("COLLIDE");
  return ids;
}

function earlierEntry(id: string, aiLine?: string): WallEntry {
  return {
    id,
    a: playerIdea("old-1", "silent disco"),
    b: playerIdea("old-2", "laundry room"),
    aiLine,
    keep: 3,
    bin: 0,
    kept: true,
    createdAt: 1,
    sessionId: "earlier1",
    challenge: "Make Week 5 less miserable",
  };
}

describe("joining", () => {
  it("lets a phone join in the lobby and counts it on the big screen", () => {
    const { session } = setup();
    const ack = join(session, "Ann");
    expect(ack.phase).toBe("LOBBY");
    expect(ack.sessionId).toBe(session.id);
    expect(session.screenState().playerCount).toBe(1);
  });

  it("cuts a nickname down to 16 characters", () => {
    const { session } = setup();
    const { playerId } = join(session, "  Bartholomew the Third  ");
    expect(session.nicknameOf(playerId)).toBe("Bartholomew the ".trim().slice(0, 16));
    expect(session.nicknameOf(playerId)!.length).toBeLessThanOrEqual(16);
  });

  it("gives a stand-in name when the nickname is empty or rude", () => {
    const { session } = setup();
    expect(session.nicknameOf(join(session, "   ").playerId)).toBe("Player 1");
    expect(session.nicknameOf(join(session, "shit").playerId)).toBe("Player 2");
  });

  it("gives a phone its player back when it rejoins with the same nickname after dropping off", () => {
    const { session } = setup();
    const first = join(session, "Ann");
    session.disconnect(first.socketId);
    const second = join(session, "ann");
    expect(second.playerId).toBe(first.playerId);
    expect(session.screenState().playerCount).toBe(1);
  });

  it("gives a phone its player back when it reconnects with its player id", () => {
    const { session } = setup();
    const first = join(session, "Ann", { address: "10.0.0.2" });
    const second = join(session, "Ann", { address: "10.0.0.9", playerId: first.playerId });
    expect(second.playerId).toBe(first.playerId);
  });

  it("gives a phone its player back when it rejoins from the same address before the drop is noticed", () => {
    const { session } = setup();
    const first = join(session, "Ann", { address: "10.0.0.2" });
    const second = join(session, "Ann", { address: "10.0.0.2" });
    expect(second.playerId).toBe(first.playerId);
  });

  it("treats a second person who picks a taken nickname as a new player", () => {
    const { session } = setup();
    const first = join(session, "Ann", { address: "10.0.0.2" });
    const second = join(session, "Ann", { address: "10.0.0.3" });
    expect(second.playerId).not.toBe(first.playerId);
    expect(session.nicknameOf(second.playerId)).toBe("Ann 2");
  });
});

describe("WRITE", () => {
  it("only accepts ideas while writing is open", () => {
    const { session } = setup();
    const { playerId } = join(session, "Ann");
    expect(session.submitIdea(playerId, "nap pods").ok).toBe(false);
    session.next();
    expect(session.submitIdea(playerId, "nap pods").ok).toBe(true);
    session.next();
    expect(session.submitIdea(playerId, "soup van").ok).toBe(false);
  });

  it("rejects an idea over 80 characters, an empty one and a rude one", () => {
    const { session } = setup();
    const { playerId } = join(session, "Ann");
    session.next();
    expect(session.submitIdea(playerId, "x".repeat(81)).ok).toBe(false);
    expect(session.submitIdea(playerId, "   ").ok).toBe(false);
    expect(session.submitIdea(playerId, "a shit idea").ok).toBe(false);
    expect(session.submitIdea(playerId, "x".repeat(80)).ok).toBe(true);
  });

  it("allows one idea every 3 seconds per person", () => {
    const { session } = setup();
    const ann = join(session, "Ann").playerId;
    const bo = join(session, "Bo").playerId;
    session.next();
    expect(session.submitIdea(ann, "nap pods").ok).toBe(true);
    expect(session.submitIdea(ann, "soup van").ok).toBe(false);
    expect(session.submitIdea(bo, "quiet hour").ok).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(session.submitIdea(ann, "soup van").ok).toBe(true);
  });

  it("never sends a phone anyone else's ideas, and never sends idea text to the screen", () => {
    const { session, sent } = setup();
    const ann = join(session, "Ann").playerId;
    const bo = join(session, "Bo").playerId;
    session.next();
    session.submitIdea(ann, "secret nap pods");
    session.submitIdea(bo, "secret soup van");

    expect(session.phoneState(ann).myIdeas.map((i) => i.text)).toEqual(["secret nap pods"]);
    expect(JSON.stringify(session.phoneState(ann))).not.toContain("soup van");
    expect(JSON.stringify(session.phoneState(bo))).not.toContain("nap pods");
    expect(JSON.stringify(session.screenState())).not.toContain("secret");

    for (const event of sent) {
      const text = JSON.stringify(event.payload);
      if (event.to === ann) expect(text).not.toContain("soup van");
      if (event.to === bo) expect(text).not.toContain("nap pods");
      if (event.to === undefined) expect(text).not.toContain("secret");
    }
    expect(session.screenState().ideaCount).toBe(2);
  });

  it("runs for 90 seconds by default, then moves to COLLIDE by itself", () => {
    const { session } = setup();
    join(session, "Ann");
    session.next();
    expect(session.screenState().endsAt).toBe(Date.now() + 90_000);
    vi.advanceTimersByTime(89_999);
    expect(session.phase).toBe("WRITE");
    vi.advanceTimersByTime(1);
    expect(session.phase).toBe("COLLIDE");
  });

  it("lets the host set the challenge and a writing time between 30 and 180 seconds", () => {
    const { session } = setup();
    session.configure({ challenge: "Help people do the reading", writeSeconds: 10 });
    expect(session.screenState().challenge).toBe("Help people do the reading");
    session.next();
    expect(session.screenState().endsAt).toBe(Date.now() + 30_000);
  });

  it("starts with the first challenge from the content file", () => {
    const { session } = setup({ challenges: ["Fix the bike sheds", "Other"] });
    expect(session.screenState().challenge).toBe("Fix the bike sheds");
  });
});

describe("COLLIDE", () => {
  it("shows a collision of two different authors' ideas and opens a 10 second vote", () => {
    const { session, collisions } = setup();
    fillRoom(session);
    session.collide();
    const [shown] = collisions();
    expect(shown.a.authorId).not.toBe(shown.b.authorId);
    expect(session.screenState().current?.id).toBe(shown.id);
    expect(session.screenState().endsAt).toBe(Date.now() + 10_000);
  });

  it("keeps a collision when at least half of 2 or more votes say keep", () => {
    const { session, collisions, voteUpdates, store } = setup();
    const [ann, bo, cy] = fillRoom(session);
    session.collide();
    const { id } = collisions()[0];
    session.vote(ann, id, "keep");
    session.vote(bo, id, "keep");
    session.vote(cy, id, "bin");
    expect(voteUpdates().at(-1)).toEqual({ collisionId: id, keep: 2, bin: 1 });
    vi.advanceTimersByTime(10_000);
    expect(session.screenState().current?.kept).toBe(true);
    expect(session.screenState().wall.map((c) => c.id)).toEqual([id]);
    expect(store.loadWall().map((e) => e.id)).toEqual([id]);
  });

  it("bins a collision when most votes say bin", () => {
    const { session, collisions, store } = setup();
    const [ann, bo, cy] = fillRoom(session);
    session.collide();
    const { id } = collisions()[0];
    session.vote(ann, id, "bin");
    session.vote(bo, id, "bin");
    session.vote(cy, id, "keep");
    vi.advanceTimersByTime(10_000);
    expect(session.screenState().current?.kept).toBe(false);
    expect(session.screenState().wall).toEqual([]);
    expect(store.loadWall()).toEqual([]);
  });

  it("ignores votes after the 10 seconds are up", () => {
    const { session, collisions } = setup();
    const [ann, bo] = fillRoom(session);
    session.collide();
    const { id } = collisions()[0];
    vi.advanceTimersByTime(10_000);
    session.vote(ann, id, "keep");
    session.vote(bo, id, "keep");
    expect(session.screenState().current?.keep).toBe(0);
  });

  it("waits for the host when fewer than 2 people vote, then follows K or X", () => {
    const { session, collisions } = setup();
    const [ann] = fillRoom(session);
    session.collide();
    session.vote(ann, collisions()[0].id, "keep");
    vi.advanceTimersByTime(10_000);
    expect(session.screenState().current?.kept).toBeUndefined();
    session.hostKeep();
    expect(session.screenState().current?.kept).toBe(true);
    session.hostBin();
    expect(session.screenState().current?.kept).toBe(false);
    expect(session.screenState().wall).toEqual([]);
  });

  it("never brings back an idea from a collision the host binned", () => {
    const { session, collisions } = setup();
    fillRoom(session);
    session.collide();
    const binned = collisions()[0];
    session.hostBin();
    for (let i = 0; i < 20; i++) session.collide();
    const later = collisions().slice(1);
    expect(later.length).toBeGreaterThan(0);
    for (const c of later) {
      expect([c.a.id, c.b.id]).not.toContain(binned.a.id);
      expect([c.a.id, c.b.id]).not.toContain(binned.b.id);
    }
  });

  it("drops the next collision in line when the host bins one of its ingredients", () => {
    const { session, collisions } = setup({ deck: { wildcards: ["a punt", "your gran"], wikipedia: [] } });
    const ann = join(session, "Ann").playerId;
    session.next();
    session.submitIdea(ann, "nap pods");
    session.next();
    session.collide();
    // Ann's only idea is in the collision on screen and in the one waiting behind it.
    session.hostBin();
    session.collide();
    expect(collisions()).toHaveLength(1);
  });

  it("uses a wildcard when there are fewer than 3 players", () => {
    const { session, collisions } = setup({ deck: { wildcards: ["a punt"], wikipedia: [] } });
    const ann = join(session, "Ann").playerId;
    session.next();
    session.submitIdea(ann, "nap pods");
    session.next();
    session.collide();
    const [shown] = collisions();
    expect([shown.a.source, shown.b.source].sort()).toEqual(["player", "wildcard"]);
  });

  it("can collide an idea with one kept by an earlier group", () => {
    const store = new Store(dir);
    store.addToWall(earlierEntry("old", "Laundry Rave: dance while it spins."));
    const { session, collisions } = setup({ store, rng: () => 0.25 });
    fillRoom(session);
    session.collide();
    const [shown] = collisions();
    const wallSide = [shown.a, shown.b].find((i) => i.source === "wall");
    expect(wallSide?.text).toBe("Laundry Rave");
    expect(wallSide?.authorId).toBeNull();
  });

  it("does nothing when the host collides outside the COLLIDE phase", () => {
    const { session, collisions } = setup();
    join(session, "Ann");
    session.collide();
    expect(collisions()).toEqual([]);
  });
});

describe("AI line", () => {
  function deferredPitch() {
    const calls: Array<{ a: string; b: string; resolve: (line: string | null) => void }> = [];
    const pitch = (_challenge: string, a: string, b: string) =>
      new Promise<string | null>((resolve) => calls.push({ a, b, resolve }));
    return { pitch, calls };
  }

  it("asks for the first line as soon as writing ends, and the next one each time a collision is shown", () => {
    const { pitch, calls } = deferredPitch();
    const { session } = setup({ pitch });
    fillRoom(session);
    expect(calls).toHaveLength(1);
    session.collide();
    expect(calls).toHaveLength(2);
  });

  it("sends the line with the collision when it is ready in time", async () => {
    const { pitch, calls } = deferredPitch();
    const { session, collisions, lines } = setup({ pitch });
    fillRoom(session);
    calls[0].resolve("Nap Van: soup and a snooze.");
    await vi.advanceTimersByTimeAsync(0);
    session.collide();
    expect(collisions()[0].aiLine).toBe("Nap Van: soup and a snooze.");
    expect(lines()).toEqual([]);
  });

  it("shows the collision straight away and sends the line later when it is late", async () => {
    const { pitch, calls } = deferredPitch();
    const { session, collisions, lines } = setup({ pitch });
    fillRoom(session);
    session.collide();
    expect(collisions()[0].aiLine).toBeUndefined();
    calls[0].resolve("Nap Van: soup and a snooze.");
    await vi.advanceTimersByTimeAsync(0);
    expect(lines()).toEqual([{ collisionId: collisions()[0].id, aiLine: "Nap Van: soup and a snooze." }]);
    expect(session.screenState().current?.aiLine).toBe("Nap Van: soup and a snooze.");
  });

  it("shows the collision with no line when none comes back", async () => {
    const { pitch, calls } = deferredPitch();
    const { session, collisions, lines } = setup({ pitch });
    fillRoom(session);
    session.collide();
    calls[0].resolve(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(collisions()[0].aiLine).toBeUndefined();
    expect(lines()).toEqual([]);
  });

  it("ignores a line that arrives after the session was reset", async () => {
    const { pitch, calls } = deferredPitch();
    const { session, lines } = setup({ pitch });
    fillRoom(session);
    session.collide();
    session.reset();
    calls[0].resolve("Nap Van: soup and a snooze.");
    calls[1].resolve("Late: too late.");
    await vi.advanceTimersByTimeAsync(0);
    expect(lines()).toEqual([]);
  });
});

describe("FINAL, REVEAL and DONE", () => {
  /** Shows a collision and has the three players vote on it. */
  function collideAndVote(
    ctx: ReturnType<typeof setup>,
    ids: string[],
    choices: Array<"keep" | "bin">,
  ): Collision {
    ctx.session.collide();
    const shown = ctx.collisions().at(-1)!;
    ids.forEach((id, i) => ctx.session.vote(id, shown.id, choices[i]));
    vi.advanceTimersByTime(10_000);
    return shown;
  }

  it("puts the top three kept collisions to a 15 second vote, then reveals the winner and its authors", () => {
    const ctx = setup();
    const { session } = ctx;
    const ids = fillRoom(session);
    const unanimous = collideAndVote(ctx, ids, ["keep", "keep", "keep"]);
    const split = collideAndVote(ctx, ids, ["keep", "keep", "bin"]);
    collideAndVote(ctx, ids, ["bin", "bin", "bin"]);

    session.jumpToFinal();
    expect(session.phase).toBe("FINAL");
    expect(session.screenState().final?.map((c) => c.id)).toEqual([unanimous.id, split.id]);
    expect(session.screenState().endsAt).toBe(Date.now() + 15_000);

    session.finalVote(ids[0], split.id);
    session.finalVote(ids[1], split.id);
    session.finalVote(ids[2], unanimous.id);
    vi.advanceTimersByTime(15_000);

    expect(session.phase).toBe("REVEAL");
    const [reveal] = ctx.reveals();
    expect(reveal.collision.id).toBe(split.id);
    const expected = [split.a.authorId, split.b.authorId].map((id) => session.nicknameOf(id!));
    expect(reveal.authors).toEqual(expected);
    expect(session.revealPayload()?.collision.id).toBe(split.id);
  });

  it("ignores a final vote for something that isn't a finalist", () => {
    const ctx = setup();
    const ids = fillRoom(ctx.session);
    const kept = collideAndVote(ctx, ids, ["keep", "keep", "keep"]);
    ctx.session.next();
    ctx.session.finalVote(ids[0], "not-a-finalist");
    ctx.session.next();
    expect(ctx.reveals()[0].collision.id).toBe(kept.id);
  });

  it("ends with a take-home link and a saved session", () => {
    const ctx = setup();
    const { session, store } = ctx;
    const ids = fillRoom(session);
    const kept = collideAndVote(ctx, ids, ["keep", "keep", "keep"]);
    session.next();
    session.next();
    expect(session.screenState().takeHomeUrl).toBeUndefined();
    session.next();
    expect(session.phase).toBe("DONE");
    const url = `http://10.0.0.1:3000/s/${session.id}`;
    expect(session.screenState().takeHomeUrl).toBe(url);
    expect(session.phoneState(ids[0]).takeHomeUrl).toBe(url);
    const saved = store.loadSession(session.id);
    expect(saved?.kept.map((c) => c.id)).toEqual([kept.id]);
    expect(saved?.winner?.collision.id).toBe(kept.id);
    expect(saved?.challenge).toBe(session.screenState().challenge);
  });

  it("goes straight to DONE when nothing was kept", () => {
    const { session, reveals } = setup();
    fillRoom(session);
    session.collide();
    session.next();
    expect(session.phase).toBe("DONE");
    expect(reveals()).toEqual([]);
  });

  it("settles a vote that is still open when the host moves on", () => {
    const ctx = setup();
    const ids = fillRoom(ctx.session);
    ctx.session.collide();
    const shown = ctx.collisions()[0];
    ids.forEach((id) => ctx.session.vote(id, shown.id, "keep"));
    ctx.session.jumpToFinal();
    expect(ctx.session.screenState().final?.map((c) => c.id)).toEqual([shown.id]);
  });
});

describe("host controls", () => {
  it("resets to a fresh lobby with a new session id, keeping the phones that are still connected", () => {
    const { session } = setup();
    const ids = fillRoom(session);
    const gone = join(session, "Di");
    session.disconnect(gone.socketId);
    const oldId = session.id;
    session.collide();

    session.reset();
    expect(session.id).not.toBe(oldId);
    expect(session.phase).toBe("LOBBY");
    const screen = session.screenState();
    expect(screen.playerCount).toBe(3);
    expect(screen.ideaCount).toBe(0);
    expect(screen.current).toBeUndefined();
    expect(session.phoneState(ids[0]).myIdeas).toEqual([]);
  });

  it("shows collisions kept by earlier groups on the lobby screen", () => {
    const store = new Store(dir);
    store.addToWall(earlierEntry("old"));
    const { session } = setup({ store });
    expect(session.screenState().wall.map((c) => c.id)).toEqual(["old"]);
    session.next();
    expect(session.screenState().wall).toEqual([]);
  });

  it("loads the seeded players and ideas in demo mode, once", () => {
    const seedPlayers = Array.from({ length: 8 }, (_, p) => ({
      nickname: `Fake ${p + 1}`,
      ideas: Array.from({ length: 5 }, (_, i) => `seed ${p + 1}.${i + 1}`),
    }));
    const { session, collisions } = setup({ seedPlayers });
    session.demo();
    session.demo();
    expect(session.screenState().playerCount).toBe(8);
    expect(session.screenState().ideaCount).toBe(40);
    session.next();
    session.next();
    session.collide();
    expect(collisions()[0].a.text).toMatch(/^seed /);
  });

  it("stops the random wildcards when the host switches them off", () => {
    // A roll of 0.1 would normally mean "use a wildcard".
    const { session, collisions } = setup({ deck: { wildcards: ["a punt"], wikipedia: [] }, rng: () => 0.1 });
    session.setWildcards(false);
    fillRoom(session);
    session.collide();
    const [shown] = collisions();
    expect([shown.a.source, shown.b.source]).toEqual(["player", "player"]);
  });
});

describe("what each client is sent", () => {
  it("sends every phone its own state when the phase changes", () => {
    const { session, sent } = setup();
    const ann = join(session, "Ann").playerId;
    const bo = join(session, "Bo").playerId;
    sent.length = 0;
    session.next();
    const phones = sent.filter((e) => e.type === "state:phone");
    expect(phones.map((e) => e.to).sort()).toEqual([ann, bo].sort());
    expect((phones[0].payload as PhoneState).phase).toBe("WRITE");
    const screens = sent.filter((e) => e.type === "state:screen");
    expect((screens.at(-1)!.payload as ScreenState).phase).toBe("WRITE");
  });

  it("tells the screen the join address", () => {
    const { session } = setup();
    expect(session.screenState().joinUrl).toBe("http://10.0.0.1:3000/phone.html");
  });
});
