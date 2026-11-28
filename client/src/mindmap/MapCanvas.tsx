// The map itself: cards over curved edges on a dot grid. Pan by dragging the
// background, zoom with the wheel. Drag a card onto another card to move its
// branch there, or onto empty space to pin it. Ideas dragged in from the tray
// drop onto a card as its child.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { KIND_ICONS, MAP_LIMITS, branchOf, childrenOf, type MapCard, type Presence } from "@idea-collider/shared/mindmap";
import type { Placed } from "./layout";

export interface View {
  x: number;
  y: number;
  scale: number;
}

export const IDEA_DRAG_TYPE = "application/x-idea-id";

interface Props {
  cards: MapCard[];
  centreId: string | null;
  placed: Map<string, Placed>;
  view: View;
  setView: (v: View | ((v: View) => View)) => void;
  selected: string[];
  editingId: string | null;
  /** Text typed straight onto a selected card: the title starts from it. */
  editSeed: string | null;
  presence: Presence;
  mySocketId: string | undefined;
  onSelect: (cardId: string | null, add: boolean) => void;
  onStartEdit: (cardId: string) => void;
  onCommitTitle: (cardId: string, title: string | null) => void;
  onMove: (cardId: string, parentId: string) => void;
  onPin: (cardId: string, at: [number, number]) => void;
  onAddChild: (parentId: string) => void;
  onDropIdea: (ideaId: string, parentId: string | null) => void;
  /** Hidden while the flatten animation plays. */
  hidden?: boolean;
}

type Drag =
  | { kind: "pan"; startX: number; startY: number; view: View; moved: boolean }
  | { kind: "card"; id: string; startX: number; startY: number; dx: number; dy: number; moved: boolean };

