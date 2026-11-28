// Runs PhoneClient against a real Socket.IO server that plays the game's side
// of the contract, to check joining and the silent rejoin after a dropped
// connection.

import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import type { ClientToServerEvents, Idea, Phase, PhoneState, ServerToClientEvents } from "@idea-collider/shared/protocol";
import { PhoneClient, type PhoneSocket } from "./client";
import { SAVE_KEY, keptKey } from "./logic";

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

/** A tiny stand-in for the game server: players are matched by the handshake's playerId. */
class FakeGame {
  readonly http: HttpServer = createServer();
  readonly io = new Server<ClientToServerEvents, ServerToClientEvents>(this.http);
  sessionId = "s1";
  phase: Phase = "LOBBY";
  players = new Map<string, { nickname: string; ideas: Idea[] }>();
  joins: { nickname: string; authPlayerId?: string }[] = [];
  private nextId = 1;

  constructor() {
    this.io.on("connection", (socket) => {
      let playerId: string | null = null;
      socket.on("phone:join", ({ nickname }, ack) => {
        const auth = socket.handshake.auth as { playerId?: string };
        this.joins.push({ nickname, authPlayerId: auth.playerId });
        const known = auth.playerId && this.players.has(auth.playerId);
        playerId = known ? auth.playerId! : `p${this.nextId++}`;
        if (!known) this.players.set(playerId, { nickname, ideas: [] });
        socket.data.playerId = playerId;
        ack({ playerId, sessionId: this.sessionId, phase: this.phase });
        socket.emit("state:phone", this.stateFor(playerId));
      });
      socket.on("phone:idea", ({ text }, ack) => {
        const p = playerId ? this.players.get(playerId) : undefined;
        if (!p) return ack({ ok: false, error: "Join first." });
        const idea: Idea = { id: `i${this.nextId++}`, text, authorId: playerId, source: "player", createdAt: Date.now() };
        p.ideas.push(idea);
        ack({ ok: true, ideaId: idea.id });
        socket.emit("state:phone", this.stateFor(playerId!));
      });
    });
  }

  stateFor(playerId: string): PhoneState {
    return { phase: this.phase, challenge: "Make Week 5 less miserable", endsAt: null, myIdeas: this.players.get(playerId)?.ideas ?? [] };
  }

  broadcast() {
    for (const s of this.io.sockets.sockets.values()) {
      if (s.data.playerId) s.emit("state:phone", this.stateFor(s.data.playerId as string));
    }
  }

  async listen(): Promise<number> {
    await new Promise<void>((r) => this.http.listen(0, "127.0.0.1", () => r()));
    return (this.http.address() as AddressInfo).port;
  }

  async close() {
    await new Promise<void>((r) => this.io.close(() => r()));
  }
}

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

let game: FakeGame;
let port: number;
let sockets: PhoneSocket[] = [];

function phone(storage: Storage) {
  const socket: PhoneSocket = connect(`http://127.0.0.1:${port}`, {
    autoConnect: false,
    reconnectionDelay: 20,
    reconnectionDelayMax: 50,
    transports: ["websocket"],
  });
  const client = new PhoneClient(socket, storage);
  socket.auth = (cb) => cb(client.handshakeAuth());
  socket.connect();
  sockets.push(socket);
  return { socket, client, snap: () => client.getSnapshot() };
}

beforeEach(async () => {
  game = new FakeGame();
  port = await game.listen();
});

afterEach(async () => {
  for (const s of sockets) s.disconnect();
  sockets = [];
  await game.close();
});

