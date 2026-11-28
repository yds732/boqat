// Entry point: Express serves the client, Socket.IO carries the events in
// shared/protocol.ts. In dev, Vite runs inside this server, so one port
// serves everything. Owner: Agent A (after Agent 0's skeleton).

import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@idea-collider/shared/protocol";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const clientDir = path.join(rootDir, "client");

try {
  process.loadEnvFile(path.join(rootDir, ".env"));
} catch {
  // No .env file: fine, the AI line is optional.
}

const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === "production";

/** The laptop's address on the local network, for the QR code. */
export function lanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "localhost";
}

const app = express();
const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});
app.get("/", (_req, res) => res.redirect("/screen.html"));
app.get("/screen", (_req, res) => res.redirect("/screen.html"));
app.get("/phone", (_req, res) => res.redirect("/phone.html"));

if (isProd) {
  app.use(express.static(path.join(clientDir, "dist")));
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: clientDir,
    configFile: path.join(clientDir, "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "mpa",
  });
  app.use(vite.middlewares);
}

io.on("connection", (socket) => {
  console.log(`socket connected: ${socket.id}`);
  socket.on("disconnect", () => console.log(`socket disconnected: ${socket.id}`));
});

httpServer.listen(PORT, "0.0.0.0", () => {
  const lan = lanAddress();
  console.log(`Idea Collider ${isProd ? "(production)" : "(dev)"}`);
  console.log(`  Big screen: http://localhost:${PORT}/screen.html`);
  console.log(`  Phones:     http://${lan}:${PORT}/phone.html`);
});
