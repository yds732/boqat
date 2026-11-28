// The left panel: idea status counts, votes and Keep / Maybe / Dim on every
// 3D idea, and the tray of ideas not yet on the map. Votes suggest the mark;
// a mark set by hand sticks until someone presses "Use vote".

import { useState } from "react";
import { cardForIdea, effectiveMark, tally, type Mark, type MindMapState } from "@idea-collider/shared/mindmap";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { IDEA_DRAG_TYPE } from "./MapCanvas";

const MARK_LABEL: Record<Mark, string> = { keep: "Keep", maybe: "Maybe", dim: "Dim" };
const GROUP_LABEL: Record<Mark, string> = { keep: "Kept", maybe: "Maybe", dim: "Dimmed" };

interface Props {
  state: MindMapState;
  userId: string;
  onVote: (ideaId: string, vote: 1 | -1 | 0) => void;
  onMark: (ideaId: string, mark: Mark | null) => void;
  onIncludeMaybe: (on: boolean) => void;
  onBuild: () => void;
  onClear: () => void;
  onAddIdea: (ideaId: string) => void;
  onNewCard: () => void;
}

export function Tray({ state, userId, onVote, onMark, onIncludeMaybe, onBuild, onClear, onAddIdea, onNewCard }: Props) {
  const [showDim, setShowDim] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const ideas = state.workspace.ideas;
  const mark = (id: string) => effectiveMark(state, id);
  const groups: Record<Mark, WsIdea[]> = { keep: [], maybe: [], dim: [] };
  for (const i of ideas) groups[mark(i.id)].push(i);
  const built = state.cards.length > 0;

  return (
    <aside className="mm-tray" aria-label="Ideas">
      <section className="mm-status">
        <h2>Idea status</h2>
        {(["keep", "maybe", "dim"] as Mark[]).map((m) => (
          <div key={m} className="mm-status-row">
            <span className={`dot ${m}`} aria-hidden="true" />
            {GROUP_LABEL[m]}
            <span className="count">{groups[m].length}</span>
          </div>
        ))}
        <label className="mm-toggle">
          <input type="checkbox" checked={state.includeMaybe} onChange={(e) => onIncludeMaybe(e.target.checked)} />
          Include Maybe ideas in the map
        </label>
      </section>

      <section className="mm-actions">
        {!built ? (
          <button type="button" className="primary" disabled={state.building || groups.keep.length + (state.includeMaybe ? groups.maybe.length : 0) === 0} onClick={onBuild}>
            {state.building ? "Building the map…" : "Build map"}
          </button>
        ) : (
          <>
            <button type="button" onClick={onNewCard}>
              + New card
            </button>
            <button
              type="button"
              className={confirmClear ? "danger" : "quiet"}
              onClick={() => (confirmClear ? (onClear(), setConfirmClear(false)) : setConfirmClear(true))}
              onBlur={() => setConfirmClear(false)}
            >
              {confirmClear ? "Click again to throw the map away" : "Start the map again"}
            </button>
          </>
        )}
        {!built && ideas.length > 0 && groups.keep.length === 0 ? <p className="hint">Vote ideas up, or mark them Keep, then build the map.</p> : null}
        {ideas.length === 0 ? (
          <p className="hint">
            No ideas yet. <a href="/workspace.html">Add some in Explore</a> first.
          </p>
        ) : null}
      </section>

      {(["keep", "maybe", "dim"] as Mark[]).map((m) => {
        const list = groups[m];
        if (!list.length) return null;
        const collapsed = m === "dim" && !showDim;
        return (
          <section key={m} className={`mm-group ${m}`}>
            <h3>
              <span className={`dot ${m}`} aria-hidden="true" /> {GROUP_LABEL[m]} ({list.length})
              {m === "dim" ? (
                <button type="button" className="link" onClick={() => setShowDim((s) => !s)}>
                  {showDim ? "hide" : "show"}
                </button>
              ) : null}
            </h3>
            {collapsed
              ? null
              : list.map((idea) => (
                  <IdeaRow
                    key={idea.id}
                    idea={idea}
                    state={state}
                    userId={userId}
                    onVote={onVote}
                    onMark={onMark}
                    onAdd={built ? () => onAddIdea(idea.id) : undefined}
                  />
                ))}
          </section>
        );
      })}
    </aside>
  );
}

function IdeaRow({
  idea,
  state,
  userId,
  onVote,
  onMark,
  onAdd,
}: {
  idea: WsIdea;
  state: MindMapState;
  userId: string;
  onVote: Props["onVote"];
  onMark: Props["onMark"];
  onAdd?: () => void;
}) {
  const t = tally(state.votes, idea.id);
  const mine = state.votes[idea.id]?.[userId] ?? 0;
  const m = state.marks[idea.id];
  const current = effectiveMark(state, idea.id);
  const onMap = !!cardForIdea(state.cards, idea.id);
  const isNew = state.builtAt !== null && idea.createdAt > state.builtAt;
  return (
    <div
      className={`mm-idea${onMap ? " on-map" : ""}`}
      draggable={!onMap && !!onAdd}
      onDragStart={(e) => {
        e.dataTransfer.setData(IDEA_DRAG_TYPE, idea.id);
        e.dataTransfer.effectAllowed = "copy";
      }}
    >
      <div className="mm-idea-head">
        <span className="mm-idea-title">{idea.title}</span>
        {isNew ? <span className="badge new">New</span> : null}
        {onMap ? <span className="badge">On map</span> : null}
      </div>
      <div className="mm-idea-by">{idea.authorName}</div>
      <div className="mm-idea-controls">
        <span className="votes" role="group" aria-label="Vote">
          <button type="button" className={mine === 1 ? "on" : ""} aria-pressed={mine === 1} onClick={() => onVote(idea.id, mine === 1 ? 0 : 1)} title="Vote up">
            ▲ {t.up}
          </button>
          <button type="button" className={mine === -1 ? "on" : ""} aria-pressed={mine === -1} onClick={() => onVote(idea.id, mine === -1 ? 0 : -1)} title="Vote down">
            ▼ {t.down}
          </button>
        </span>
        <span className="marks" role="group" aria-label="Mark">
          {(["keep", "maybe", "dim"] as Mark[]).map((k) => (
            <button key={k} type="button" className={`${k}${current === k ? " on" : ""}`} aria-pressed={current === k} onClick={() => onMark(idea.id, k)}>
              {MARK_LABEL[k]}
            </button>
          ))}
        </span>
      </div>
      {m?.override ? (
        <div className="mm-idea-note">
          Set by hand (votes say {MARK_LABEL[m.suggested]}).{" "}
          <button type="button" className="link" onClick={() => onMark(idea.id, null)}>
            Use vote
          </button>
        </div>
      ) : null}
      {onAdd && !onMap ? (
        <button type="button" className="link add" onClick={onAdd}>
          Add to map
        </button>
      ) : null}
    </div>
  );
}
