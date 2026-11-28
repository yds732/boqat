import { describe, expect, it } from "vitest";
import type { Collision, Idea, ScreenState } from "@idea-collider/shared/protocol";
import { initialModel, reduce } from "./state";

const idea = (id: string, text: string, authorId: string | null = id): Idea => ({
  id,
  text,
  authorId,
  source: "player",
  createdAt: 0,
});

const collision = (id: string, extra: Partial<Collision> = {}): Collision => ({
  id,
  a: idea(`${id}a`, "silent disco"),
  b: idea(`${id}b`, "laundry room"),
  keep: 0,
  bin: 0,
  createdAt: 0,
  ...extra,
});

const screen = (extra: Partial<ScreenState> = {}): ScreenState => ({
  phase: "COLLIDE",
  challenge: "Make Week 5 less miserable",
  endsAt: null,
  playerCount: 3,
  ideaCount: 9,
  wall: [],
  joinUrl: "http://10.0.0.2:3000/phone.html",
  ...extra,
});

describe("screen reducer", () => {
  it("tracks the connection", () => {
    const m = reduce(initialModel, { type: "connected" });
    expect(m.connected).toBe(true);
    expect(reduce(m, { type: "disconnected" }).connected).toBe(false);
  });

  it("stores the server state and takes its current collision", () => {
    const m = reduce(initialModel, { type: "state", state: screen({ current: collision("c1") }) });
    expect(m.server?.phase).toBe("COLLIDE");
    expect(m.current?.id).toBe("c1");
  });

  it("a collision event becomes the current collision", () => {
    const m = reduce(initialModel, { type: "collision", collision: collision("c1") });
    expect(m.current?.id).toBe("c1");
  });

  it("attaches an AI line only to the matching collision", () => {
    let m = reduce(initialModel, { type: "collision", collision: collision("c1") });
    m = reduce(m, { type: "line", collisionId: "other", aiLine: "Nope: wrong one." });
    expect(m.current?.aiLine).toBeUndefined();
    m = reduce(m, { type: "line", collisionId: "c1", aiLine: "Laundry Rave: dance while it spins." });
    expect(m.current?.aiLine).toBe("Laundry Rave: dance while it spins.");
  });

  it("applies an AI line that arrives before its collision", () => {
    let m = reduce(initialModel, { type: "line", collisionId: "c2", aiLine: "Early: bird." });
    m = reduce(m, { type: "collision", collision: collision("c2") });
    expect(m.current?.aiLine).toBe("Early: bird.");
  });

  it("keeps a known AI line when a later state snapshot lacks it", () => {
    let m = reduce(initialModel, { type: "collision", collision: collision("c1") });
    m = reduce(m, { type: "line", collisionId: "c1", aiLine: "Kept: line." });
    m = reduce(m, { type: "state", state: screen({ current: collision("c1", { keep: 2 }) }) });
    expect(m.current?.aiLine).toBe("Kept: line.");
    expect(m.current?.keep).toBe(2);
  });

  it("updates vote counts only for the matching collision", () => {
    let m = reduce(initialModel, { type: "collision", collision: collision("c1") });
    m = reduce(m, { type: "vote", collisionId: "stale", keep: 9, bin: 9 });
    expect(m.current?.keep).toBe(0);
    m = reduce(m, { type: "vote", collisionId: "c1", keep: 3, bin: 1 });
    expect(m.current).toMatchObject({ keep: 3, bin: 1 });
  });

  it("stores the reveal and clears it when the session goes back to LOBBY", () => {
    let m = reduce(initialModel, { type: "reveal", reveal: { collision: collision("c1"), authors: ["Ana", "Ben"] } });
    expect(m.reveal?.authors).toEqual(["Ana", "Ben"]);
    m = reduce(m, { type: "state", state: screen({ phase: "LOBBY" }) });
    expect(m.reveal).toBeNull();
    expect(m.current).toBeNull();
  });
});
