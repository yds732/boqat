// Builds the running server: Express, Socket.IO, the session and the API for
// the take-home page. index.ts adds the client pages on top. Tests start this
// directly on a spare port.

import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import express, { type Express } from "express";
import { Server } from "socket.io";
import { takeHomePath } from "@idea-collider/shared/protocol";
import type { PitchWriter } from "./ai";
import { createProfanityCheck } from "./profanity";
import { Session } from "./session";
import { attachSockets, createOutbox, type ColliderServer } from "./sockets";
import { Store } from "./store";
import { loadChallenges, loadDeck, loadSeedPlayers } from "./wildcards";

export interface AppOptions {
  /** 0 picks any free port. */
  port: number;
  dataDir: string;
  contentDir: string;
  /** Writes the AI line, or null to run without lines. */
  pitch: PitchWriter | null;
  /** The address phones use to reach this laptop. Defaults to its LAN address. */
  lanHost?: string;
}

export interface RunningApp {
  app: Express;
  httpServer: HttpServer;
  io: ColliderServer;
  session: Session;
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

  return { app, httpServer, io, session, port, baseUrl, close };
}
