import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { playerIdea } from "./testing";
import { Store, type WallEntry } from "./store";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "collider-store-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function entry(id: string): WallEntry {
  return {
    id,
    a: playerIdea("ann", "silent disco"),
    b: playerIdea("bo", "laundry room"),
    keep: 3,
    bin: 1,
    kept: true,
    createdAt: 1,
    sessionId: "abc12345",
    challenge: "Make Week 5 less miserable",
  };
}

describe("Store", () => {
  it("starts with an empty wall when nothing has been saved", () => {
    expect(new Store(dir).loadWall()).toEqual([]);
  });

  it("keeps the wall across a restart", () => {
    new Store(dir).addToWall(entry("c1"));
    expect(new Store(dir).loadWall().map((e) => e.id)).toEqual(["c1"]);
  });

  it("replaces a wall entry saved again with the same id", () => {
    const store = new Store(dir);
    store.addToWall(entry("c1"));
    store.addToWall({ ...entry("c1"), aiLine: "Laundry Rave: dance while it spins." });
    const wall = new Store(dir).loadWall();
    expect(wall).toHaveLength(1);
    expect(wall[0].aiLine).toBe("Laundry Rave: dance while it spins.");
  });

  it("removes a wall entry", () => {
    const store = new Store(dir);
    store.addToWall(entry("c1"));
    store.addToWall(entry("c2"));
    store.removeFromWall("c1");
    expect(new Store(dir).loadWall().map((e) => e.id)).toEqual(["c2"]);
  });

  it("treats a damaged wall file as empty instead of crashing", () => {
    writeFileSync(path.join(dir, "wall.json"), "{not json");
    expect(new Store(dir).loadWall()).toEqual([]);
  });

  it("saves a session and loads it back by id", () => {
    const summary = { sessionId: "abc12345", challenge: "Make Week 5 less miserable", kept: [entry("c1")] };
    new Store(dir).saveSession(summary);
    expect(new Store(dir).loadSession("abc12345")).toEqual(summary);
  });

  it("returns nothing for an unknown session or an unsafe id", () => {
    const store = new Store(dir);
    expect(store.loadSession("nope0000")).toBeNull();
    expect(store.loadSession("../wall")).toBeNull();
  });
});
