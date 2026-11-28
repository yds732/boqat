// Runs the phone's connection code (PhoneClient) against the real game server
// from server/src, driving the host side over sockets like the big screen does.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { io as connect, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ScreenState, ServerToClientEvents, VoteUpdatePayload } from "@idea-collider/shared/protocol";
import { startApp, type RunningApp } from "../../../server/src/app";
import { PhoneClient, type PhoneSocket } from "./client";
import { keptKey } from "./logic";
import { loadTakeHome } from "./takeHomeData";

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

async function waitFor(check: () => boolean, what: string, ms = 4000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

let root: string;
let app: RunningApp;
let sockets: Socket[] = [];
let screen: Socket<ServerToClientEvents, ClientToServerEvents>;
let screenState: ScreenState | null = null;
/** The latest vote:update the big screen saw. */
let tally: VoteUpdatePayload | null = null;

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "collider-phone-"));
  mkdirSync(path.join(root, "content"));
  writeFileSync(path.join(root, "content", "challenges.json"), JSON.stringify(["Make Week 5 less miserable"]));
  writeFileSync(path.join(root, "content", "wildcards.json"), JSON.stringify(["a punt", "your gran", "3am", "the UL"]));
  app = await startApp({ port: 0, lanHost: "127.0.0.1", dataDir: path.join(root, "data"), contentDir: path.join(root, "content"), pitch: null });
  screen = connect(app.baseUrl, { transports: ["websocket"], forceNew: true });
  sockets.push(screen);
  screen.on("state:screen", (s) => (screenState = s));
  screen.on("vote:update", (v) => (tally = v));
  await new Promise<void>((r) => screen.on("connect", () => r()));
  screen.emit("screen:hello");
  await waitFor(() => screenState !== null, "the screen state");
});

