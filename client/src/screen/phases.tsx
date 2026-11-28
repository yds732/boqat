// One view per phase (section 3 of CLAUDE.md). Each fills the screen and shows one thing at a time.

import { useEffect, useState } from "react";
import type { Collision, RevealPayload, ScreenState } from "@idea-collider/shared/protocol";
import { crashConfetti, revealConfetti } from "./effects";
import { CollisionSummary, Countdown, Ingredient, QR } from "./parts";
import { play } from "./sound";
import { keepShare } from "./time";

/** When the cards meet, in ms. Matches the fly-in animation in screen.css. */
const IMPACT_MS = 450;

export function Lobby({ s }: { s: ScreenState }) {
  return (
    <section className="phase lobby">
      <div className="lobby-text">
        <div className="eyebrow">Today's challenge</div>
        <h1 className="challenge-big">{s.challenge}</h1>
        <div className="join-steps">
          <p>Scan to join. Think alone. Nobody sees your ideas.</p>
          <p className="join-url">{s.joinUrl}</p>
        </div>
        <div className="joined">
          <span className="joined-count">{s.playerCount}</span> joined
        </div>
      </div>
      <div className="lobby-side">
        <QR url={s.joinUrl} size={600} />
        <EarlierWall wall={s.wall} />
      </div>
    </section>
  );
}

/** Between sessions, cycle through collisions kept by earlier groups. */
function EarlierWall({ wall }: { wall: Collision[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (wall.length < 2) return;
    const id = setInterval(() => setI((n) => n + 1), 6000);
    return () => clearInterval(id);
  }, [wall.length]);
  if (wall.length === 0) return null;
  const c = wall[i % wall.length];
  return (
    <div className="earlier">
      <div className="earlier-label">Kept by an earlier group</div>
      <div key={c.id} className="earlier-item">
        <CollisionSummary c={c} size="s" />
      </div>
    </div>
  );
}

export function Write({ s }: { s: ScreenState }) {
  return (
    <section className="phase write">
      <div className="pulse" aria-hidden />
      <div className="idea-count">{s.ideaCount}</div>
      <div className="idea-label">{s.ideaCount === 1 ? "idea" : "ideas"} so far</div>
      <Countdown endsAt={s.endsAt} className="write-countdown" />
      <p className="write-hint">Eyes on your own phone. Write alone.</p>
    </section>
  );
}

