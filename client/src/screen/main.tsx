// Big screen page entry. Owner: Agent C. Skeleton only: connects to the
// socket, says hello, and shows whether it's connected.

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@idea-collider/shared/protocol";

const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io();

function App() {
  const [connected, setConnected] = useState(socket.connected);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      socket.emit("screen:hello");
    };
    const onDisconnect = () => setConnected(false);
    if (socket.connected) onConnect();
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
      <p>Big screen: {connected ? "connected" : "connecting…"}</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
