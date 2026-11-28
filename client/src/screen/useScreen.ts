// Socket wiring: turns server events into the ScreenModel and sends host commands.

import { useEffect, useReducer, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@idea-collider/shared/protocol";
import { initialModel, reduce } from "./state";

export type ScreenSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket: ScreenSocket = io();

export function useScreenModel() {
  const [model, dispatch] = useReducer(reduce, initialModel);

  useEffect(() => {
    const onConnect = () => {
      dispatch({ type: "connected" });
      socket.emit("screen:hello");
    };
    const onDisconnect = () => dispatch({ type: "disconnected" });
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("state:screen", (state) => dispatch({ type: "state", state }));
    socket.on("collision", ({ collision }) => dispatch({ type: "collision", collision }));
    socket.on("collision:line", ({ collisionId, aiLine }) => dispatch({ type: "line", collisionId, aiLine }));
    socket.on("vote:update", ({ collisionId, keep, bin }) => dispatch({ type: "vote", collisionId, keep, bin }));
    socket.on("reveal", (reveal) => dispatch({ type: "reveal", reveal }));
    if (socket.connected) onConnect();
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("state:screen");
      socket.off("collision");
      socket.off("collision:line");
      socket.off("vote:update");
      socket.off("reveal");
    };
  }, []);

  return model;
}

/** The current time, refreshed a few times a second for countdowns. */
export function useNow(intervalMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
