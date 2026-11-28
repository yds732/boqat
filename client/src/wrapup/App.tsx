// The wrap-up page at the end of an Idea Space session: everyone votes each
// idea up or down (net above 0 = kept, below 0 = dropped), the group picks the
// final idea, and write the master document (summary,
// the final idea in full, next steps, kept and dropped ideas). Download it as
// Markdown, copy it, or print it to PDF.

import { useEffect, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { WsIdea } from "@idea-collider/shared/workspace";
import {
  iterationsOf,
  lineage,
  marksFromVotes,
  tally,
  topVoted,
  wrapUpMarkdown,
  wrapUpMarkdownPath,
  type IdeaMark,
  type Vote,
  type Votes,
  type WrapUpState,
  type WuAck,
  type WuClientEvents,
  type WuServerEvents,
} from "@idea-collider/shared/summary";

// Connects only once the page is listening, so the first state isn't missed.
const socket: Socket<WuServerEvents, WuClientEvents> = io("/wrapup", { autoConnect: false });

/** The voter id: the person's Idea Space user id, or a random one saved for this browser. */
function voterId(): string {
  try {
    const user = JSON.parse(localStorage.getItem("idea-space-user") ?? "null") as { userId?: string } | null;
    if (user?.userId) return user.userId;
    let id = localStorage.getItem("wrapup-voter");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("wrapup-voter", id);
    }
    return id;
  } catch {
    return (window as { __voter?: string }).__voter ??= Math.random().toString(36).slice(2);
  }
}
const me = voterId();

const plural = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

