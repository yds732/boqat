// The right panel: the selected card's title, description, notes, type and
// source ideas, plus actions. Fields save when you leave them.

import { useEffect, useState } from "react";
import { CARD_KINDS, KIND_ICONS, MAP_LIMITS, childrenOf, type CardEdit, type CardKind, type MapCard, type MindMapState } from "@idea-collider/shared/mindmap";

const KIND_LABEL: Record<CardKind, string> = { idea: "Idea", feature: "Feature", question: "Question", note: "Note" };

interface Props {
  state: MindMapState;
  selected: MapCard[];
  onEdit: (edit: CardEdit) => void;
  onAddChild: (parentId: string) => void;
  onCentre: (cardId: string) => void;
  onDelete: (cardId: string) => void;
  onMerge: (cardIds: string[]) => void;
  onSelect: (cardId: string) => void;
  onReady: (ready: boolean) => void;
}

export function Inspector(p: Props) {
  const { state, selected } = p;
  const card = selected.length === 1 ? selected[0] : null;
  return (
    <aside className="mm-inspector" aria-label="Card details">
      {selected.length > 1 ? (
        <section>
          <h2>{selected.length} cards selected</h2>
          <ul className="mm-list">
            {selected.map((c) => (
              <li key={c.id}>{c.title}</li>
            ))}
          </ul>
          <button type="button" className="primary" onClick={() => p.onMerge(selected.map((c) => c.id))}>
            Merge into “{selected[0].title}”
          </button>
          <p className="hint">Titles are joined, text and sources combined, and children kept. Undo brings both back.</p>
        </section>
      ) : card ? (
        <CardDetails key={card.id} {...p} card={card} />
      ) : (
        <section className="mm-empty-inspector">
          <h2>Organise</h2>
          {state.cards.length ? (
            <p className="hint">
              Select a card to edit it. <kbd>Tab</kbd> adds a child, <kbd>Enter</kbd> a sibling, double-click renames, drag a card onto another to move its branch, shift-click two cards to merge them.
            </p>
          ) : (
            <p className="hint">Build the map from the ideas you kept. It's a starting point: reshape it together.</p>
          )}
        </section>
      )}

      {state.cards.length ? (
        <section className="mm-ready">
          <label className="mm-toggle">
            <input type="checkbox" checked={state.ready} onChange={(e) => p.onReady(e.target.checked)} />
            Map is ready
          </label>
          {state.ready ? (
            <a className="button primary" href="/wrapup.html">
              Write the document →
            </a>
          ) : (
            <p className="hint">Tick when the group is happy with the shape. You can still edit afterwards.</p>
          )}
        </section>
      ) : null}
    </aside>
  );
}

function CardDetails({ state, card, onEdit, onAddChild, onCentre, onDelete, onSelect }: Props & { card: MapCard }) {
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [notes, setNotes] = useState(card.notes);
  // Someone else's edit arrives while this card is open: show it, unless this field is being typed in.
  useEffect(() => setTitle(card.title), [card.title]);
  useEffect(() => setDescription(card.description), [card.description]);
  useEffect(() => setNotes(card.notes), [card.notes]);

  const isCentre = card.id === state.centreId;
  const sources = card.sourceIds.map((id) => state.workspace.ideas.find((i) => i.id === id)).filter((i) => !!i);
  const changed = sources.length === 1 && (sources[0].title !== card.title || sources[0].details !== card.description);
  const kids = childrenOf(state.cards, card.id);
  const parent = state.cards.find((c) => c.id === card.parentId);

  return (
    <section className="mm-details">
      <div className="mm-details-kind">
        <span className={`mm-kind kind-${card.kind}`}>{KIND_ICONS[card.kind]}</span>
        {isCentre ? "Main idea" : parent ? <>Under “{parent.title}”</> : null}
      </div>
      <label>
        Title
        <input
          value={title}
          maxLength={MAP_LIMITS.title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== card.title && onEdit({ cardId: card.id, title })}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        />
      </label>
      <label>
        Description
        <textarea
          rows={4}
          value={description}
          maxLength={MAP_LIMITS.description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => description !== card.description && onEdit({ cardId: card.id, description })}
        />
      </label>
      <label>
        Notes
        <textarea
          rows={3}
          value={notes}
          placeholder="Add a note…"
          maxLength={MAP_LIMITS.notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== card.notes && onEdit({ cardId: card.id, notes })}
        />
      </label>
      <label>
        Type
        <select value={card.kind} onChange={(e) => onEdit({ cardId: card.id, kind: e.target.value as CardKind })}>
          {CARD_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_ICONS[k]} {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>

      <div className="mm-sub">
        <h3>Source ideas</h3>
        {sources.length ? (
          <ul className="mm-list">
            {sources.map((i) => (
              <li key={i.id}>
                <a href={`/workspace.html#idea=${encodeURIComponent(i.id)}`} title="Open in Explore">
                  ↗ {i.title}
                </a>{" "}
                <span className="by">{i.authorName}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Made on the map.</p>
        )}
        {changed ? (
          <p className="hint">
            Source changed since import.{" "}
            <button type="button" className="link" onClick={() => onEdit({ cardId: card.id, title: sources[0].title.slice(0, MAP_LIMITS.title), description: sources[0].details })}>
              Pull changes
            </button>
          </p>
        ) : null}
      </div>

      {kids.length ? (
        <div className="mm-sub">
          <h3>Children ({kids.length})</h3>
          <ul className="mm-list">
            {kids.map((k) => (
              <li key={k.id}>
                <button type="button" className="link" onClick={() => onSelect(k.id)}>
                  {KIND_ICONS[k.kind]} {k.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mm-buttons">
        <button type="button" onClick={() => onAddChild(card.id)}>
          + Child
        </button>
        {!isCentre ? (
          <button type="button" onClick={() => onCentre(card.id)}>
            Make main idea
          </button>
        ) : null}
        {!isCentre ? (
          <button type="button" className="danger" onClick={() => onDelete(card.id)}>
            Delete
          </button>
        ) : null}
      </div>
    </section>
  );
}