describe("PhoneClient", () => {
  it("rejects a bad nickname without asking the server", async () => {
    const p = phone(new MemoryStorage());
    await waitFor(() => p.snap().status === "online");
    expect(await p.client.join("   ")).not.toBeNull();
    expect(await p.client.join("x".repeat(17))).not.toBeNull();
    expect(game.joins).toHaveLength(0);
  });

  it("joins, saves its identity and shows its own ideas", async () => {
    const storage = new MemoryStorage();
    const p = phone(storage);
    await waitFor(() => p.snap().status === "online");
    expect(await p.client.join("  Sam  ")).toBeNull();
    expect(game.joins[0]).toEqual({ nickname: "Sam", authPlayerId: undefined });
    expect(p.snap().identity).toMatchObject({ nickname: "Sam", playerId: "p1", sessionId: "s1" });
    expect(JSON.parse(storage.getItem(SAVE_KEY)!).identity.playerId).toBe("p1");

    game.phase = "WRITE";
    game.broadcast();
    await waitFor(() => p.snap().state?.phase === "WRITE");
    expect(await p.client.submitIdea("silent disco")).toBeNull();
    await waitFor(() => p.snap().state?.myIdeas.length === 1);
    expect(p.snap().state?.myIdeas[0].text).toBe("silent disco");
    expect(p.snap().pending).toHaveLength(0);
  });

  it("rejoins silently as the same player after the connection drops", async () => {
    const p = phone(new MemoryStorage());
    await waitFor(() => p.snap().status === "online");
    await p.client.join("Sam");
    game.phase = "WRITE";
    game.broadcast();
    await waitFor(() => p.snap().state?.phase === "WRITE");
    await p.client.submitIdea("laundry room");
    await waitFor(() => p.snap().state?.myIdeas.length === 1);

    // Drop the transport, as when Wi-Fi goes away.
    for (const s of game.io.sockets.sockets.values()) s.conn.close();
    await waitFor(() => p.snap().status !== "online");
    expect(p.snap().state?.phase).toBe("WRITE"); // the screen stays where it was

    await waitFor(() => p.snap().status === "online" && game.joins.length === 2);
    expect(game.joins[1]).toEqual({ nickname: "Sam", authPlayerId: "p1" });
    expect(p.snap().identity?.playerId).toBe("p1");
    expect(game.players.size).toBe(1);
    expect(p.snap().state?.myIdeas.map((i) => i.text)).toEqual(["laundry room"]);
  });

  it("reconnects even when the server closes the connection on purpose", async () => {
    const p = phone(new MemoryStorage());
    await waitFor(() => p.snap().status === "online");
    await p.client.join("Sam");
    for (const s of game.io.sockets.sockets.values()) s.disconnect(true);
    await waitFor(() => p.snap().status !== "online");
    await waitFor(() => p.snap().status === "online" && game.joins.length === 2, 5000);
    expect(p.snap().identity?.playerId).toBe("p1");
  });

  it("picks up where it left off after a page reload, votes included", async () => {
    const storage = new MemoryStorage();
    const first = phone(storage);
    await waitFor(() => first.snap().status === "online");
    await first.client.join("Sam");
    game.phase = "COLLIDE";
    game.broadcast();
    await waitFor(() => first.snap().state?.phase === "COLLIDE");
    first.client.vote("c1", "keep");
    first.socket.disconnect();

    const second = phone(storage);
    expect(second.snap().identity?.nickname).toBe("Sam");
    expect(second.snap().votes).toEqual({ c1: "keep" });
    await waitFor(() => second.snap().status === "online" && second.snap().state?.phase === "COLLIDE");
    expect(game.joins.at(-1)).toEqual({ nickname: "Sam", authPlayerId: "p1" });
    expect(second.snap().votes).toEqual({ c1: "keep" });
  });

  it("starts clean when the server is on a new session", async () => {
    const storage = new MemoryStorage();
    const first = phone(storage);
    await waitFor(() => first.snap().status === "online");
    await first.client.join("Sam");
    game.phase = "COLLIDE";
    game.broadcast();
    await waitFor(() => first.snap().state?.phase === "COLLIDE");
    first.client.vote("c1", "bin");
    first.socket.disconnect();

    game.sessionId = "s2";
    game.phase = "LOBBY";
    const second = phone(storage);
    await waitFor(() => second.snap().status === "online" && second.snap().identity?.sessionId === "s2");
    expect(second.snap().votes).toEqual({});
    expect(second.snap().state?.phase).toBe("LOBBY");
  });

  it("clears the round's votes and reveal when the host resets", async () => {
    const p = phone(new MemoryStorage());
    await waitFor(() => p.snap().status === "online");
    await p.client.join("Sam");
    game.phase = "COLLIDE";
    game.broadcast();
    await waitFor(() => p.snap().state?.phase === "COLLIDE");
    p.client.vote("c1", "keep");
    expect(p.snap().votes).toEqual({ c1: "keep" });
    game.phase = "LOBBY";
    game.broadcast();
    await waitFor(() => p.snap().state?.phase === "LOBBY");
    expect(p.snap().votes).toEqual({});
  });

  it("records kept collisions and the winner for the take-home page", async () => {
    const storage = new MemoryStorage();
    const p = phone(storage);
    await waitFor(() => p.snap().status === "online");
    await p.client.join("Sam");
    const mk = (id: string, kept?: boolean) => ({
      id,
      a: { id: `${id}a`, text: "a punt", authorId: "p1", source: "player" as const, createdAt: 1 },
      b: { id: `${id}b`, text: "3am", authorId: null, source: "wildcard" as const, createdAt: 1 },
      keep: 2,
      bin: 0,
      kept,
      createdAt: 1,
    });
    const s = [...game.io.sockets.sockets.values()][0];
    s.emit("state:phone", { phase: "COLLIDE", challenge: "C", endsAt: null, myIdeas: [], current: mk("c1") });
    s.emit("collision:line", { collisionId: "c1", aiLine: "Punt Party: toast at dawn." });
    s.emit("state:phone", { phase: "COLLIDE", challenge: "C", endsAt: null, myIdeas: [], current: mk("c1", true) });
    s.emit("state:phone", { phase: "COLLIDE", challenge: "C", endsAt: null, myIdeas: [], current: mk("c2", true) });
    s.emit("collision:line", { collisionId: "c2", aiLine: "Late line." });
    s.emit("state:phone", { phase: "COLLIDE", challenge: "C", endsAt: null, myIdeas: [], current: mk("c3", false) });
    s.emit("state:phone", { phase: "REVEAL", challenge: "C", endsAt: null, myIdeas: [] });
    s.emit("reveal", { collision: mk("c1", true), authors: ["Sam", "Alex"] });
    await waitFor(() => p.snap().reveal !== null);
    expect(p.snap().reveal?.collision.aiLine).toBe("Punt Party: toast at dawn.");
    const log = JSON.parse(storage.getItem(keptKey("s1"))!);
    expect(log.collisions.map((c: { id: string; aiLine?: string }) => [c.id, c.aiLine])).toEqual([
      ["c1", "Punt Party: toast at dawn."],
      ["c2", "Late line."],
    ]);
    expect(log.winnerId).toBe("c1");
    expect(log.challenge).toBe("C");

    // A host reset starts the take-home list again, even if this page missed the
    // reset itself (it was closed and reopened).
    s.emit("state:phone", { phase: "LOBBY", challenge: "C", endsAt: null, myIdeas: [] });
    await waitFor(() => p.snap().state?.phase === "LOBBY");
    expect(JSON.parse(storage.getItem(keptKey("s1"))!).collisions).toEqual([]);

    s.emit("state:phone", { phase: "FINAL", challenge: "C", endsAt: null, myIdeas: [], final: [mk("c5", true)] });
    await waitFor(() => p.snap().state?.phase === "FINAL");
    expect(JSON.parse(storage.getItem(keptKey("s1"))!).collisions).toHaveLength(1);
    p.socket.disconnect();
    const reopened = phone(storage);
    await waitFor(() => reopened.snap().status === "online");
    expect(reopened.snap().state?.phase).toBe("LOBBY"); // the fake game is back in LOBBY
    expect(JSON.parse(storage.getItem(keptKey("s1"))!).collisions).toEqual([]);
  });
});
