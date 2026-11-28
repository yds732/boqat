// The few controls the map shows: who has picked (before the map exists),
// a small bar for the selected card, and a drawer of ideas not on the map yet.

import { useEffect, useState } from "react";
import { MAP_LIMITS, cardForIdea, type MapCard, type MindMapState } from "@idea-collider/shared/mindmap";
import { IDEA_DRAG_TYPE } from "./MapCanvas";

/** Everyone connected, and whether they've picked yet. */
export function PickStatus({ state, userId }: { state: MindMapState; userId: string }) {
  const picked = state.people.filter((p) => state.picks[p.userId]).length;
  return (
    <div className="mm-picks">
      <div className="mm-picks-count">
        {picked}/{state.people.length} picked
      </div>
      <ul>
        {state.people.map((p) => (
          <li key={p.userId} className={state.picks[p.userId] ? "done" : ""}>
            <span aria-hidden="true">{state.picks[p.userId] ? "✓" : "…"}</span> {p.name}
            {p.userId === userId ? " (you)" : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface CardBarProps {
  state: MindMapState;
  selected: MapCard[];
  onAddChild: (id: string) => void;
  onRename: (id: string) => void;
  onCentre: (id: string) => void;
  onDelete: (id: string) => void;
  onMerge: (ids: string[]) => void;
  onDescribe: (id: string, description: string) => void;
}

/** Floats at the bottom while cards are selected. */
export function CardBar(p: CardBarProps) {
  const [notesOpen, setNotesOpen] = useState(false);
  const card = p.selected.length === 1 ? p.selected[0] : null;
  useEffect(() => setNotesOpen(false), [card?.id]);
  if (!p.selected.length) return null;
  if (!card) {
    return (
      <div className="mm-cardbar" role="toolbar">
        <button type="button" className="primary" onClick={() => p.onMerge(p.selected.map((c) => c.id))}>
          Merge {p.selected.length}
        </button>
      </div>
    );
  }
  const centre = card.id === p.state.centreId;
  return (
    <div className="mm-cardbar" role="toolbar" aria-label="Card">
      {notesOpen ? <Notes key={card.id} card={card} onSave={(d) => p.onDescribe(card.id, d)} /> : null}
      <div className="mm-cardbar-row">
        <button type="button" className="primary" onClick={() => p.onAddChild(card.id)} title="Tab">
          + Add
        </button>
        <button type="button" onClick={() => p.onRename(card.id)} title="Or just start typing">
          Rename
        </button>
        <button type="button" className={notesOpen ? "on" : ""} onClick={() => setNotesOpen((o) => !o)}>
          Notes
        </button>
        {!centre ? (
          <>
            <button type="button" onClick={() => p.onCentre(card.id)}>
              Make main
            </button>
            <button type="button" className="danger" onClick={() => p.onDelete(card.id)} title="Delete">
              Delete
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Notes({ card, onSave }: { card: MapCard; onSave: (d: string) => void }) {
  const [text, setText] = useState(card.description);
  useEffect(() => setText(card.description), [card.description]);
  return (
    <textarea
      className="mm-notes"
      autoFocus
      rows={3}
      placeholder="Add details…"
      value={text}
      maxLength={MAP_LIMITS.description}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== card.description && onSave(text)}
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}

/** The 3D ideas not on the map yet: click to add, or drag onto a card. */
export function IdeaDrawer({ state, onAdd, onClose }: { state: MindMapState; onAdd: (ideaId: string) => void; onClose: () => void }) {
  const left = state.workspace.ideas.filter((i) => !cardForIdea(state.cards, i.id));
  return (
    <aside className="mm-drawer" aria-label="More ideas">
      <div className="mm-drawer-head">
        <strong>More ideas</strong>
        <button type="button" className="quiet" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {left.length ? (
        <ul>
          {left.map((i) => (
            <li key={i.id} draggable onDragStart={(e) => e.dataTransfer.setData(IDEA_DRAG_TYPE, i.id)}>
              <span>{i.title}</span>
              <button type="button" onClick={() => onAdd(i.id)} aria-label={`Add ${i.title}`}>
                +
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">All on the map.</p>
      )}
    </aside>
  );
}
