// The /workspace namespace over real sockets.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { io as connect, type Socket } from "socket.io-client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { WorkspaceState, WsClientEvents, WsServerEvents } from "@idea-collider/shared/workspace";
import { startApp, type RunningApp } from "../app";

let root: string;
let app: RunningApp;
const sockets: Socket[] = [];

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "ws-sockets-"));
  mkdirSync(path.join(root, "content"));
  app = await startApp({ port: 0, lanHost: "127.0.0.1", dataDir: path.join(root, "data"), contentDir: path.join(root, "content"), pitch: null, placer: null });
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

it("sends a returning user the state when they rejoin, even if they missed it on connecting", async () => {
  const first: Socket<WsServerEvents, WsClientEvents> = connect(`${app.baseUrl}/workspace`, { transports: ["websocket"], forceNew: true });
  sockets.push(first);
  const { userId } = await new Promise<{ userId: string }>((r) => first.on("connect", () => first.emit("ws:join", { name: "Ann" }, r)));
  await new Promise<void>((r) => first.emit("ws:setup", { prompt: "p", axes: ["Cost"] }, () => r()));
  first.disconnect();

  // A page that starts listening only after the connection's first state has gone by.
  const late: Socket<WsServerEvents, WsClientEvents> = connect(`${app.baseUrl}/workspace`, { transports: ["websocket"], forceNew: true });
  sockets.push(late);
  await new Promise<void>((r) => late.on("connect", () => r()));
  await new Promise((r) => setTimeout(r, 100));
  const state = new Promise<WorkspaceState>((r) => late.on("ws:state", r));
  late.emit("ws:join", { name: "Ann", userId }, () => {});
  expect((await state).prompt).toBe("p");
});
