// Builds the running server: Express, Socket.IO, the session and the API for
// the take-home page. index.ts adds the client pages on top. Tests start this
// directly on a spare port.

import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import express, { type Express } from "express";
import { Server } from "socket.io";
import { takeHomePath } from "@idea-collider/shared/protocol";
import type { PitchWriter } from "./ai";
import { createProfanityCheck } from "./profanity";
import { Session } from "./session";
import { attachSockets, createOutbox, type ColliderServer } from "./sockets";
import { Store } from "./store";
import { loadChallenges, loadDeck, loadSeedPlayers } from "./wildcards";
import type { Placer } from "./workspace/placer";
import type { Blender } from "./workspace/blender";
import { attachWorkspace, type WorkspaceNamespace } from "./workspace/sockets";
import { Workspace } from "./workspace/workspace";
import { attachWrapUp, type WrapUpNamespace } from "./summary/sockets";
import { WrapUp } from "./summary/wrapup";
import type { WrapUpWriter } from "./summary/writer";
import { MindMap } from "./mindmap/mindmap";
import { attachMindMap, type MindMapNamespace } from "./mindmap/sockets";
import type { StarterWriter } from "./mindmap/starter";

export interface AppOptions {
  /** 0 picks any free port. */
  port: number;
  dataDir: string;
  contentDir: string;
  /** Writes the AI line, or null to run without lines. */
  pitch: PitchWriter | null;
  /** The address phones use to reach this laptop. Defaults to its LAN address. */
  lanHost?: string;
  /** Places ideas in the workspace, or null for estimated positions. */
  placer?: Placer | null;
  /** Writes the wrap-up's summary and next steps, or null to use the template. */
  wrapUpWriter?: WrapUpWriter | null;
  /** Suggests the starter map, or null to use the template. */
  starterWriter?: StarterWriter | null;
  /** Writes blended ideas and README wrap-ups, or null for plain text. */
  blender?: Blender | null;
}

export interface RunningApp {
  app: Express;
  httpServer: HttpServer;
  io: ColliderServer;
  session: Session;
  workspace: Workspace;
  wrapUp: WrapUp;
  mindMap: MindMap;
  port: number;
  /** For example http://192.168.1.20:3000 */
  baseUrl: string;
  close(): Promise<void>;
}

/** The laptop's address on the local network, for the QR code. */
export function lanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "localhost";
}

export async function startApp(opts: AppOptions): Promise<RunningApp> {
  const app = express();
  const httpServer = createServer(app);
  // Short heartbeats, so a phone that drops off Wi-Fi is noticed within seconds.
  const io: ColliderServer = new Server(httpServer, { pingInterval: 10_000, pingTimeout: 8_000 });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(opts.port, "0.0.0.0", () => resolve());
  });
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://${opts.lanHost ?? lanAddress()}:${port}`;

  const store = new Store(opts.dataDir);
  const session = new Session({
    out: createOutbox(io),
    store,
    deck: loadDeck(opts.contentDir, opts.dataDir),
    challenges: loadChallenges(opts.contentDir),
    seedPlayers: loadSeedPlayers(opts.contentDir),
    isProfane: createProfanityCheck(),
    pitch: opts.pitch,
    joinUrl: `${baseUrl}/phone.html`,
    takeHomeUrl: (sessionId) => `${baseUrl}${takeHomePath(sessionId)}`,
  });
  attachSockets(io, session);

  const workspaceNsp: WorkspaceNamespace = io.of("/workspace");
  let wrapUp: WrapUp | undefined;
  let mindMap: MindMap | undefined;
  const workspace = new Workspace({
    placer: opts.placer ?? null,
    blender: opts.blender ?? null,
    isProfane: createProfanityCheck(),
    onChange: (state) => {
      workspaceNsp.emit("ws:state", state);
      mindMap?.sync();
      wrapUp?.sync();
    },
    file: path.join(opts.dataDir, "workspace.json"),
  });
  attachWorkspace(workspaceNsp, workspace);

  // The Map stage between the 3D space and the wrap-up (inside the 3D page, workspace.html#map).
  const mindMapNsp: MindMapNamespace = io.of("/mindmap");
  mindMap = new MindMap({
    workspace: () => workspace.state(),
    writer: opts.starterWriter ?? null,
    onChange: (state) => {
      mindMapNsp.emit("mm:state", state);
      wrapUp?.sync();
    },
    file: path.join(opts.dataDir, "mindmap.json"),
  });
  attachMindMap(mindMapNsp, mindMap);

  // The wrap-up at the end of an Idea Space session (/wrapup.html).
  const wrapUpNsp: WrapUpNamespace = io.of("/wrapup");
  wrapUp = new WrapUp({
    workspace: () => workspace.state(),
    map: () => mindMap!.state(),
    writer: opts.wrapUpWriter ?? null,
    onChange: (state) => wrapUpNsp.emit("wu:state", state),
    file: path.join(opts.dataDir, "wrapup.json"),
  });
  attachWrapUp(wrapUpNsp, app, wrapUp);

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Data for the take-home page: the live session, or one saved earlier.
  app.get("/api/sessions/:id", (req, res) => {
    const id = req.params.id;
    const summary = id === session.id ? session.summary() : store.loadSession(id);
    if (!summary) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.json(summary);
  });

  const close = () =>
    new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });

  return { app, httpServer, io, session, workspace, wrapUp, mindMap, port, baseUrl, close };
}
