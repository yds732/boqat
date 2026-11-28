// The big screen: one phase at a time, plus host keys and the COLLIDE button.

import { useCallback, useEffect, useRef, useState } from "react";
import { keyToAction, type HostAction } from "./keys";
import { Collide, Done, Final, Lobby, Reveal, Write } from "./phases";
import { preloadSounds, toggleMute } from "./sound";
import { socket, useScreenModel } from "./useScreen";

/**
 * The one way to collide. Space, the on-screen button and (later) a physical lever all call this.
 */
export function triggerCollide(): void {
  socket.emit("host:collide");
}

declare global {
  interface Window {
    triggerCollide: () => void;
  }
}
window.triggerCollide = triggerCollide;

export function App() {
  const model = useScreenModel();
  const [muted, setMuted] = useState(false);
  const [wildcards, setWildcards] = useState(true);
  const wildcardsRef = useRef(wildcards);
  wildcardsRef.current = wildcards;

  useEffect(preloadSounds, []);

  const run = useCallback((action: HostAction) => {
    switch (action) {
      case "collide":
        return triggerCollide();
      case "next":
        return socket.emit("host:next");
      case "keep":
        return socket.emit("host:keep");
      case "bin":
        return socket.emit("host:bin");
      case "final":
        return socket.emit("host:final");
      case "reset":
        return socket.emit("host:reset");
      case "demo":
        return socket.emit("host:demo");
      case "wildcards": {
        const on = !wildcardsRef.current;
        setWildcards(on);
        return socket.emit("host:wildcards", { on });
      }
      case "mute":
        return setMuted(toggleMute());
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = keyToAction(e);
      if (!action) return;
      e.preventDefault();
      run(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);

  const s = model.server;

  return (
    <div className={`screen phase-${s?.phase.toLowerCase() ?? "connecting"}`}>
      {s && s.phase !== "LOBBY" && (
        <header className="topbar">
          <span className="brand">Idea Collider</span>
          <span className="topbar-challenge">{s.challenge}</span>
        </header>
      )}

      {!s ? (
        <section className="phase connecting">
          <h1>Idea Collider</h1>
          <p>{model.connected ? "Waiting for the server…" : "Connecting to the server…"}</p>
        </section>
      ) : s.phase === "LOBBY" ? (
        <Lobby s={s} />
      ) : s.phase === "WRITE" ? (
        <Write s={s} />
      ) : s.phase === "COLLIDE" ? (
        <Collide s={s} current={model.current} onCollide={triggerCollide} />
      ) : s.phase === "FINAL" ? (
        <Final s={s} />
      ) : s.phase === "REVEAL" ? (
        <Reveal reveal={model.reveal} />
      ) : (
        <Done s={s} />
      )}

      <footer className="status">
        {s && <span>{s.playerCount} players</span>}
        <span className={wildcards ? "" : "off"}>wildcards {wildcards ? "on" : "off"}</span>
        {muted && <span className="off">muted</span>}
        {!model.connected && <span className="alert">offline, reconnecting</span>}
      </footer>
    </div>
  );
}
