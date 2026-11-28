// Phone page entry. Owner: Agent B.
// /phone.html is the game; /s/<sessionId> is the take-home page (the server
// needs to serve phone.html at that path).

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import { App } from "./App";
import { PhoneClient, type PhoneSocket } from "./client";
import { takeHomeSessionId } from "./logic";
import { safeStorage } from "./storage";
import { TakeHome } from "./TakeHome";
import "./phone.css";

const root = createRoot(document.getElementById("root")!);
const storage = safeStorage();
const takeHomeId = takeHomeSessionId(window.location.pathname);

if (takeHomeId) {
  root.render(
    <StrictMode>
      <TakeHome sessionId={takeHomeId} storage={storage} />
    </StrictMode>,
  );
} else {
  const socket: PhoneSocket = io({ autoConnect: false, reconnectionDelayMax: 3000 });
  const client = new PhoneClient(socket, storage);
  socket.auth = (cb) => cb(client.handshakeAuth());
  socket.connect();

  // Phones pause pages in the background; reconnect as soon as we're back.
  const wake = () => {
    if (document.visibilityState === "visible" && !socket.connected && !socket.active) socket.connect();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);

  root.render(
    <StrictMode>
      <App client={client} />
    </StrictMode>,
  );
}
