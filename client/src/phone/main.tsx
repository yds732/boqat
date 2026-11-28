// Phone page entry. Owner: Agent B. Skeleton only: connects to the socket and
// shows whether it's connected.

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@idea-collider/shared/protocol";

const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io();

function App() {
  const [connected, setConnected] = useState(socket.connected);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  return (
    <main>
      <h1>Idea Collider</h1>
      <p>Phone: {connected ? "connected" : "connecting…"}</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
