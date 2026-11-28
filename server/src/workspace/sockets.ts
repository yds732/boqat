// Connects the /workspace Socket.IO namespace to the Workspace.

import type { Namespace } from "socket.io";
import type { WsClientEvents, WsServerEvents } from "@idea-collider/shared/workspace";
import type { Workspace } from "./workspace";

export type WorkspaceNamespace = Namespace<WsClientEvents, WsServerEvents>;

export function attachWorkspace(nsp: WorkspaceNamespace, workspace: Workspace): void {
  nsp.on("connection", (socket) => {
    let userId: string | undefined;
    socket.emit("ws:state", workspace.state());

    const reply = <T>(ack: unknown, value: T) => {
      if (typeof ack === "function") ack(value);
    };
    const notJoined = { ok: false as const, error: "Join first." };

    socket.on("ws:join", (payload, ack) => {
      const res = workspace.join(payload?.name, payload?.userId);
      userId = res.userId;
      reply(ack, res);
      // A returning user changes nothing, so nothing is broadcast: send them the state.
      socket.emit("ws:state", workspace.state());
    });
    socket.on("ws:setup", (payload, ack) => {
      reply(ack, userId ? workspace.setup(payload?.prompt, payload?.axes) : notJoined);
    });
    socket.on("ws:add", (payload, ack) => {
      reply(ack, userId ? workspace.add(userId, payload?.title, payload?.details) : notJoined);
    });
    socket.on("ws:edit", (payload, ack) => {
      reply(ack, userId ? workspace.edit(userId, payload?.ideaId, payload?.title, payload?.details) : notJoined);
    });
    socket.on("ws:notes", (payload, ack) => {
      reply(ack, userId ? workspace.notes(payload?.ideaId, payload?.pros, payload?.cons) : notJoined);
    });
    socket.on("ws:move", (payload, ack) => {
      reply(ack, userId ? workspace.move(userId, payload?.ideaId, payload?.position) : notJoined);
    });
    socket.on("ws:iterate", (payload, ack) => {
      reply(ack, userId ? workspace.iterate(userId, payload?.parentIds, payload?.title, payload?.details) : notJoined);
    });
    socket.on("ws:connect", (payload, ack) => {
      reply(ack, userId ? workspace.connect(payload?.ideaId, payload?.inspiredBy, payload?.inspires) : notJoined);
    });
    socket.on("ws:blend", (payload, ack) => {
      reply(ack, userId ? workspace.blend(userId, payload?.sources) : notJoined);
    });
    socket.on("ws:final", (payload, ack) => {
      reply(ack, userId ? workspace.setFinal(payload?.ideaId, payload?.final) : notJoined);
    });
    socket.on("ws:reset", () => {
      if (userId) workspace.reset();
    });
  });
}