export function App() {
  const [state, setState] = useState<WrapUpState | null>(null);
  const [connected, setConnected] = useState(socket.connected);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    socket.on("connect", on);
    socket.on("disconnect", off);
    socket.on("wu:state", setState);
    if (!socket.connected) socket.connect();
    return () => {
      socket.off("connect", on);
      socket.off("disconnect", off);
      socket.off("wu:state", setState);
    };
  }, []);

  const done = (res: WuAck) => setError(res.ok ? "" : res.error);
  const vote = (ideaId: string, v: Vote | 0) => socket.emit("wu:vote", { ideaId, voterId: me, vote: v }, done);
  const pickFinal = (ideaId: string | null) => socket.emit("wu:final", { ideaId }, done);
  const write = () => socket.emit("wu:write", done);

  if (!state) return <div className="loading">{connected ? "Loading…" : "Connecting…"}</div>;

  const ws = state.workspace;
  if (!ws.prompt || ws.ideas.length === 0) {
    return (
      <div className="empty">
        <div className="empty-card">
          <h1>Nothing to wrap up yet</h1>
          <p className="muted">Set a prompt and add some ideas in the Idea Space first.</p>
          <a className="primary" href="/workspace.html">
            Back to the Idea Space
          </a>
        </div>
      </div>
    );
  }

  const final = ws.ideas.find((i) => i.id === state.finalId) ?? null;
  const doc = state.doc && state.doc.finalId === state.finalId ? state.doc : null;
  const stale = state.doc !== null && state.doc.finalId !== state.finalId;
  const ids = ws.ideas.map((i) => i.id);
  const marks = marksFromVotes(state.votes, ids, state.finalId);
  const top = topVoted(state.votes, ids);
  const counts = {
    kept: ws.ideas.filter((i) => marks[i.id] === "kept").length,
    dropped: ws.ideas.filter((i) => marks[i.id] === "dropped").length,
  };
  const voters = new Set(Object.values(state.votes).flatMap((v) => Object.keys(v))).size;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(wrapUpMarkdown(state));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Couldn't copy. Use Download instead.");
    }
  };

  return (
    <div className="wrap">
      <aside className="decide">
        <header className="decide-head">
          <a className="link" href="/workspace.html">
            ← Idea Space
          </a>
          <h1>Wrap up</h1>
          <p className="muted small">
            Vote each idea up or down. More up than down keeps it, more down drops it. Then pick the one you're going with.
          </p>
          <p className="muted small tally-line">
            {counts.kept} kept · {counts.dropped} dropped · {ws.ideas.length - counts.kept - counts.dropped} tied or unvoted ·{" "}
            {plural(voters)} voted
          </p>
        </header>

        <ul className="cards">
          {ws.ideas.map((idea) => (
            <DecideCard
              key={idea.id}
              idea={idea}
              axes={ws.axes}
              mark={marks[idea.id] ?? null}
              votes={state.votes}
              isTop={idea.id === top}
              isFinal={idea.id === state.finalId}
              onVote={(v) => vote(idea.id, v)}
              onFinal={() => pickFinal(idea.id === state.finalId ? null : idea.id)}
            />
          ))}
        </ul>

        <footer className="decide-foot">
          {error && <p className="error">{error}</p>}
          {!final && top && (
            <button className="ghost wide" onClick={() => pickFinal(top)}>
              Make the top-voted idea final
            </button>
          )}
          <button className="primary wide" disabled={!final || state.writing} onClick={write}>
            {state.writing ? "Writing the document…" : doc ? "Write it again" : "Write the document"}
          </button>
          <p className="hint">
            {!final
              ? "Pick a final idea to write the document."
              : ws.aiAvailable
                ? "Claude writes the summary and next steps. It can take up to a minute."
                : "No AI key: the summary and next steps come from a template."}
          </p>
        </footer>
      </aside>

      <main className="paper-wrap">
        <div className="toolbar">
          <a className="ghost" href={wrapUpMarkdownPath} download>
            Download .md
          </a>
          <button className="ghost" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy Markdown"}
          </button>
          <button className="ghost" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
        <article className="paper">
          <h1 className="doc-title">{ws.prompt}</h1>
          <p className="doc-meta">
            {ws.ideas.length} {ws.ideas.length === 1 ? "idea" : "ideas"} from {plural(new Set(ws.ideas.map((i) => i.authorName)).size)} ·
            Priorities:{" "}
            {ws.axes.join(", ")}
          </p>

          {state.writing && <p className="doc-note">Writing the summary and next steps…</p>}
          {stale && !state.writing && <p className="doc-note">The final idea changed. Write the document again to update the next steps.</p>}

          {doc && (
            <section>
              <h2>Summary</h2>
              <p>{doc.writing.summary}</p>
            </section>
          )}

          <section>
            <h2>Final idea</h2>
            {final ? <FinalIdea idea={final} ideas={ws.ideas} axes={ws.axes} votes={state.votes} /> : <p className="faint">No final idea picked yet.</p>}
          </section>

          {doc && (
            <section>
              <h2>Next steps</h2>
              {doc.writing.questions.length > 0 && (
                <>
                  <h3>Questions to answer</h3>
                  <ul>
                    {doc.writing.questions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                </>
              )}
              {doc.writing.hints.length > 0 && (
                <>
                  <h3>Hints</h3>
                  <ul>
                    {doc.writing.hints.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </>
              )}
              {doc.writing.tasks.length > 0 && (
                <>
                  <h3>Tasks</h3>
                  <ol className="tasks">
                    {doc.writing.tasks.map((t) => (
                      <li key={t.title}>
                        <strong>{t.title}</strong>: {t.detail}
                      </li>
                    ))}
                  </ol>
                </>
              )}
              <p className="faint small">{doc.by === "ai" ? "Written by Claude." : "From a template: no AI was available."}</p>
            </section>
          )}

          <IdeaGroup title="Kept by vote" ideas={ws.ideas.filter((i) => marks[i.id] === "kept" && i.id !== state.finalId)} axes={ws.axes} votes={state.votes} />
          <IdeaGroup title="Dropped by vote" ideas={ws.ideas.filter((i) => marks[i.id] === "dropped")} axes={ws.axes} votes={state.votes} />
        </article>
      </main>
    </div>
  );
}

function Scores({ idea, axes }: { idea: WsIdea; axes: string[] }) {
  if (!idea.position) return <span className="faint">not placed yet</span>;
  return (
    <span className="scores">
      {axes.map((a, i) => (
        <span key={a}>
          {a} <b>{fmt(idea.position![i])}</b>
        </span>
      ))}
    </span>
  );
}

function VoteCount({ votes, id }: { votes: Votes; id: string }) {
  const t = tally(votes, id);
  return (
    <span className="votecount">
      ▲ {t.up} ▼ {t.down}
    </span>
  );
}

function DecideCard(props: {
  idea: WsIdea;
  axes: string[];
  mark: IdeaMark | null;
  votes: Votes;
  isTop: boolean;
  isFinal: boolean;
  onVote: (v: Vote | 0) => void;
  onFinal: () => void;
}) {
  const { idea, mark, isFinal, votes } = props;
  const mine = votes[idea.id]?.[me] ?? 0;
  const t = tally(votes, idea.id);
  return (
    <li className={`card ${mark ?? ""} ${isFinal ? "final" : ""}`}>
      <div className="card-title">
        {idea.parentIds.length > 0 && <span className="tag">iteration</span>}
        {props.isTop && <span className="tag tag-top">most votes</span>}
        {idea.title}
      </div>
      {idea.details && <div className="card-body">{idea.details}</div>}
      <div className="card-meta">
        by {idea.authorName} · <Scores idea={idea} axes={props.axes} />
      </div>
      <div className="card-actions">
        <button
          className={`toggle vote ${mine === 1 ? "on-keep" : ""}`}
          aria-pressed={mine === 1}
          aria-label="Vote up"
          onClick={() => props.onVote(mine === 1 ? 0 : 1)}
        >
          ▲ {t.up}
        </button>
        <button
          className={`toggle vote ${mine === -1 ? "on-drop" : ""}`}
          aria-pressed={mine === -1}
          aria-label="Vote down"
          onClick={() => props.onVote(mine === -1 ? 0 : -1)}
        >
          ▼ {t.down}
        </button>
        <span className={`status ${mark ?? "none"}`}>{isFinal ? "" : mark === "kept" ? "kept" : mark === "dropped" ? "dropped" : t.up + t.down ? "tied" : ""}</span>
        <button className={`toggle final-btn ${isFinal ? "on-final" : ""}`} onClick={props.onFinal}>
          {isFinal ? "★ Final idea" : "Make final"}
        </button>
      </div>
    </li>
  );
}

function FinalIdea({ idea, ideas, axes, votes }: { idea: WsIdea; ideas: WsIdea[]; axes: string[]; votes: Votes }) {
  const chain = lineage(ideas, idea.id);
  const its = iterationsOf(ideas, idea.id);
  return (
    <div className="final-idea">
      <h3 className="final-title">{idea.title}</h3>
      <p>{idea.details || <span className="faint">No details written.</span>}</p>
      <dl className="facts">
        <dt>By</dt>
        <dd>{idea.authorName}</dd>
        <dt>Scores</dt>
        <dd>
          <Scores idea={idea} axes={axes} />
        </dd>
        <dt>Votes</dt>
        <dd>
          <VoteCount votes={votes} id={idea.id} />
        </dd>
        {chain.length > 0 && (
          <>
            <dt>Grew from</dt>
            <dd>{chain.map((i) => `${i.title} (${i.authorName})`).join(", ")}</dd>
          </>
        )}
        {its.length > 0 && (
          <>
            <dt>Built on by</dt>
            <dd>{its.map((i) => `${i.title} (${i.authorName})`).join(", ")}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

function IdeaGroup({ title, ideas, axes, votes }: { title: string; ideas: WsIdea[]; axes: string[]; votes: Votes }) {
  return (
    <section>
      <h2>
        {title} ({ideas.length})
      </h2>
      {ideas.length === 0 ? (
        <p className="faint">None.</p>
      ) : (
        <ul className="group">
          {ideas.map((i) => (
            <li key={i.id}>
              <strong>{i.title}</strong> <span className="faint">({i.authorName})</span>
              {i.details && <span>. {i.details}</span>}
              <div className="small">
                <Scores idea={i} axes={axes} /> · <VoteCount votes={votes} id={i.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
