// The take-home page at /s/<sessionId>: every collision kept in the session.
// It asks the server (GET /api/sessions/<id>), and falls back to what this
// phone saw itself when the server can't be reached. Owner: Agent B.

import { useEffect, useState } from "react";
import type { Idea } from "@idea-collider/shared/protocol";
import { SOURCE_LABEL, type KeptLog } from "./logic";
import { loadTakeHome, type TakeHomeSource } from "./takeHomeData";

function Ingredient({ idea }: { idea: Idea }) {
  const tag = SOURCE_LABEL[idea.source];
  return (
    <div className="ingredient">
      {tag && <span className="tag">{tag}</span>}
      <span>{idea.text}</span>
    </div>
  );
}

export function TakeHome({ sessionId, storage }: { sessionId: string; storage: Storage | null }) {
  const [result, setResult] = useState<{ source: TakeHomeSource; log: KeptLog } | null>(null);

  useEffect(() => {
    let live = true;
    void loadTakeHome(sessionId, storage).then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, [sessionId, storage]);

  if (!result) {
    return (
      <div className="shell">
        <main className="screen center">
          <div className="pulse" aria-hidden />
          <p className="muted">Loading the kept ideas…</p>
        </main>
      </div>
    );
  }

  const { log, source } = result;
  const ordered = [...log.collisions].sort((x, y) => {
    if (x.id === log.winnerId) return -1;
    if (y.id === log.winnerId) return 1;
    return 0; // otherwise keep the order they were kept in
  });

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">Idea Collider</span>
      </header>
      <main className="screen stack-lg">
        <div>
          <h1 className="page-title">Kept ideas</h1>
          {log.challenge && <p className="muted">{log.challenge}</p>}
        </div>
        {source === "phone" && ordered.length > 0 && (
          <p className="hint warn">Can't reach the game right now, so this is what your phone saw.</p>
        )}
        {ordered.length === 0 ? (
          <p className="muted">
            {source === "server" ? "Nothing was kept in this session." : "Can't reach the game, and this phone has no saved ideas for this session."}
          </p>
        ) : (
          <ol className="kept-list">
            {ordered.map((c) => {
              const winner = c.id === log.winnerId;
              return (
                <li key={c.id} className={`collision${winner ? " winner" : ""}`}>
                  {winner && <span className="tag tag-mine">Winner</span>}
                  <Ingredient idea={c.a} />
                  <span className="times" aria-label="collides with">
                    ×
                  </span>
                  <Ingredient idea={c.b} />
                  {c.aiLine && <p className="ai-line">{c.aiLine}</p>}
                  {winner && log.authors.length > 0 && <p className="small muted">by {log.authors.join(" & ")}</p>}
                </li>
              );
            })}
          </ol>
        )}
        <p className="hint">Screenshot this page to keep it.</p>
      </main>
    </div>
  );
}