function CollisionStage({ c }: { c: Collision }) {
  const [hit, setHit] = useState(false);

  useEffect(() => {
    // Timers (not direct calls) so React's dev double-mount doesn't play everything twice.
    const w = setTimeout(() => play("whoosh"), 0);
    const t = setTimeout(() => {
      play("crash");
      crashConfetti();
      setHit(true);
    }, IMPACT_MS);
    return () => {
      clearTimeout(w);
      clearTimeout(t);
    };
  }, []);

  return (
    <div className={`stage ${hit ? "shake" : ""}`}>
      <div className={`card fly-left ${hit ? "smashed" : ""}`}>
        <Ingredient idea={c.a} />
      </div>
      <div className={`card fly-right ${hit ? "smashed" : ""}`}>
        <Ingredient idea={c.b} />
      </div>
      {hit && (
        <div className="merged">
          <div className={`merged-pair ${c.a.text.length + c.b.text.length > 40 ? "long" : ""}`}>
            <Ingredient idea={c.a} />
            <span className="times">×</span>
            <Ingredient idea={c.b} />
          </div>
          <div className={`ai-line ${c.aiLine ? "show" : ""}`}>{c.aiLine ?? "\u00a0"}</div>
          <div className="stamp-slot">
            {c.kept !== undefined && <div className={`stamp ${c.kept ? "kept" : "binned"}`}>{c.kept ? "KEPT" : "BINNED"}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function VoteBar({ c, endsAt }: { c: Collision; endsAt: number | null }) {
  const share = keepShare(c);
  return (
    <div className="votebar-wrap">
      <div className="votebar-labels">
        <span className="vote-keep">KEEP {c.keep}</span>
        {c.kept === undefined && <Countdown endsAt={endsAt} className="vote-countdown" />}
        <span className="vote-bin">{c.bin} BIN</span>
      </div>
      <div className="votebar">
        <div className="votebar-keep" style={{ width: `${share * 100}%` }} />
        <div className="votebar-bin" />
      </div>
    </div>
  );
}

function Wall({ wall }: { wall: Collision[] }) {
  return (
    <aside className="wall">
      <h2>
        Kept <span className="wall-count">{wall.length}</span>
      </h2>
      {wall.length === 0 && <p className="wall-empty">Collisions the room keeps land here.</p>}
      <ol>
        {[...wall].reverse().map((c) => (
          <li key={c.id} className="wall-item">
            <CollisionSummary c={c} size="s" />
          </li>
        ))}
      </ol>
    </aside>
  );
}

export function Collide({
  s,
  current,
  onCollide,
}: {
  s: ScreenState;
  current: Collision | null;
  onCollide: () => void;
}) {
  // Play a sound when the room's verdict lands on the current collision.
  const verdict = current?.kept;
  useEffect(() => {
    if (verdict === true) play("keep");
    if (verdict === false) play("bin");
  }, [current?.id, verdict]);

  return (
    <section className="phase collide">
      <div className="collide-main">
        {current ? (
          <>
            <CollisionStage key={current.id} c={current} />
            <VoteBar c={current} endsAt={s.endsAt} />
          </>
        ) : (
          <div className="collide-ready">
            <div className="ready-count">{s.ideaCount}</div>
            <div className="ready-label">ideas loaded. Ready to collide.</div>
          </div>
        )}
        <button
          type="button"
          className="collide-button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCollide}
        >
          COLLIDE
        </button>
      </div>
      <Wall wall={s.wall} />
    </section>
  );
}

export function Final({ s }: { s: ScreenState }) {
  const top = s.final ?? [];
  return (
    <section className="phase final">
      <div className="final-head">
        <h1>Pick the winner on your phone</h1>
        <Countdown endsAt={s.endsAt} className="final-countdown" />
      </div>
      {top.length === 0 ? (
        <p className="empty">No collisions were kept this round.</p>
      ) : (
        <div className="final-cards">
          {top.map((c, i) => (
            <div key={c.id} className="final-card">
              <div className="final-rank">{i + 1}</div>
              <CollisionSummary c={c} size="m" />
              <div className="final-share">{Math.round(keepShare(c) * 100)}% kept</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function authorLine(authors: string[]): string {
  if (authors.length === 0) return "A pair of wildcards";
  if (authors.length === 1) return `${authors[0]} + a wildcard`;
  return authors.join(" + ");
}

export function Reveal({ reveal }: { reveal: RevealPayload | null }) {
  useEffect(() => {
    if (!reveal) return;
    const t = setTimeout(() => {
      play("reveal");
      revealConfetti();
    }, 0);
    return () => clearTimeout(t);
  }, [reveal?.collision.id]);

  if (!reveal) {
    return (
      <section className="phase reveal">
        <h1 className="reveal-wait">And the winner is…</h1>
      </section>
    );
  }
  return (
    <section className="phase reveal">
      <div className="eyebrow">The winning collision</div>
      <div className="reveal-card">
        <CollisionSummary c={reveal.collision} size="l" />
      </div>
      <div className="reveal-authors">{authorLine(reveal.authors)}</div>
      <p className="reveal-close">Neither of you had this idea. Together you did.</p>
    </section>
  );
}

export function Done({ s }: { s: ScreenState }) {
  return (
    <section className="phase done">
      <div className="done-text">
        <h1>That's a wrap</h1>
        <p className="done-count">
          <span>{s.wall.length}</span> {s.wall.length === 1 ? "collision" : "collisions"} kept
        </p>
        <p>Scan to take every kept collision home.</p>
      </div>
      <QR url={s.takeHomeUrl ?? s.joinUrl} size={520} />
    </section>
  );
}
