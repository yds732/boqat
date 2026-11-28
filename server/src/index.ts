// Entry point. Starts the server (app.ts), then serves the client pages:
// through Vite in dev, so one port serves everything with hot reload, or from
// client/dist in production.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createPitchWriterFromEnv } from "./ai";
import { startApp } from "./app";
import { createAiPlacerFromEnv } from "./workspace/placer";
import { createAiBlenderFromEnv } from "./workspace/blender";
import { createProfanityCheck } from "./profanity";
import { createWrapUpWriterFromEnv } from "./summary/writer";
import { createStarterWriterFromEnv } from "./mindmap/starter";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const clientDir = path.join(rootDir, "client");

try {
  process.loadEnvFile(path.join(rootDir, ".env"));
} catch {
  // No .env file: fine, the AI line is optional.
}

const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === "production";

const { app, port, baseUrl } = await startApp({
  port: PORT,
  dataDir: path.join(rootDir, "data"),
  contentDir: path.join(rootDir, "content"),
  pitch: await createPitchWriterFromEnv(createProfanityCheck()),
  placer: await createAiPlacerFromEnv(),
  wrapUpWriter: await createWrapUpWriterFromEnv(createProfanityCheck()),
  starterWriter: await createStarterWriterFromEnv(createProfanityCheck()),
  blender: await createAiBlenderFromEnv(createProfanityCheck()),
});

app.get("/", (_req, res) => res.redirect("/workspace.html"));
app.get("/workspace", (_req, res) => res.redirect("/workspace.html"));
app.get("/map", (_req, res) => res.redirect("/workspace.html#map"));
app.get("/wrapup", (_req, res) => res.redirect("/wrapup.html"));
app.get("/screen", (_req, res) => res.redirect("/screen.html"));
app.get("/phone", (_req, res) => res.redirect("/phone.html"));

// The take-home page at /s/<sessionId> is the phone page; it reads the id from the address.
if (isProd) {
  const dist = path.join(clientDir, "dist");
  app.get("/s/:id", (_req, res) => res.sendFile(path.join(dist, "phone.html")));
  app.use(express.static(dist));
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: clientDir,
    configFile: path.join(clientDir, "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "mpa",
  });
  app.get("/s/:id", async (req, res, next) => {
    try {
      const html = await readFile(path.join(clientDir, "phone.html"), "utf8");
      res.type("html").send(await vite.transformIndexHtml(req.originalUrl, html));
    } catch (err) {
      next(err);
    }
  });
  app.use(vite.middlewares);
}

console.log(`Idea Collider ${isProd ? "(production)" : "(dev)"}`);
console.log(`  Workspace:  ${baseUrl}/workspace.html`);
console.log(`  Map:        ${baseUrl}/workspace.html#map`);
console.log(`  Wrap-up:    ${baseUrl}/wrapup.html`);
console.log(`  Big screen: http://localhost:${port}/screen.html`);
console.log(`  Phones:     ${baseUrl}/phone.html`);
