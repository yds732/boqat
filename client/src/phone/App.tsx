// The phone screens, one per phase in section 3 of CLAUDE.md. Owner: Agent B.

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { takeHomePath, type Collision, type Idea, type PhoneState } from "@idea-collider/shared/protocol";
import type { PhoneClient, Snapshot } from "./client";
import {
  IDEA_COOLDOWN_MS,
  IDEA_MAX,
  NICKNAME_MAX,
  SOURCE_LABEL,
  formatClock,
  isMyCollision,
  mergeIdeas,
  secondsLeft,
  sessionIdFromUrl,
} from "./logic";

/** How long a dropped connection stays silent before the banner appears. */
const BANNER_DELAY_MS = 3000;

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function App({ client }: { client: PhoneClient }) {
  const snap = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const now = useNow(250);

  const longOffline = snap.status !== "online" && snap.offlineSince !== null && now - snap.offlineSince >= BANNER_DELAY_MS;

  if (!snap.identity) return <JoinScreen client={client} snap={snap} cantConnect={longOffline} />;
  if (!snap.state) return <ReturningScreen client={client} snap={snap} longOffline={longOffline} />;

  return (
    <Shell nickname={snap.identity.nickname} state={snap.state} now={now} banner={longOffline}>
      <PhaseScreen client={client} snap={snap} state={snap.state} now={now} />
    </Shell>
  );
}

function PhaseScreen({ client, snap, state, now }: { client: PhoneClient; snap: Snapshot; state: PhoneState; now: number }) {
  const online = snap.status === "online";
  switch (state.phase) {
    case "LOBBY":
      return <LobbyScreen nickname={snap.identity?.nickname ?? ""} challenge={state.challenge} />;
    case "WRITE":
      return <WriteScreen client={client} state={state} pending={snap.pending} online={online} now={now} />;
    case "COLLIDE":
      return <CollideScreen client={client} snap={snap} state={state} online={online} />;
    case "FINAL":
      return <FinalScreen client={client} snap={snap} state={state} online={online} />;
    case "REVEAL":
      return <RevealScreen snap={snap} />;
    case "DONE":
      return <DoneScreen snap={snap} state={state} ideaCount={mergeIdeas(state.myIdeas, snap.pending).length} />;
  }
}

// ---------- Frame ----------

function Shell({ nickname, state, now, banner, children }: { nickname: string; state: PhoneState; now: number; banner: boolean; children: ReactNode }) {
  const left = secondsLeft(state.endsAt, now);
  const timed = state.phase === "WRITE" || state.phase === "COLLIDE" || state.phase === "FINAL";
  return (
    <div className="shell">
      {banner && (
        <div className="banner" role="status">
          Reconnecting… stay on this page.
        </div>
      )}
      <header className="topbar">
        <span className="brand">Idea Collider</span>
        {timed && left !== null ? (
          <span className={`clock${left <= 10 ? " clock-low" : ""}`} aria-label={`${left} seconds left`}>
            {formatClock(left)}
          </span>
        ) : (
          <span className="me">{nickname}</span>
        )}
      </header>
      <main className="screen">{children}</main>
    </div>
  );
}

function Challenge({ text }: { text: string }) {
  if (!text) return null;
  return (
    <section className="challenge">
      <span className="eyebrow">The challenge</span>
      <p>{text}</p>
    </section>
  );
}

// ---------- LOBBY: join ----------

function JoinScreen({ client, snap, cantConnect }: { client: PhoneClient; snap: Snapshot; cantConnect: boolean }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (snap.joining) return;
    setError(await client.join(name));
  }

  return (
    <div className="shell">
      <main className="screen join">
        <h1 className="title">
          Idea
          <br />
          Collider
        </h1>
        <p className="lede">Think alone. Collide together.</p>
        <form onSubmit={submit} className="stack">
          <label htmlFor="nickname" className="label">
            Your nickname
          </label>
          <input
            id="nickname"
            className="field"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            maxLength={NICKNAME_MAX}
            autoComplete="nickname"
            autoCapitalize="words"
            enterKeyHint="go"
            placeholder="e.g. Sam"
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary" disabled={snap.joining || name.trim().length === 0}>
            {snap.joining ? "Joining…" : "Join"}
          </button>
        </form>
        {cantConnect ? (
          <p className="hint warn">Can't reach the game. Join the same Wi-Fi as the big screen, then wait here.</p>
        ) : (
          <p className="hint">Nobody sees your ideas while you write. Names only appear for the winning idea.</p>
        )}
      </main>
    </div>
  );
}

