// The bar along the bottom of the 3D space: pick the idea you want to take
// forward. Once everyone connected has picked, the map builds and every 3D
// page opens it.

import { useEffect, useRef, useState } from "react";
import type { MindMapState } from "@idea-collider/shared/mindmap";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { send, socket } from "../mindmap/client";
import { openMap } from "../mindmap/MapMode";

interface Props {
  user: { userId: string; name: string };
  /** The one selected idea, if any. */
  selected: WsIdea | null;
}

export function PickBar({ user, selected }: Props) {
  const [map, setMap] = useState<MindMapState | null>(null);
  // Only a map that appears while this page is open moves people on.
  const sawNoMap = useRef(false);

  useEffect(() => {
    const hello = () => socket.emit("mm:hello", user);
    const onState = (s: MindMapState) => {
      setMap(s);
      const started = s.building || s.cards.length > 0;
      if (!started) sawNoMap.current = true;
      else if (sawNoMap.current) openMap();
    };
    socket.on("connect", hello);
    socket.on("mm:state", onState);
    if (socket.connected) hello();
    else socket.connect();
    return () => {
      socket.off("connect", hello);
      socket.off("mm:state", onState);
    };
  }, [user]);

  if (!map) return null;
  const started = map.building || map.cards.length > 0;
  const mine = map.picks[user.userId];
  const myIdea = map.workspace.ideas.find((i) => i.id === mine);
  const picked = map.people.filter((p) => map.picks[p.userId]).length;
  const waitingOn = map.people.filter((p) => !map.picks[p.userId]).map((p) => p.name);

  if (started) {
    return (
      <div className="pickbar">
        <span>{map.building ? "Making the map…" : "The map is ready"}</span>
        <a className="primary pickbar-go" href="#map">
          Open map →
        </a>
      </div>
    );
  }

  const pick = (ideaId: string | null) => void send({ event: "mm:pick", payload: { ideaId } });

  return (
    <div className="pickbar">
      <span className="pickbar-count" title={waitingOn.length ? `Waiting for ${waitingOn.join(", ")}` : undefined}>
        {picked}/{map.people.length} picked
      </span>
      {selected && selected.id !== mine ? (
        <button className="primary" onClick={() => pick(selected.id)}>
          ★ Pick “{selected.title}”
        </button>
      ) : myIdea ? (
        <span className="pickbar-mine">
          ★ {myIdea.title}
          <button className="link" onClick={() => pick(null)}>
            Undo
          </button>
        </span>
      ) : (
        <span className="pickbar-hint">Click the idea you like most</span>
      )}
    </div>
  );
}
