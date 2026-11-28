// Connects the /mindmap Socket.IO namespace to the MindMap, and shares who
// has which card selected (presence, never saved).

import type { Namespace } from "socket.io";
import type { MmAck, MmClientEvents, MmServerEvents, Presence } from "@idea-collider/shared/mindmap";
import type { MindMap } from "./mindmap";

export type MindMapNamespace = Namespace<MmClientEvents, MmServerEvents>;

const notJoined: MmAck = { ok: false, error: "Open the page again to join." };

export function attachMindMap(nsp: MindMapNamespace, map: MindMap): void {
  const presence: Presence = {};
  const sharePresence = () => nsp.emit("mm:presence", presence);
  /** Who each connection is, so a person with two tabs counts once. */
  const users = new Map<string, { userId: string; name: string }>();
  const sharePeople = () => {
    const byId = new Map<string, { userId: string; name: string }>();
    for (const u of users.values()) byId.set(u.userId, u);
    map.setPeople([...byId.values()]);
  };

  nsp.on("connection", (socket) => {
    let user: { userId: string; name: string } | null = null;
    const reply = (ack: unknown, value: MmAck) => {
      if (typeof ack === "function") ack(value);
    };
    /** Runs a change only for a connection that has said who it is. */
    const as = (ack: unknown, run: (userId: string) => MmAck) => reply(ack, user ? run(user.userId) : notJoined);

    socket.on("mm:hello", (payload) => {
      const userId = typeof payload?.userId === "string" ? payload.userId.slice(0, 64) : "";
      if (!userId) return;
      const name = (typeof payload?.name === "string" ? payload.name.trim().slice(0, 16) : "") || "Guest";
      user = { userId, name };
      presence[socket.id] = { name, cardId: presence[socket.id]?.cardId ?? null };
      users.set(socket.id, user);
      sharePeople();
      socket.emit("mm:state", map.state());
      sharePresence();
    });
    socket.on("mm:vote", (p, ack) => as(ack, (userId) => map.vote(p?.ideaId, userId, p?.vote)));
    socket.on("mm:pick", (p, ack) => as(ack, (userId) => map.pick(userId, p?.ideaId ?? null)));
    socket.on("mm:mark", (p, ack) => as(ack, () => map.mark(p?.ideaId, p?.mark)));
    socket.on("mm:includeMaybe", (p, ack) => as(ack, () => map.setIncludeMaybe(p?.on)));
    socket.on("mm:build", (ack) => as(ack, () => map.build()));
    socket.on("mm:clear", (ack) => as(ack, () => map.clear()));
    socket.on("mm:add", (p, ack) => as(ack, (userId) => map.add(p, userId)));
    socket.on("mm:edit", (p, ack) => as(ack, () => map.edit(p)));
    socket.on("mm:move", (p, ack) => as(ack, () => map.move(p)));
    socket.on("mm:pin", (p, ack) => as(ack, () => map.pin(p)));
    socket.on("mm:merge", (p, ack) => as(ack, () => map.merge(p)));
    socket.on("mm:delete", (p, ack) => as(ack, () => map.delete(p)));
    socket.on("mm:centre", (p, ack) => as(ack, () => map.centre(p)));
    socket.on("mm:restore", (p, ack) => as(ack, () => map.restore(p)));
    socket.on("mm:ready", (p, ack) => as(ack, () => map.ready(p)));
    socket.on("mm:select", (p) => {
      if (!user) return;
      const cardId = typeof p?.cardId === "string" ? p.cardId : null;
      presence[socket.id] = { name: user.name, cardId };
      sharePresence();
    });
    socket.on("disconnect", () => {
      if (users.delete(socket.id)) sharePeople();
      if (!(socket.id in presence)) return;
      delete presence[socket.id];
      sharePresence();
    });
  });
}