afterEach(async () => {
  for (const s of sockets) s.disconnect();
  sockets = [];
  screenState = null;
  tally = null;
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

function phone(storage: Storage = new MemoryStorage()) {
  const socket: PhoneSocket = connect(app.baseUrl, {
    autoConnect: false,
    forceNew: true,
    reconnectionDelay: 20,
    reconnectionDelayMax: 50,
    transports: ["websocket"],
  });
  const client = new PhoneClient(socket, storage);
  socket.auth = (cb) => cb(client.handshakeAuth());
  socket.connect();
  sockets.push(socket);
  return { socket, client, storage, snap: () => client.getSnapshot() };
}

async function joined(nickname: string, storage?: Storage) {
  const p = phone(storage);
  await waitFor(() => p.snap().status === "online", `${nickname} to connect`);
  expect(await p.client.join(nickname)).toBeNull();
  await waitFor(() => p.snap().state !== null, `${nickname}'s state`);
  return p;
}

/** Drops every server-side connection belonging to this phone, as when Wi-Fi goes. */
function dropWifi(p: ReturnType<typeof phone>) {
  const id = p.socket.id;
  for (const s of app.io.sockets.sockets.values()) if (s.id === id) s.conn.close();
}

const phaseIs = (p: ReturnType<typeof phone>, phase: string) => () => p.snap().state?.phase === phase;

describe("phone against the real server", () => {
  it("plays a whole session: join, write, vote, final, reveal, take-home", async () => {
    const sam = await joined("Sam");
    const alex = await joined("Alex");
    const jo = await joined("Jo");
    expect(screenState?.playerCount).toBe(3);

    screen.emit("host:next");
    await waitFor(phaseIs(sam, "WRITE"), "WRITE");
    expect(sam.snap().state?.endsAt).not.toBeNull();
    for (const [p, ideas] of [
      [sam, ["silent disco", "free toast"]],
      [alex, ["laundry room", "nap pods"]],
      [jo, ["punt picnic", "swap shop"]],
    ] as const) {
      expect(await p.client.submitIdea(ideas[0])).toBeNull();
      expect(await p.client.submitIdea(ideas[1])).not.toBeNull(); // the 3 s limit
      await waitFor(() => p.snap().state?.myIdeas.length === 1, "the idea to come back");
    }
    // Nobody's phone ever holds anyone else's ideas while writing.
    expect(sam.snap().state?.myIdeas.map((i) => i.text)).toEqual(["silent disco"]);
    expect(alex.snap().state?.myIdeas.map((i) => i.text)).toEqual(["laundry room"]);

    screen.emit("host:next");
    await waitFor(phaseIs(sam, "COLLIDE"), "COLLIDE");
    screen.emit("host:collide");
    await waitFor(() => !!sam.snap().state?.current, "the first collision");
    const first = sam.snap().state!.current!;
    expect(sam.snap().state?.endsAt).not.toBeNull(); // the vote is open
    sam.client.vote(first.id, "keep");
    alex.client.vote(first.id, "keep");
    alex.client.vote(first.id, "bin"); // a second tap does nothing
    await waitFor(() => tally?.keep === 2, "two keep votes");
    await new Promise((r) => setTimeout(r, 100));
    expect(tally).toEqual({ collisionId: first.id, keep: 2, bin: 0 });
    screen.emit("host:keep");
    await waitFor(() => sam.snap().state?.current?.kept === true, "the collision to be kept");
    expect(sam.snap().state?.endsAt).toBeNull(); // voting closed

    screen.emit("host:collide");
    await waitFor(() => !!sam.snap().state?.current && sam.snap().state!.current!.id !== first.id, "the second collision");
    screen.emit("host:keep");
    await waitFor(() => sam.snap().state?.current?.kept === true, "the second keep");

    screen.emit("host:next");
    await waitFor(phaseIs(sam, "FINAL"), "FINAL");
    const finalists = sam.snap().state!.final!;
    expect(finalists).toHaveLength(2);
    for (const p of [sam, alex, jo]) p.client.pickFinal(finalists[0].id);
    sam.client.pickFinal(finalists[1].id); // locked after the first pick
    expect(sam.snap().finalPick).toBe(finalists[0].id);

    screen.emit("host:next");
    await waitFor(() => sam.snap().reveal !== null && phaseIs(sam, "REVEAL")(), "the reveal");
    expect(sam.snap().reveal?.collision.id).toBe(finalists[0].id);
    const authorIds = [finalists[0].a.authorId, finalists[0].b.authorId];
    const nicknames = [sam, alex, jo].filter((p) => authorIds.includes(p.snap().identity!.playerId)).map((p) => p.snap().identity!.nickname);
    expect(sam.snap().reveal?.authors.sort()).toEqual(nicknames.sort());

    screen.emit("host:next");
    await waitFor(phaseIs(sam, "DONE"), "DONE");
    expect(sam.snap().state?.takeHomeUrl).toBe(`${app.baseUrl}/s/${app.session.id}`);
    expect(sam.snap().identity?.sessionId).toBe(app.session.id);

    // The take-home page reads the server's summary and saves it on the phone.
    const fromServer = await loadTakeHome(app.session.id, sam.storage, fetch, app.baseUrl);
    expect(fromServer.source).toBe("server");
    expect(fromServer.log.collisions).toHaveLength(2);
    expect(fromServer.log.winnerId).toBe(finalists[0].id);
    expect(fromServer.log.authors.sort()).toEqual(nicknames.sort());

    // With the server gone it falls back to the copy on the phone.
    await app.close();
    const offline = await loadTakeHome(app.session.id, sam.storage, fetch, app.baseUrl);
    expect(offline.source).toBe("phone");
    expect(offline.log.collisions.map((c) => c.id)).toEqual(fromServer.log.collisions.map((c) => c.id));
  }, 20_000);

  it("gets a phone back to where it was after Wi-Fi drops mid-write", async () => {
    const sam = await joined("Sam");
    await joined("Alex");
    screen.emit("host:next");
    await waitFor(phaseIs(sam, "WRITE"), "WRITE");
    await sam.client.submitIdea("silent disco");
    await waitFor(() => sam.snap().state?.myIdeas.length === 1, "the idea");
    const playerId = sam.snap().identity!.playerId;

    dropWifi(sam);
    await waitFor(() => sam.snap().status !== "online", "the drop to be noticed");
    expect(sam.snap().state?.phase).toBe("WRITE"); // the screen stays put
    await waitFor(() => sam.snap().status === "online", "the rejoin");

    expect(sam.snap().identity?.playerId).toBe(playerId);
    expect(sam.snap().state?.myIdeas.map((i) => i.text)).toEqual(["silent disco"]);
    expect(screenState?.playerCount).toBe(2);
    await new Promise((r) => setTimeout(r, 3000)); // past the 3 s idea limit
    expect(await sam.client.submitIdea("free toast")).toBeNull();
  }, 15_000);

  it("keeps a vote after a host reset followed by a Wi-Fi drop", async () => {
    const sam = await joined("Sam");
    await joined("Alex");
    const oldSession = sam.snap().identity!.sessionId;

    screen.emit("host:reset");
    await waitFor(() => app.session.id !== oldSession, "a new session");
    screen.emit("host:next");
    await waitFor(phaseIs(sam, "WRITE"), "WRITE");
    await sam.client.submitIdea("silent disco");
    screen.emit("host:next");
    await waitFor(phaseIs(sam, "COLLIDE"), "COLLIDE");
    screen.emit("host:collide");
    await waitFor(() => !!sam.snap().state?.current, "a collision");
    const c = sam.snap().state!.current!;
    sam.client.vote(c.id, "keep");
    await waitFor(() => tally?.keep === 1, "the vote");

    dropWifi(sam);
    await waitFor(() => sam.snap().status !== "online", "the drop");
    await waitFor(() => sam.snap().status === "online", "the rejoin");
    expect(sam.snap().identity?.sessionId).toBe(app.session.id);
    expect(sam.snap().votes[c.id]).toBe("keep"); // still shows as voted
    sam.client.vote(c.id, "bin"); // and can't vote twice
    await new Promise((r) => setTimeout(r, 100));
    expect(tally).toEqual({ collisionId: c.id, keep: 1, bin: 0 });
  }, 15_000);

  it("rejoins after a page reload using the saved player", async () => {
    const storage = new MemoryStorage();
    const first = await joined("Sam", storage);
    const playerId = first.snap().identity!.playerId;
    first.socket.disconnect();

    const reloaded = phone(storage);
    await waitFor(() => reloaded.snap().status === "online" && reloaded.snap().state !== null, "the reloaded phone");
    expect(reloaded.snap().identity?.playerId).toBe(playerId);
    expect(screenState?.playerCount).toBe(1);
    expect(JSON.parse(storage.getItem(keptKey(app.session.id)) ?? "{}").collisions ?? []).toEqual([]); // nothing kept yet
  });
});