export function MapCanvas(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const firstLevel = p.centreId ? childrenOf(p.cards, p.centreId).map((c) => c.id) : [];
  const branchColour = (id: string) => {
    const branch = branchOf(p.cards, p.centreId, id);
    const n = branch ? firstLevel.indexOf(branch.id) : -1;
    return n < 0 ? "var(--accent)" : `var(--branch-${(n % 6) + 1})`;
  };

  // Wheel zoom around the pointer. A native listener, so it can stop the page scrolling.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      p.setView((v) => {
        const scale = Math.min(2.5, Math.max(0.25, v.scale * Math.exp(-e.deltaY * 0.0015)));
        const k = scale / v.scale;
        return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [p.setView]);

  const toWorld = (clientX: number, clientY: number): [number, number] => {
    const rect = ref.current!.getBoundingClientRect();
    return [(clientX - rect.left - p.view.x) / p.view.scale, (clientY - rect.top - p.view.y) / p.view.scale];
  };

  const onBackgroundDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".mm-card, .mm-toolbar, .mm-minimap")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind: "pan", startX: e.clientX, startY: e.clientY, view: p.view, moved: false });
  };

  const onCardDown = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || p.editingId === id || (e.target as HTMLElement).closest("button, input")) return;
    e.stopPropagation();
    ref.current!.setPointerCapture(e.pointerId);
    setDrag({ kind: "card", id, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, moved: false });
  };

  const onMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const moved = drag.moved || Math.hypot(dx, dy) > 4;
    if (drag.kind === "pan") {
      setDrag({ ...drag, moved });
      p.setView({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
    } else {
      setDrag({ ...drag, dx, dy, moved });
    }
  };

  const onUp = (e: ReactPointerEvent) => {
    if (!drag) return;
    setDrag(null);
    if (drag.kind === "pan") {
      if (!drag.moved) p.onSelect(null, false);
      return;
    }
    if (!drag.moved) {
      p.onSelect(drag.id, e.shiftKey || e.metaKey || e.ctrlKey);
      return;
    }
    const target = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((el) => (el as HTMLElement).closest<HTMLElement>(".mm-card"))
      .find((el) => el && el.dataset.cardId !== drag.id);
    if (target?.dataset.cardId) p.onMove(drag.id, target.dataset.cardId);
    else if (drag.id !== p.centreId) p.onPin(drag.id, toWorld(e.clientX, e.clientY));
  };

  const ideaOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(IDEA_DRAG_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };
  const ideaDrop = (e: React.DragEvent) => {
    const ideaId = e.dataTransfer.getData(IDEA_DRAG_TYPE);
    if (!ideaId) return;
    e.preventDefault();
    const card = (e.target as HTMLElement).closest<HTMLElement>(".mm-card");
    p.onDropIdea(ideaId, card?.dataset.cardId ?? null);
  };

  const pos = (id: string): [number, number] | null => {
    const at = p.placed.get(id);
    if (!at) return null;
    if (drag?.kind === "card" && drag.moved && drag.id === id) return [at.x + drag.dx / p.view.scale, at.y + drag.dy / p.view.scale];
    return [at.x, at.y];
  };

  const tags: Record<string, string[]> = {};
  for (const [socketId, who] of Object.entries(p.presence)) {
    if (socketId !== p.mySocketId && who.cardId) (tags[who.cardId] ??= []).push(who.name);
  }

  const grid = 28 * p.view.scale;
  return (
    <div
      ref={ref}
      className={`mm-viewport${drag?.kind === "pan" && drag.moved ? " panning" : ""}${p.hidden ? " hidden" : ""}`}
      style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${p.view.x}px ${p.view.y}px` }}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
      onDragOver={ideaOver}
      onDrop={ideaDrop}
    >
      <div className="mm-world" style={{ transform: `translate(${p.view.x}px, ${p.view.y}px) scale(${p.view.scale})` }}>
        <svg className="mm-edges" aria-hidden="true">
          {p.cards.map((c) => {
            if (!c.parentId) return null;
            const a = pos(c.parentId);
            const b = pos(c.id);
            if (!a || !b) return null;
            const mx = (a[0] + b[0]) / 2;
            return (
              <path
                key={c.id}
                d={`M${a[0]},${a[1]} C${mx},${a[1]} ${mx},${b[1]} ${b[0]},${b[1]}`}
                stroke={branchColour(c.id)}
                className={c.parentId === p.centreId ? "first" : ""}
              />
            );
          })}
        </svg>
        {p.cards.map((c) => {
          const at = pos(c.id);
          const placed = p.placed.get(c.id);
          if (!at || !placed) return null;
          const level = c.id === p.centreId ? "centre" : placed.depth === 1 ? "branch" : "leaf";
          const isSelected = p.selected.includes(c.id);
          return (
            <div
              key={c.id}
              data-card-id={c.id}
              className={`mm-card ${level} side-${placed.side}${isSelected ? " selected" : ""}${drag?.kind === "card" && drag.id === c.id && drag.moved ? " dragging" : ""}`}
              style={{ left: at[0], top: at[1], ["--branch" as string]: branchColour(c.id) }}
              onPointerDown={(e) => onCardDown(e, c.id)}
              onDoubleClick={() => p.onStartEdit(c.id)}
            >
              <span className={`mm-kind kind-${c.kind}`} title={c.kind}>
                {KIND_ICONS[c.kind]}
              </span>
              {p.editingId === c.id ? (
                <TitleEditor title={p.editSeed ?? c.title} seeded={p.editSeed !== null} onDone={(t) => p.onCommitTitle(c.id, t)} />
              ) : (
                <span className="mm-title">{c.title}</span>
              )}
              {c.sourceIds.length > 0 && level !== "centre" ? (
                <span className="mm-src" title={`From ${c.sourceIds.length} 3D ${c.sourceIds.length === 1 ? "idea" : "ideas"}`}>
                  ↗
                </span>
              ) : null}
              {isSelected && p.selected.length === 1 ? (
                <button type="button" className="mm-plus" title="Add a child (Tab)" onClick={() => p.onAddChild(c.id)}>
                  +
                </button>
              ) : null}
              {tags[c.id] ? <span className="mm-tag">{tags[c.id].join(", ")}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TitleEditor({ title, seeded, onDone }: { title: string; seeded: boolean; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      className="mm-title-input"
      autoFocus
      value={value}
      maxLength={MAP_LIMITS.title}
      onFocus={(e) => (seeded ? e.currentTarget.setSelectionRange(title.length, title.length) : e.currentTarget.select())}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={() => finish(value)}
      size={Math.max(8, value.length + 1)}
    />
  );
}
