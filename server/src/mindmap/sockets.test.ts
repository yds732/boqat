// The /mindmap namespace over real sockets.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { io as connect, type Socket } from "socket.io-client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { MindMapState, MmAck, MmClientEvents, MmServerEvents, Presence } from "@idea-collider/shared/mindmap";
import { startApp, type RunningApp } from "../app";

type Client = Socket<MmServerEvents, MmClientEvents>;
let root: string;
let app: RunningApp;
const sockets: Socket[] = [];

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "mm-sockets-"));
  mkdirSync(path.join(root, "content"));
  app = await startApp({ port: 0, lanHost: "127.0.0.1", dataDir: path.join(root, "data"), contentDir: path.join(root, "content"), pitch: null, placer: null });
  app.workspace.setup("Week 5", ["Fun"]);
  const user = app.workspace.join("Ann");
  app.workspace.add(user.userId, "Laundry Rave", "Dance while it spins");
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

async function client(name: string): Promise<{ c: Client; first: MindMapState }> {
  const c: Client = connect(`${app.baseUrl}/mindmap`, { transports: ["websocket"], forceNew: true });
  sockets.push(c);
  await new Promise<void>((r) => c.on("connect", () => r()));
  const first = new Promise<MindMapState>((r) => c.once("mm:state", r));
  c.emit("mm:hello", { userId: `${name}-id`, name });
  return { c, first: await first };
}

const call = <T extends unknown[]>(c: Client, event: keyof MmClientEvents, ...args: T) =>
  new Promise<MmAck>((r) => (c.emit as (...a: unknown[]) => void)(event, ...args, r));

it("builds a map from a kept idea and broadcasts it", async () => {
  const { c, first } = await client("Ann");
  const ideaId = first.workspace.ideas[0].id;
  expect(await call(c, "mm:vote", { ideaId, vote: 1 })).toEqual({ ok: true });
  expect(await call(c, "mm:build")).toEqual({ ok: true });
  await app.mindMap.settled();
  expect(app.mindMap.state().cards[0]).toMatchObject({ title: "Laundry Rave", sourceIds: [ideaId] });
  expect(app.mindMap.state().votes[ideaId]).toEqual({ "Ann-id": 1 });
});

it("refuses changes before saying hello", async () => {
  const c: Client = connect(`${app.baseUrl}/mindmap`, { transports: ["websocket"], forceNew: true });
  sockets.push(c);
  await new Promise<void>((r) => c.on("connect", () => r()));
  expect(await call(c, "mm:build")).toEqual({ ok: false, error: "Open the page again to join." });
});

it("shares who has which card selected, and forgets them when they leave", async () => {
  const { c: ann } = await client("Ann");
  const { c: bo } = await client("Bo");
  const seen = new Promise<Presence>((r) => bo.on("mm:presence", (p) => Object.values(p).some((x) => x.cardId === "card-1") && r(p)));
  ann.emit("mm:select", { cardId: "card-1" });
  expect(Object.values(await seen)).toContainEqual({ name: "Ann", cardId: "card-1" });
  const gone = new Promise<Presence>((r) => bo.on("mm:presence", (p) => !Object.values(p).some((x) => x.name === "Ann") && r(p)));
  ann.disconnect();
  expect(Object.values(await gone).map((x) => x.name)).toEqual(["Bo"]);
});

it("follows the workspace: a new prompt clears the map", async () => {
  const { c, first } = await client("Ann");
  await call(c, "mm:mark", { ideaId: first.workspace.ideas[0].id, mark: "keep" });
  app.workspace.setup("Another project", ["Cost"]);
  expect(app.mindMap.state().marks[first.workspace.ideas[0].id]?.override ?? null).toBeNull();
});
