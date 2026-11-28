// The Organise stage (inside the 3D page, workspace.html#map): the group turns its kept 3D ideas into one
// shared mind map. Every change goes through the server and comes back to
// everyone; undo and redo are per person and send the reverse change.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { childrenOf, type CardEdit, type MapCard, type MindMapState, type MmAck, type Presence } from "@idea-collider/shared/mindmap";
import { StageBar } from "../common/StageBar";
import { loadUser, saveUser, send, socket, type MmCall, type User } from "./client";
import { Flatten } from "./Flatten";
import { History } from "./history";
import { bounds, layoutTree } from "./layout";
import { MapCanvas, type View } from "./MapCanvas";
import { CardBar, IdeaDrawer, PickStatus } from "./Controls";

/** Undo entries are worked out when they run, so they reverse the map as it is then. */
type Step = () => MmCall | null;

/** `embedded`: drawn inside the 3D page (no rail), for the person already signed in there. */
export function App({ embedded = false }: { embedded?: boolean } = {}) {
  const [state, setState] = useState<MindMapState | null>(null);
  const [presence, setPresence] = useState<Presence>({});
  const [connected, setConnected] = useState(socket.connected);
  const [user, setUser] = useState<User | null>(() => loadUser());
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; seed: string | null } | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [error, setError] = useState("");
  const [flattening, setFlattening] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const history = useRef(new History<Step>());
  const [, setHistoryTick] = useState(0);
  const canvasBox = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!user) return;
    const hello = () => socket.emit("mm:hello", user);
    const on = () => {
      setConnected(true);
      hello();
    };
    const off = () => setConnected(false);
    socket.on("connect", on);
    socket.on("disconnect", off);
    socket.on("mm:state", setState);
    socket.on("mm:presence", setPresence);
    if (socket.connected) hello();
    else socket.connect();
    return () => {
      socket.off("connect", on);
      socket.off("disconnect", off);
      socket.off("mm:state", setState);
      socket.off("mm:presence", setPresence);
    };
  }, [user]);

  // Drop selections of cards that no longer exist.
  useEffect(() => {
    if (!state) return;
    setSelected((s) => {
      const kept = s.filter((id) => state.cards.some((c) => c.id === id));
      return kept.length === s.length ? s : kept;
    });
  }, [state]);

  useEffect(() => {
    socket.emit("mm:select", { cardId: selected.length === 1 ? selected[0] : null });
  }, [selected]);

  const placed = useMemo(() => layoutTree(state?.cards ?? [], state?.centreId ?? null), [state?.cards, state?.centreId]);

  const fit = useCallback(() => {
    const box = canvasBox.current?.getBoundingClientRect();
    if (!box) return;
    const b = bounds(placed);
    const scale = Math.min(1.4, Math.max(0.3, Math.min(box.width / (b.maxX - b.minX), box.height / (b.maxY - b.minY))));
    setView({ scale, x: box.width / 2 - ((b.minX + b.maxX) / 2) * scale, y: box.height / 2 - ((b.minY + b.maxY) / 2) * scale });
  }, [placed]);

  // Fit the map when it first appears.
  const fitted = useRef(false);
  useEffect(() => {
    if (!state?.cards.length) {
      fitted.current = false;
      const box = canvasBox.current?.getBoundingClientRect();
      if (box) setView({ x: box.width / 2, y: box.height / 2, scale: 1 });
      return;
    }
    if (!fitted.current) {
      fitted.current = true;
      fit();
      if (state && !seenFlatten(state.workspace.prompt)) setFlattening(true);
    }
  }, [state?.cards.length, fit]);

  const report = (res: MmAck) => {
    if (!res.ok) setError(res.error);
    else setError("");
    return res;
  };
  const run = async (call: MmCall) => report(await send(call));
  /** Sends a change and remembers how to reverse it. */
  const act = async (call: MmCall, undo: Step, redo: Step = () => call) => {
    const res = await run(call);
    if (res.ok) {
      history.current.record({ undo, redo });
      setHistoryTick((n) => n + 1);
    }
    return res;
  };
  const card = (id: string | null | undefined): MapCard | undefined => stateRef.current?.cards.find((c) => c.id === id);

  // ---------- Card actions ----------

  const addCard = async (parentId: string, order?: number, extra: Partial<{ title: string; description: string; sourceIds: string[] }> = {}) => {
    const draft = { parentId, title: extra.title ?? "New card", kind: "idea" as const, order, description: extra.description, sourceIds: extra.sourceIds };
    let snapshot: MapCard | undefined;
    let id = "";
    const res = await act(
      { event: "mm:add", payload: draft },
      () => {
        snapshot = card(id);
        return { event: "mm:delete", payload: { cardId: id } };
      },
      () => (snapshot ? { event: "mm:restore", payload: { cards: [snapshot], removeIds: [] } } : null),
    );
    if (res.ok && res.id) {
      id = res.id;
      setSelected([id]);
      if (!extra.title) setEditing({ id, seed: null });
    }
  };

  const addChild = (parentId: string) => addCard(parentId);
  const addSibling = (id: string) => {
    const c = card(id);
    if (!c || !c.parentId) return addChild(id);
    return addCard(c.parentId, c.order + 1);
  };

  const editCard = (edit: CardEdit) => {
    const c = card(edit.cardId);
    if (!c) return;
    const before: CardEdit = { cardId: c.id };
    for (const k of ["title", "description", "notes", "kind"] as const) if (edit[k] !== undefined) (before as unknown as Record<string, unknown>)[k] = c[k];
    void act({ event: "mm:edit", payload: edit }, () => ({ event: "mm:edit", payload: before }));
  };

  const moveCard = (cardId: string, parentId: string) => {
    const c = card(cardId);
    if (!c || !c.parentId || c.parentId === parentId) return;
    const order = childrenOf(stateRef.current!.cards, parentId).length;
    const back = { cardId, parentId: c.parentId, order: c.order };
    void act({ event: "mm:move", payload: { cardId, parentId, order } }, () => ({ event: "mm:move", payload: back }));
  };

  const pinCard = (cardId: string, at: [number, number]) => {
    const c = card(cardId);
    if (!c) return;
    const was = c.pinned;
    void act({ event: "mm:pin", payload: { cardId, pinned: at } }, () => ({ event: "mm:pin", payload: { cardId, pinned: was } }));
  };

  const deleteCard = (cardId: string) => {
    const s = stateRef.current;
    const c = card(cardId);
    if (!s || !c) return;
    const before = [c, ...childrenOf(s.cards, cardId)].map((x) => structuredClone(x));
    void act({ event: "mm:delete", payload: { cardId } }, () => ({ event: "mm:restore", payload: { cards: before, removeIds: [] } }));
  };

  const mergeCards = (cardIds: string[]) => {
    const s = stateRef.current;
    if (!s) return;
    const involved = new Set(cardIds);
    const before = s.cards.filter((c) => involved.has(c.id) || (c.parentId && involved.has(c.parentId))).map((x) => structuredClone(x));
    void act({ event: "mm:merge", payload: { cardIds } }, () => ({ event: "mm:restore", payload: { cards: before, removeIds: [] } })).then(
      (res) => res.ok && setSelected([cardIds[0]]),
    );
  };

  const makeCentre = (cardId: string) => {
    const old = stateRef.current?.centreId;
    if (!old) return;
    void act({ event: "mm:centre", payload: { cardId } }, () => ({ event: "mm:centre", payload: { cardId: old } }));
  };

  const undo = async () => {
    const step = history.current.undo();
    setHistoryTick((n) => n + 1);
    const call = step?.();
    if (call) report(await send(call));
  };
  const redo = async () => {
    const step = history.current.redo();
    setHistoryTick((n) => n + 1);
    const call = step?.();
    if (call) report(await send(call));
  };

  const commitTitle = (cardId: string, title: string | null) => {
    setEditing(null);
    const c = card(cardId);
    if (c && title !== null && title.trim() && title.trim() !== c.title) editCard({ cardId, title });
  };

  /** A 3D idea dropped on a card (or "Add to map"): a child of that card, else of the selected card, else of the centre. */
  const addIdea = (ideaId: string, parentId: string | null) => {
    const s = stateRef.current;
    const idea = s?.workspace.ideas.find((i) => i.id === ideaId);
    if (!s || !idea) return;
    const parent = parentId ?? (selected.length === 1 ? selected[0] : s.centreId);
    if (!parent) return;
    void addCard(parent, undefined, { title: idea.title.slice(0, 60), description: idea.details, sourceIds: [idea.id] });
  };

  // ---------- Keyboard ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void (e.shiftKey ? redo() : undo());
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void redo();
        return;
      }
      const one = selected.length === 1 ? selected[0] : null;
      if (e.key === "Escape") setSelected([]);
      if (!one) return;
      if (e.key === "Tab") {
        e.preventDefault();
        void addChild(one);
      } else if (e.key === "Enter") {
        e.preventDefault();
        void addSibling(one);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        if (one !== stateRef.current?.centreId) deleteCard(one);
      } else if (e.key === "F2") {
        setEditing({ id: one, seed: null });
      } else if (e.key.length === 1 && !mod && !e.altKey && e.key !== " ") {
        e.preventDefault();
        setEditing({ id: one, seed: e.key });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!user) return <Join onJoin={(name) => setUser(saveUser(name))} />;
  if (!state) return <div className="mm-loading">{connected ? "Loading the map…" : "Connecting…"}</div>;

  const selectedCards = selected.map((id) => state.cards.find((c) => c.id === id)).filter((c): c is MapCard => !!c);
  const built = state.cards.length > 0;
  const picks = Object.keys(state.picks).length;

  return (
    <div className={embedded ? "mm-embedded" : "with-rail"}>
      {embedded ? null : <StageBar stage="organise" project={state.workspace.prompt} hints={{ wrapup: state.ready ? undefined : "Finish the map first" }} />}
      <main className="mm-shell">
        <div className="mm-stage" ref={canvasBox}>
          {built ? (
            <MapCanvas
              cards={state.cards}
              centreId={state.centreId}
              placed={placed}
              view={view}
              setView={setView}
              selected={selected}
              editingId={editing?.id ?? null}
              editSeed={editing?.seed ?? null}
              presence={presence}
              mySocketId={socket.id}
              onSelect={(id, add) =>
                setSelected((s) => (id === null ? [] : add ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]))
              }
              onStartEdit={(id) => setEditing({ id, seed: null })}
              onCommitTitle={commitTitle}
              onMove={moveCard}
              onPin={pinCard}
              onAddChild={(id) => void addChild(id)}
              onDropIdea={addIdea}
              hidden={flattening}
            />
          ) : (
            <div className="mm-empty">
              {state.building ? (
                <h1 className="mm-building">Making your map…</h1>
              ) : (
                <>
                  <h1>Pick your idea</h1>
                  <p>The map opens when everyone has picked one.</p>
                  <PickStatus state={state} userId={user.userId} />
                  <div className="mm-empty-actions">
                    <a className="button primary" href="/workspace.html">
                      Pick in 3D
                    </a>
                    {picks ? (
                      <button type="button" onClick={() => void run({ event: "mm:build" })}>
                        Start now
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          )}

          {flattening && built ? (
            <Flatten
              ideas={state.workspace.ideas}
              targets={flattenTargets(state.cards, placed, view)}
              centreIdeaId={state.cards.find((c) => c.id === state.centreId)?.sourceIds[0] ?? null}
              onDone={() => {
                setFlattening(false);
                markFlattened(state.workspace.prompt);
              }}
            />
          ) : null}
          {built ? (
            <div className="mm-topbar" role="toolbar" aria-label="Map">
              <button type="button" disabled={!history.current.canUndo} onClick={() => void undo()} title="Undo (Ctrl-Z)" aria-label="Undo">
                ↶
              </button>
              <button type="button" disabled={!history.current.canRedo} onClick={() => void redo()} title="Redo (Ctrl-Shift-Z)" aria-label="Redo">
                ↷
              </button>
              <button type="button" onClick={fit} title="Fit to screen" aria-label="Fit to screen">
                ⤢
              </button>
              <button type="button" onClick={() => setFlattening(true)} title="Replay the 3D to map animation" aria-label="Replay animation">
                ▶
              </button>
              <button type="button" className={drawer ? "on" : ""} onClick={() => setDrawer((d) => !d)}>
                + Ideas
              </button>
              <button
                type="button"
                className="primary"
                onClick={async () => {
                  const res = await run({ event: "mm:ready", payload: { ready: true } });
                  if (res.ok) location.href = "/wrapup.html";
                }}
              >
                Done →
              </button>
            </div>
          ) : null}

          {built && drawer ? <IdeaDrawer state={state} onAdd={(id) => addIdea(id, null)} onClose={() => setDrawer(false)} /> : null}

          {built ? (
            <CardBar
              state={state}
              selected={selectedCards}
              onAddChild={(id) => void addChild(id)}
              onRename={(id) => setEditing({ id, seed: null })}
              onCentre={makeCentre}
              onDelete={deleteCard}
              onMerge={mergeCards}
              onDescribe={(cardId, description) => editCard({ cardId, description })}
            />
          ) : null}

          {built && !selected.length ? <div className="mm-tip">Click a card to edit · drag it onto another to move it</div> : null}

          {error ? (
            <div className="mm-error" role="alert" onClick={() => setError("")}>
              {error}
            </div>
          ) : null}
          {!connected ? <div className="mm-offline">Reconnecting…</div> : null}
        </div>
      </main>
    </div>
  );
}

function Join({ onJoin }: { onJoin: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="mm-join">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onJoin(name);
        }}
      >
        <h1>Your name</h1>
        <input autoFocus value={name} maxLength={16} placeholder="e.g. Sam" onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="primary" disabled={!name.trim()}>
          Join
        </button>
      </form>
    </div>
  );
}

const flattenKey = (prompt: string) => `map-flattened:${prompt}`;
function seenFlatten(prompt: string): boolean {
  try {
    return localStorage.getItem(flattenKey(prompt)) === "1";
  } catch {
    return false;
  }
}
function markFlattened(prompt: string): void {
  try {
    localStorage.setItem(flattenKey(prompt), "1");
  } catch {
    // Storage blocked: it plays again next time.
  }
}

/** Where each source idea's card sits on screen, for the animation to land on. */
function flattenTargets(cards: MapCard[], placed: ReturnType<typeof layoutTree>, view: View): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const c of cards) {
    const at = placed.get(c.id);
    if (!at) continue;
    for (const id of c.sourceIds) out.set(id, [view.x + at.x * view.scale, view.y + at.y * view.scale]);
  }
  return out;
}
