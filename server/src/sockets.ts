// Connects Socket.IO to the session: turns incoming events into session calls
// and the session's Outbox into outgoing events. Event names and payloads are
// the ones in shared/protocol.ts.

import type { Server, Socket } from "socket.io";
import type {
  ClientToServerEvents,
  PhoneAuth,
  ServerToClientEvents,
} from "@idea-collider/shared/protocol";
import type { Outbox, Session } from "./session";

export type ColliderServer = Server<ClientToServerEvents, ServerToClientEvents>;
type ColliderSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const SCREENS = "screens";
const PHONES = "phones";
const playerRoom = (playerId: string) => `player:${playerId}`;

export function createOutbox(io: ColliderServer): Outbox {
  const everyone = () => io.to([SCREENS, PHONES]);
  return {
    screenState: (state) => io.to(SCREENS).emit("state:screen", state),
    phoneState: (playerId, state) => io.to(playerRoom(playerId)).emit("state:phone", state),
    collision: (payload) => everyone().emit("collision", payload),
    collisionLine: (payload) => everyone().emit("collision:line", payload),
    voteUpdate: (payload) => everyone().emit("vote:update", payload),
    reveal: (payload) => everyone().emit("reveal", payload),
  };
}

export function attachSockets(io: ColliderServer, session: Session): void {
  io.on("connection", (socket: ColliderSocket) => {
    const address = socket.handshake.address;
    const auth = socket.handshake.auth as PhoneAuth | undefined;
    const knownPlayerId = typeof auth?.playerId === "string" ? auth.playerId : undefined;
    let isScreen = false;

    /** A client that connects after the reveal still needs the winner's authors. */
    const sendRevealIfShown = () => {
      const reveal = session.revealPayload();
      if (reveal && (session.phase === "REVEAL" || session.phase === "DONE")) socket.emit("reveal", reveal);
    };

    const enterAsPlayer = (playerId: string) => {
      void socket.join([PHONES, playerRoom(playerId)]);
      socket.emit("state:phone", session.phoneState(playerId));
      sendRevealIfShown();
    };

    // A phone that reconnects with its player id is back in before it asks.
    if (knownPlayerId && session.resume(socket.id, knownPlayerId, address)) enterAsPlayer(knownPlayerId);

    // ---------- Phone ----------

    socket.on("phone:join", (payload, ack) => {
      const result = session.join({
        nickname: payload?.nickname,
        socketId: socket.id,
        playerId: knownPlayerId,
        address,
      });
      if (typeof ack === "function") ack(result);
      enterAsPlayer(result.playerId);
    });

    socket.on("phone:idea", (payload, ack) => {
      const result = session.submitIdea(session.playerIdForSocket(socket.id), payload?.text);
      if (typeof ack === "function") ack(result);
    });

    socket.on("phone:vote", (payload) => {
      session.vote(session.playerIdForSocket(socket.id), payload?.collisionId, payload?.choice);
    });

    socket.on("phone:final", (payload) => {
      session.finalVote(session.playerIdForSocket(socket.id), payload?.collisionId);
    });

    // ---------- Big screen and host keys ----------

    socket.on("screen:hello", () => {
      isScreen = true;
      void socket.join(SCREENS);
      socket.emit("state:screen", session.screenState());
      sendRevealIfShown();
    });

    /** Host keys only work from a socket that has said it is the big screen. */
    const host = <Args extends unknown[]>(action: (...args: Args) => void) => {
      return (...args: Args) => {
        if (isScreen) action(...args);
      };
    };

    socket.on("host:collide", host(() => session.collide()));
    socket.on("host:next", host(() => session.next()));
    socket.on("host:keep", host(() => session.hostKeep()));
    socket.on("host:bin", host(() => session.hostBin()));
    socket.on("host:final", host(() => session.jumpToFinal()));
    socket.on("host:reset", host(() => session.reset()));
    socket.on("host:demo", host(() => session.demo()));
    socket.on("host:wildcards", host((payload) => session.setWildcards(payload?.on === true)));
    socket.on("host:config", host((payload) => session.configure(payload ?? {})));

    socket.on("disconnect", () => session.disconnect(socket.id));
  });
}
