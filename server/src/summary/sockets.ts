// Connects the /wrapup Socket.IO namespace and the Markdown download to the WrapUp.

import type { Express } from "express";
import type { Namespace } from "socket.io";
import { wrapUpMarkdown, wrapUpMarkdownPath, type WuClientEvents, type WuServerEvents } from "@idea-collider/shared/summary";
import type { WrapUp } from "./wrapup";

export type WrapUpNamespace = Namespace<WuClientEvents, WuServerEvents>;

export function attachWrapUp(nsp: WrapUpNamespace, app: Express, wrapUp: WrapUp): void {
  nsp.on("connection", (socket) => {
    socket.emit("wu:state", wrapUp.state());
    const reply = (ack: unknown, value: unknown) => {
      if (typeof ack === "function") ack(value);
    };
    socket.on("wu:vote", (payload, ack) => reply(ack, wrapUp.vote(payload?.ideaId, payload?.voterId, payload?.vote)));
    socket.on("wu:final", (payload, ack) => reply(ack, wrapUp.final(payload?.ideaId ?? null)));
    socket.on("wu:write", (ack) => reply(ack, wrapUp.write()));
  });

  app.get(wrapUpMarkdownPath, (_req, res) => {
    const state = wrapUp.state();
    const name = (state.workspace.prompt || "idea-space").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
    res.type("text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name || "idea-space"}-wrap-up.md"`);
    res.send(wrapUpMarkdown(state));
  });
}
