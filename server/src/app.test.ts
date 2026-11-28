// Runs the real server and drives it only through socket events, the way the
// phone and big-screen pages will.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { io as connect, type Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ClientToServerEvents,
  CollisionPayload,
  PhoneIdeaAck,
  PhoneJoinAck,
  PhoneState,
  RevealPayload,
  ScreenState,
  ServerToClientEvents,
  SessionSummary,
} from "@idea-collider/shared/protocol";
import { startApp, type RunningApp } from "./app";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let root: string;
let running: RunningApp;
let clients: Client[];

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "collider-app-"));
  mkdirSync(path.join(root, "content"));
  writeFileSync(path.join(root, "content", "challenges.json"), JSON.stringify(["Make Week 5 less miserable"]));
  running = await startApp({
    port: 0,
    lanHost: "127.0.0.1",
    dataDir: path.join(root, "data"),
    contentDir: path.join(root, "content"),
    pitch: null,
  });
  clients = [];
});

afterEach(async () => {
  for (const client of clients) client.disconnect();
  await running.close();
  rmSync(root, { recursive: true, force: true });
});

/** Connects a client and records every event it receives. */
async function open(auth?: { playerId: string }) {
  const socket: Client = connect(running.baseUrl, { transports: ["websocket"], forceNew: true, auth });
  clients.push(socket);
  const received: Array<{ event: string; payload: unknown }> = [];
  socket.onAny((event, payload) => received.push({ event, payload }));
  await new Promise<void>((resolve) => socket.on("connect", () => resolve()));
  const last = <T>(event: string) => received.filter((r) => r.event === event).at(-1)?.payload as T | undefined;
  return { socket, received, last };
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function openScreen() {
  const screen = await open();
  screen.socket.emit("screen:hello");
  await until(() => screen.last<ScreenState>("state:screen") !== undefined, "first screen state");
  const phase = () => screen.last<ScreenState>("state:screen")!.phase;
  return { ...screen, phase, state: () => screen.last<ScreenState>("state:screen")! };
}

async function openPhone(nickname: string, auth?: { playerId: string }) {
  const phone = await open(auth);
  const ack = await new Promise<PhoneJoinAck>((resolve) => phone.socket.emit("phone:join", { nickname }, resolve));
  await until(() => phone.last<PhoneState>("state:phone") !== undefined, "first phone state");
  const idea = (text: string) =>
    new Promise<PhoneIdeaAck>((resolve) => phone.socket.emit("phone:idea", { text }, resolve));
  return { ...phone, ack, idea, state: () => phone.last<PhoneState>("state:phone")! };
}

describe("server over sockets", () => {
  it("answers the health check", async () => {
    const res = await fetch(`${running.baseUrl}/health`);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("runs a whole session from LOBBY to DONE", async () => {
    const screen = await openScreen();
    expect(screen.phase()).toBe("LOBBY");
    expect(screen.state().joinUrl).toBe(`${running.baseUrl}/phone.html`);
    expect(screen.state().challenge).toBe("Make Week 5 less miserable");

    const phones = [await openPhone("Ann"), await openPhone("Bo"), await openPhone("Cy")];
    await until(() => screen.state().playerCount === 3, "three players on screen");

    screen.socket.emit("host:next");
    await until(() => phones.every((p) => p.state().phase === "WRITE"), "phones in WRITE");
    for (const [i, phone] of phones.entries()) {
      expect(await phone.idea(`secret idea from ${i}`)).toMatchObject({ ok: true });
    }
    await until(() => screen.state().ideaCount === 3, "three ideas counted");

    // The privacy rule, on the wire: nothing a phone received mentions another phone's idea.
    for (const [i, phone] of phones.entries()) {
      const everything = JSON.stringify(phone.received);
      expect(everything).toContain(`secret idea from ${i}`);
      for (const other of [0, 1, 2].filter((n) => n !== i)) {
        expect(everything).not.toContain(`secret idea from ${other}`);
      }
    }
    expect(JSON.stringify(screen.received)).not.toContain("secret idea");

    screen.socket.emit("host:next");
    await until(() => screen.phase() === "COLLIDE", "COLLIDE");
    screen.socket.emit("host:collide");
    await until(() => phones.every((p) => p.last("collision") !== undefined), "collision on every phone");
    const { collision } = screen.last<CollisionPayload>("collision")!;
    expect(collision.a.authorId).not.toBe(collision.b.authorId);

    for (const phone of phones) phone.socket.emit("phone:vote", { collisionId: collision.id, choice: "keep" });
    await until(
      () => JSON.stringify(screen.last("vote:update")) === JSON.stringify({ collisionId: collision.id, keep: 3, bin: 0 }),
      "three keep votes",
    );

    screen.socket.emit("host:final");
    await until(() => screen.phase() === "FINAL", "FINAL");
    expect(screen.state().final?.map((c) => c.id)).toEqual([collision.id]);
    phones[0].socket.emit("phone:final", { collisionId: collision.id });

    screen.socket.emit("host:next");
    await until(() => screen.phase() === "REVEAL", "REVEAL");
    await until(() => phones[2].last("reveal") !== undefined, "reveal on phones");
    const reveal = screen.last<RevealPayload>("reveal")!;
    expect(reveal.collision.id).toBe(collision.id);
    expect(reveal.authors).toHaveLength(2);
    for (const name of reveal.authors) expect(["Ann", "Bo", "Cy"]).toContain(name);

    screen.socket.emit("host:next");
    await until(() => screen.phase() === "DONE", "DONE");
    const sessionId = phones[0].ack.sessionId;
    expect(screen.state().takeHomeUrl).toBe(`${running.baseUrl}/s/${sessionId}`);
    await until(() => phones[0].state().takeHomeUrl !== undefined, "take-home link on phone");

    const res = await fetch(`${running.baseUrl}/api/sessions/${sessionId}`);
    const summary = (await res.json()) as SessionSummary;
    expect(summary.kept.map((c) => c.id)).toEqual([collision.id]);
    expect(summary.winner?.authors).toEqual(reveal.authors);
  });

  it("answers 404 for a session that doesn't exist", async () => {
    const res = await fetch(`${running.baseUrl}/api/sessions/nope0000`);
    expect(res.status).toBe(404);
  });

  it("ignores host keys from a socket that isn't the big screen", async () => {
    const screen = await openScreen();
    const phone = await openPhone("Ann");
    phone.socket.emit("host:next");
    phone.socket.emit("host:reset");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.phase()).toBe("LOBBY");
    expect(phone.state().phase).toBe("LOBBY");
  });

  it("puts a phone back where it was after it drops and rejoins", async () => {
    const screen = await openScreen();
    const first = await openPhone("Ann");
    screen.socket.emit("host:next");
    await until(() => first.state().phase === "WRITE", "WRITE");
    await first.idea("nap pods");
    first.socket.disconnect();

    const again = await openPhone("Ann");
    expect(again.ack.playerId).toBe(first.ack.playerId);
    expect(again.ack.phase).toBe("WRITE");
    expect(again.state().myIdeas.map((i) => i.text)).toEqual(["nap pods"]);
    expect(screen.state().playerCount).toBe(1);
  });

  it("restores a phone that reconnects with its player id, before it even rejoins", async () => {
    const screen = await openScreen();
    const first = await openPhone("Ann");
    screen.socket.emit("host:next");
    await until(() => first.state().phase === "WRITE", "WRITE");
    await first.idea("nap pods");

    const again = await open({ playerId: first.ack.playerId });
    await until(() => again.last<PhoneState>("state:phone") !== undefined, "state for the returning phone");
    expect(again.last<PhoneState>("state:phone")!.myIdeas.map((i) => i.text)).toEqual(["nap pods"]);
  });

  it("sends the reveal again to a screen that connects late", async () => {
    const screen = await openScreen();
    const phones = [await openPhone("Ann"), await openPhone("Bo"), await openPhone("Cy")];
    screen.socket.emit("host:next");
    await until(() => phones.every((p) => p.state().phase === "WRITE"), "WRITE");
    for (const [i, phone] of phones.entries()) await phone.idea(`idea ${i}`);
    screen.socket.emit("host:next");
    screen.socket.emit("host:collide");
    await until(() => screen.last("collision") !== undefined, "collision");
    screen.socket.emit("host:keep");
    screen.socket.emit("host:final");
    screen.socket.emit("host:next");
    await until(() => screen.phase() === "REVEAL", "REVEAL");

    const late = await openScreen();
    await until(() => late.last("reveal") !== undefined, "reveal for the late screen");
    expect(late.last<RevealPayload>("reveal")!.collision.id).toBe(screen.last<RevealPayload>("reveal")!.collision.id);
  });

  it("keeps the wall after a restart", async () => {
    const screen = await openScreen();
    const phones = [await openPhone("Ann"), await openPhone("Bo"), await openPhone("Cy")];
    screen.socket.emit("host:next");
    await until(() => phones.every((p) => p.state().phase === "WRITE"), "WRITE");
    for (const [i, phone] of phones.entries()) await phone.idea(`idea ${i}`);
    screen.socket.emit("host:next");
    screen.socket.emit("host:collide");
    await until(() => screen.last("collision") !== undefined, "collision");
    screen.socket.emit("host:keep");
    await until(() => screen.state().wall.length === 1, "kept on the wall");
    const keptId = screen.state().wall[0].id;

    for (const client of clients) client.disconnect();
    await running.close();
    running = await startApp({
      port: 0,
      lanHost: "127.0.0.1",
      dataDir: path.join(root, "data"),
      contentDir: path.join(root, "content"),
      pitch: null,
    });
    const after = await openScreen();
    expect(after.phase()).toBe("LOBBY");
    expect(after.state().wall.map((c) => c.id)).toEqual([keptId]);
  });
});