/** A saved player is rejoining (after a reload or lost connection) and no state has arrived yet. */
function ReturningScreen({ client, snap, longOffline }: { client: PhoneClient; snap: Snapshot; longOffline: boolean }) {
  return (
    <div className="shell">
      <main className="screen center">
        <div className="pulse" aria-hidden />
        <h2>Welcome back, {snap.identity?.nickname}</h2>
        <p className="muted">{longOffline ? "Still trying to reach the game. Check you're on the same Wi-Fi as the big screen." : "Getting you back in…"}</p>
        <button className="btn-link" onClick={() => client.forget()}>
          Not {snap.identity?.nickname}? Start over
        </button>
      </main>
    </div>
  );
}

function LobbyScreen({ nickname, challenge }: { nickname: string; challenge: string }) {
  return (
    <div className="center stack-lg">
      <div className="pulse" aria-hidden />
      <h2>You're in, {nickname}!</h2>
      <p className="muted">Waiting for the host to start. Keep this page open.</p>
      <Challenge text={challenge} />
    </div>
  );
}

// ---------- WRITE ----------

function WriteScreen({ client, state, pending, online, now }: { client: PhoneClient; state: PhoneState; pending: Snapshot["pending"]; online: boolean; now: number }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [lastSentAt, setLastSentAt] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);

  // Writing ends when the server moves on, not when this phone's clock says so
  // (phone clocks can be a few seconds out).
  const ideas = mergeIdeas(state.myIdeas, pending);
  const cooldown = Math.max(0, Math.ceil((lastSentAt + IDEA_COOLDOWN_MS - now) / 1000));
  const empty = draft.trim().length === 0;
  const canSend = online && !sending && cooldown === 0 && !empty;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    const sent = draft;
    setSending(true);
    const err = await client.submitIdea(sent);
    setSending(false);
    if (err) {
      setError(err);
    } else {
      // Clear only what was sent: anything typed while it was on its way stays.
      setDraft((d) => (d.startsWith(sent) ? d.slice(sent.length).trimStart() : d));
      setError(null);
      setLastSentAt(Date.now());
    }
    box.current?.focus();
  }

  let label = "Add idea";
  if (sending) label = "Sending…";
  else if (!online) label = "Reconnecting…";
  else if (cooldown > 0) label = `Next idea in ${cooldown}s`;

  return (
    <div className="stack-lg">
      <Challenge text={state.challenge} />
      <form onSubmit={submit} className="stack">
        <label htmlFor="idea" className="label">
          Your idea
        </label>
        <textarea
          id="idea"
          ref={box}
          className="field idea-box"
          value={draft}
          maxLength={IDEA_MAX}
          rows={3}
          enterKeyHint="send"
          placeholder="One short idea at a time"
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="row-between">
          <span className={`counter${draft.length >= IDEA_MAX - 10 ? " counter-near" : ""}`}>
            {draft.length}/{IDEA_MAX}
          </span>
          {error && (
            <span className="error" role="alert">
              {error}
            </span>
          )}
        </div>
        <button className="btn btn-primary" disabled={!canSend}>
          {label}
        </button>
      </form>

      <section>
        <div className="row-between">
          <h3>Your ideas ({ideas.length})</h3>
          <span className="muted small">Only you can see these</span>
        </div>
        {ideas.length === 0 ? (
          <p className="muted">Nothing yet. Quantity beats quality here.</p>
        ) : (
          <ol className="my-ideas">
            {ideas.map((i) => (
              <li key={i.id}>{i.text}</li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

// ---------- COLLIDE ----------

function Ingredient({ idea }: { idea: Idea }) {
  const tag = SOURCE_LABEL[idea.source];
  return (
    <div className="ingredient">
      {tag && <span className="tag">{tag}</span>}
      <span>{idea.text}</span>
    </div>
  );
}

function CollisionCard({ c, line }: { c: Collision; line?: string }) {
  return (
    <div className="collision">
      <Ingredient idea={c.a} />
      <span className="times" aria-label="collides with">
        ×
      </span>
      <Ingredient idea={c.b} />
      {line && <p className="ai-line">{line}</p>}
    </div>
  );
}

function CollideScreen({ client, snap, state, online }: { client: PhoneClient; snap: Snapshot; state: PhoneState; online: boolean }) {
  const c = state.current;
  const lastBuzz = useRef<string | null>(null);

  useEffect(() => {
    if (c && lastBuzz.current !== c.id) {
      lastBuzz.current = c.id;
      // A short buzz for each new collision. Browsers only allow it once the
      // user has tapped the page, and some (iOS) never do.
      try {
        if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(40);
      } catch {
        // Not supported: fine.
      }
    }
  }, [c]);

  if (!c) {
    return (
      <div className="center stack-lg">
        <div className="pulse" aria-hidden />
        <h2>Eyes on the big screen</h2>
        <p className="muted">The next collision is coming. You'll vote here.</p>
      </div>
    );
  }

  // The vote is open while the server gives it a timer: it sets endsAt when the
  // collision appears and clears it when voting closes.
  const voted = snap.votes[c.id];
  const closed = c.kept !== undefined || state.endsAt === null;

  let status: ReactNode = "Keep it or bin it?";
  if (c.kept === true) status = <strong className="keep-text">Kept! It's on the wall.</strong>;
  else if (c.kept === false) status = <strong className="bin-text">Binned.</strong>;
  else if (voted) status = `You voted ${voted.toUpperCase()}. Watch the big screen.`;
  else if (closed) status = "Voting's closed. The host decides.";
  else if (!online) status = "Reconnecting…";

  // The buttons sit at the bottom of the screen, so a late AI line can't move them mid-tap.
  return (
    <div className="stack-lg fill">
      <CollisionCard c={c} line={c.aiLine ?? snap.lines[c.id]} />
      <p className="status" aria-live="polite">
        {status}
      </p>
      <div className="vote-row dock">
        <button
          className={`btn-vote btn-keep${voted === "keep" ? " chosen" : ""}${voted === "bin" ? " faded" : ""}`}
          disabled={!online || !!voted || closed}
          onClick={() => client.vote(c.id, "keep")}
        >
          Keep
        </button>
        <button
          className={`btn-vote btn-bin${voted === "bin" ? " chosen" : ""}${voted === "keep" ? " faded" : ""}`}
          disabled={!online || !!voted || closed}
          onClick={() => client.vote(c.id, "bin")}
        >
          Bin
        </button>
      </div>
    </div>
  );
}

// ---------- FINAL ----------

function FinalScreen({ client, snap, state, online }: { client: PhoneClient; snap: Snapshot; state: PhoneState; online: boolean }) {
  // Open for as long as the server stays in FINAL.
  const options = state.final ?? [];
  const pick = snap.finalPick && options.some((o) => o.id === snap.finalPick) ? snap.finalPick : null;

  if (options.length === 0) {
    return (
      <div className="center stack-lg">
        <div className="pulse" aria-hidden />
        <h2>The final is coming</h2>
        <p className="muted">Watch the big screen.</p>
      </div>
    );
  }

  return (
    <div className="stack-lg">
      <div>
        <h2>Pick the winner</h2>
        <p className="muted">{pick ? "Vote in. Watch the big screen." : "Tap the one you'd actually do."}</p>
      </div>
      <ul className="final-list">
        {options.map((c, i) => (
          <li key={c.id}>
            <button
              className={`final-option${pick === c.id ? " chosen" : ""}${pick && pick !== c.id ? " faded" : ""}`}
              disabled={!online || !!pick}
              onClick={() => client.pickFinal(c.id)}
              aria-pressed={pick === c.id}
            >
              <span className="final-rank">{pick === c.id ? "Your pick" : `Option ${i + 1}`}</span>
              <CollisionCard c={c} line={c.aiLine ?? snap.lines[c.id]} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- REVEAL ----------

function RevealScreen({ snap }: { snap: Snapshot }) {
  const r = snap.reveal;
  if (!r) {
    return (
      <div className="center stack-lg">
        <div className="pulse" aria-hidden />
        <h2>Look up!</h2>
        <p className="muted">The winner is on the big screen.</p>
      </div>
    );
  }
  const mine = isMyCollision(r.collision, snap.identity?.playerId);
  return (
    <div className="stack-lg">
      {mine ? (
        <div className="hero hero-mine">
          <h2>Your idea made the final!</h2>
          <p>Neither of you had this idea. Together you did.</p>
        </div>
      ) : (
        <div className="hero">
          <h2>The winner</h2>
        </div>
      )}
      <CollisionCard c={r.collision} line={r.collision.aiLine ?? snap.lines[r.collision.id]} />
      {r.authors.length > 0 && <p className="authors">by {r.authors.join(" & ")}</p>}
    </div>
  );
}

// ---------- DONE ----------

function DoneScreen({ snap, state, ideaCount }: { snap: Snapshot; state: PhoneState; ideaCount: number }) {
  // Same origin as this page (the server's address may differ from the one this phone used).
  const sessionId = sessionIdFromUrl(state.takeHomeUrl) ?? snap.identity?.sessionId;
  return (
    <div className="center stack-lg">
      <h2>That's a wrap</h2>
      <p className="muted">
        Thanks, {snap.identity?.nickname}. You wrote {ideaCount} {ideaCount === 1 ? "idea" : "ideas"}.
      </p>
      {sessionId && (
        <a className="btn btn-primary" href={takeHomePath(encodeURIComponent(sessionId))}>
          See every kept idea
        </a>
      )}
    </div>
  );
}
