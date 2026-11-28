// The idea workspace page: set a prompt and up to three priorities, add ideas,
// and see the AI place them in a 3D space. Only an idea's author can edit or move it;
// anyone can build a new iteration on any idea.

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { io, type Socket } from "socket.io-client";
import {
  AXIS_RANGE,
  LIMITS,
  MAX_AXES,
  MIN_IDEAS_TO_PLOT,
  type WorkspaceState,
  type WsAck,
  type WsClientEvents,
  type WsIdea,
  type WsServerEvents,
} from "@idea-collider/shared/workspace";
import { Space, type ViewMode } from "./Space";
import { SampleSection } from "./Samples";

const socket: Socket<WsServerEvents, WsClientEvents> = io("/workspace");

const STORAGE_KEY = "idea-space-user";

function loadUser(): { userId: string; name: string } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as { userId: string; name: string }) : null;
  } catch {
    return null;
  }
}

function saveUser(user: { userId: string; name: string }) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
  } catch {
    // Private browsing: the user simply rejoins next time.
  }
}

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

export function App() {
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [connected, setConnected] = useState(socket.connected);
  const [user, setUser] = useState<{ userId: string; name: string } | null>(null);
  const [mode, setMode] = useState<ViewMode>("3d");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const join = (name: string, userId?: string) =>
      socket.emit("ws:join", { name, userId }, (res) => {
        setUser(res);
        saveUser(res);
      });
    const onConnect = () => {
      setConnected(true);
      const saved = loadUser();
      if (saved) join(saved.name, saved.userId);
    };
    const onDisconnect = () => setConnected(false);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("ws:state", setState);
    if (socket.connected) onConnect();
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("ws:state", setState);
    };
  }, []);

  const join = (name: string) =>
    socket.emit("ws:join", { name }, (res) => {
      setUser(res);
      saveUser(res);
    });

  const ideas = state?.ideas ?? [];
  const selected = ideas.find((i) => i.id === selectedId) ?? null;
  const hovered = hover ? ideas.find((i) => i.id === hover.id) ?? null : null;

  if (!user) return <JoinScreen connected={connected} onJoin={join} />;
  if (!state) return <div className="loading">Connecting…</div>;

  const ready = state.prompt !== "" && state.axes.length > 0;

  return (
    <div className="shell">
      <aside className="panel">
        <header className="brand">
          <div className="brand-mark" aria-hidden />
          <div>
            <div className="brand-name">Idea Space</div>
            <div className="brand-sub">
              {state.userCount} {state.userCount === 1 ? "person" : "people"} · {ideas.length}{" "}
              {ideas.length === 1 ? "idea" : "ideas"}
            </div>
          </div>
          <span className={`chip ${state.aiAvailable ? "chip-on" : ""}`}>
            {state.aiAvailable ? "AI placement" : "Estimates only"}
          </span>
        </header>

        {/* Remount when the prompt is set or cleared elsewhere (another person, or a sample load), so the form follows it. */}
        <ProjectSection key={state.prompt === "" ? "empty" : "set"} state={state} />

        <SampleSection state={state} onSelect={setSelectedId} />

        {ready && selected && (
          <SelectedSection
            key={selected.id}
            idea={selected}
            axes={state.axes}
            ideas={ideas}
            mine={selected.authorId === user.userId}
            onClose={() => setSelectedId(null)}
            onSelect={setSelectedId}
          />
        )}

        {ready && <AddSection />}

        {ready && (
          <IdeaList ideas={ideas} axes={state.axes} userId={user.userId} selectedId={selectedId} onSelect={setSelectedId} />
        )}

        <footer className="panel-foot">
          <span>Signed in as {user.name}</span>
          <button
            className="link"
            onClick={() => {
              if (confirm("Clear the prompt, priorities and every idea to start a new project?")) socket.emit("ws:reset");
            }}
          >
            New project
          </button>
        </footer>
      </aside>

      <main className="stage">
        <div className="stage-top">
          <div className="stage-prompt">
            <span className="eyebrow">Prompt</span>
            <span>{state.prompt || "No prompt yet"}</span>
          </div>
          <div className="segmented" role="group" aria-label="View">
            <button className={mode === "3d" ? "on" : ""} onClick={() => setMode("3d")}>
              3D
            </button>
            <button className={mode === "2d" ? "on" : ""} onClick={() => setMode("2d")}>
              2D
            </button>
          </div>
        </div>

        <Space axes={state.axes} ideas={ideas} mode={mode} selectedId={selectedId} onSelect={setSelectedId} onHover={setHover} />

        {ready && !state.calibrated && (
          <div className="stage-note">
            {ideas.length < MIN_IDEAS_TO_PLOT
              ? `Plotting starts at ${MIN_IDEAS_TO_PLOT} ideas · ${ideas.length} of ${MIN_IDEAS_TO_PLOT}`
              : "Placing the first round…"}
          </div>
        )}
        {!ready && <div className="stage-note">Set a prompt and up to three priorities to build the space.</div>}

        <div className="legend">
          <span>
            <i className="dot dot-original" /> Idea
          </span>
          <span>
            <i className="dot dot-iteration" /> Iteration
          </span>
          <span>
            <i className="dot dot-estimate" /> Estimated spot
          </span>
          <span className="legend-hint">{mode === "3d"
              ? "Drag to rotate · scroll to zoom"
              : `Fainter = further back${state.axes[2] ? ` on ${state.axes[2]}` : ""}`}</span>
        </div>

        {hovered && hover && hovered.id !== selectedId && (
          <div className="hovercard" style={{ left: hover.x + 16, top: hover.y + 12 }}>
            <div className="hovercard-title">{hovered.title}</div>
            {hovered.details && <div className="hovercard-body">{hovered.details}</div>}
            <Coordinates idea={hovered} axes={state.axes} />
            <div className="hovercard-meta">by {hovered.authorName}</div>
          </div>
        )}
      </main>
    </div>
  );
}

// ---------- Join ----------

function JoinScreen({ connected, onJoin }: { connected: boolean; onJoin: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="join">
      <form
        className="join-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onJoin(name);
        }}
      >
        <div className="brand-mark brand-mark-lg" aria-hidden />
        <h1>Idea Space</h1>
        <p className="muted">Put every idea on the priorities that matter, and see where it lands.</p>
        <label className="field">
          <span>Your name</span>
          <input autoFocus maxLength={LIMITS.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam" />
        </label>
        <button className="primary" disabled={!connected || !name.trim()}>
          {connected ? "Enter" : "Connecting…"}
        </button>
      </form>
    </div>
  );
}

// ---------- Prompt and priorities ----------

function ProjectSection({ state }: { state: WorkspaceState }) {
  const empty = state.prompt === "";
  const [editing, setEditing] = useState(empty);
  const [prompt, setPrompt] = useState(state.prompt);
  const [axes, setAxes] = useState<string[]>(() => padAxes(state.axes));
  const [error, setError] = useState("");

  useEffect(() => {
    if (!editing) {
      setPrompt(state.prompt);
      setAxes(padAxes(state.axes));
    }
  }, [state.prompt, state.axes, editing]);
  useEffect(() => {
    if (state.prompt === "") setEditing(true);
  }, [state.prompt]);

  if (!editing) {
    return (
      <section className="section">
        <div className="section-head">
          <h2>Priorities</h2>
          <button className="link" onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
        <ol className="axis-list">
          {state.axes.map((axis, i) => (
            <li key={axis}>
              <span className="axis-key">{["X", "Y", "Z"][i]}</span>
              {axis}
            </li>
          ))}
        </ol>
      </section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const chosen = axes.map((a) => a.trim()).filter(Boolean);
    socket.emit("ws:setup", { prompt, axes: chosen }, (res: WsAck) => {
      if (res.ok) {
        setError("");
        setEditing(false);
      } else setError(res.error);
    });
  };

  return (
    <form className="section" onSubmit={submit}>
      <div className="section-head">
        <h2>{empty ? "Set up the space" : "Edit the space"}</h2>
        {!empty && (
          <button type="button" className="link" onClick={() => setEditing(false)}>
            Cancel
          </button>
        )}
      </div>
      <label className="field">
        <span>Prompt</span>
        <textarea rows={2} maxLength={LIMITS.prompt} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. Make Week 5 less miserable" />
      </label>
      <div className="field">
        <span>Priorities · up to {MAX_AXES}, one per axis</span>
        {axes.map((axis, i) => (
          <div className="axis-input" key={i}>
            <span className="axis-key">{["X", "Y", "Z"][i]}</span>
            <input
              maxLength={LIMITS.axis}
              value={axis}
              placeholder={["e.g. Low cost", "e.g. Fun", "e.g. Quick to start"][i]}
              onChange={(e) => setAxes(axes.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </div>
        ))}
      </div>
      {!empty && <p className="hint">Changing the priorities re-plots every idea.</p>}
      {error && <p className="error">{error}</p>}
      <button className="primary">{empty ? "Create space" : "Save and re-plot"}</button>
    </form>
  );
}

function padAxes(axes: string[]): string[] {
  return [...axes, "", "", ""].slice(0, MAX_AXES);
}

// ---------- Add, edit and iterate ----------

function IdeaForm({
  submitLabel,
  initial,
  detailsLabel,
  onSubmit,
  onCancel,
}: {
  submitLabel: string;
  initial?: { title: string; details: string };
  detailsLabel: string;
  onSubmit: (title: string, details: string, done: (res: WsAck) => void) => void;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [details, setDetails] = useState(initial?.details ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="idea-form"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        onSubmit(title, details, (res) => {
          setBusy(false);
          if (res.ok) {
            setError("");
            if (!initial) {
              setTitle("");
              setDetails("");
            }
          } else setError(res.error);
        });
      }}
    >
      <label className="field">
        <span>Title</span>
        <input maxLength={LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>
          {detailsLabel}
          <em className="count">
            {details.length}/{LIMITS.details}
          </em>
        </span>
        <textarea rows={3} maxLength={LIMITS.details} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !title.trim()}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function AddSection() {
  return (
    <section className="section">
      <div className="section-head">
        <h2>New idea</h2>
      </div>
      <IdeaForm
        submitLabel="Add idea"
        detailsLabel="Details · shown on hover"
        onSubmit={(title, details, done) => socket.emit("ws:add", { title, details }, done)}
      />
    </section>
  );
}

function SelectedSection({
  idea,
  axes,
  ideas,
  mine,
  onClose,
  onSelect,
}: {
  idea: WsIdea;
  axes: string[];
  ideas: WsIdea[];
  mine: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const [action, setAction] = useState<"none" | "edit" | "iterate" | "move">("none");
  const parent = idea.parentId ? ideas.find((i) => i.id === idea.parentId) : undefined;
  const children = ideas.filter((i) => i.parentId === idea.id);

  return (
    <section className="section selected">
      <div className="section-head">
        <h2>Selected idea</h2>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="selected-title">{idea.title}</div>
      <div className="selected-meta">
        by {idea.authorName}
        {mine && " (you)"} · {placementLabel(idea)}
      </div>
      {idea.details && <p className="selected-body">{idea.details}</p>}
      <Coordinates idea={idea} axes={axes} />
      {parent && (
        <p className="relation">
          Builds on{" "}
          <button className="link" onClick={() => onSelect(parent.id)}>
            {parent.title}
          </button>
        </p>
      )}
      {children.length > 0 && (
        <p className="relation">
          {children.length} {children.length === 1 ? "iteration" : "iterations"} built on this
        </p>
      )}

      {action === "none" && (
        <div className="row">
          <button className="primary" onClick={() => setAction("iterate")}>
            Iterate on this
          </button>
          {mine ? (
            <>
              <button className="ghost" onClick={() => setAction("edit")}>
                Edit
              </button>
              {idea.position && (
                <button className="ghost" onClick={() => setAction("move")}>
                  Move
                </button>
              )}
            </>
          ) : (
            <span className="hint">Only {idea.authorName} can edit or move this</span>
          )}
        </div>
      )}

      {action === "move" && mine && idea.position && (
        <PositionForm idea={idea} axes={axes} onDone={() => setAction("none")} />
      )}

      {action === "edit" && mine && (
        <IdeaForm
          submitLabel="Save"
          initial={{ title: idea.title, details: idea.details }}
          detailsLabel="Details"
          onCancel={() => setAction("none")}
          onSubmit={(title, details, done) =>
            socket.emit("ws:edit", { ideaId: idea.id, title, details }, (res) => {
              done(res);
              if (res.ok) setAction("none");
            })
          }
        />
      )}

      {action === "iterate" && (
        <IdeaForm
          submitLabel="Add iteration"
          detailsLabel="What it adds or changes"
          onCancel={() => setAction("none")}
          onSubmit={(title, details, done) =>
            socket.emit("ws:iterate", { parentId: idea.id, title, details }, (res) => {
              done(res);
              if (res.ok) {
                setAction("none");
                if (res.id) onSelect(res.id);
              }
            })
          }
        />
      )}
    </section>
  );
}

/** Sets an idea's value on each priority by hand, from -10 to 10. */
function PositionForm({ idea, axes, onDone }: { idea: WsIdea; axes: string[]; onDone: () => void }) {
  const [values, setValues] = useState<string[]>(() => axes.map((_, i) => String(idea.position?.[i] ?? 0)));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const parsed = values.map((v) => Number(v));
  const valid = values.every((v) => v.trim() !== "") && parsed.every(Number.isFinite);
  const clamp = (n: number) => Math.max(-AXIS_RANGE, Math.min(AXIS_RANGE, n));

  const send = (position: number[] | null) => {
    setBusy(true);
    socket.emit("ws:move", { ideaId: idea.id, position }, (res: WsAck) => {
      setBusy(false);
      if (res.ok) {
        setError("");
        onDone();
      } else setError(res.error);
    });
  };

  return (
    <form
      className="idea-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) send(parsed.map(clamp));
      }}
    >
      {axes.map((axis, i) => (
        <label className="field" key={axis}>
          <span>{axis}</span>
          <div className="position-input">
            <input
              type="range"
              min={-AXIS_RANGE}
              max={AXIS_RANGE}
              step={0.5}
              value={Number.isFinite(parsed[i]) ? clamp(parsed[i]) : 0}
              onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
            />
            <input
              type="number"
              min={-AXIS_RANGE}
              max={AXIS_RANGE}
              step={0.1}
              value={values[i]}
              onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
              onBlur={() => Number.isFinite(parsed[i]) && setValues(values.map((v, j) => (j === i ? String(clamp(parsed[i])) : v)))}
            />
          </div>
        </label>
      ))}
      <p className="hint">Each value is from −{AXIS_RANGE} to {AXIS_RANGE}.</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !valid}>
          Save position
        </button>
        {idea.placement === "manual" && (
          <button type="button" className="ghost" disabled={busy} onClick={() => send(null)}>
            Back to auto spot
          </button>
        )}
        <button type="button" className="ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------- List and shared bits ----------

function IdeaList({
  ideas,
  axes,
  userId,
  selectedId,
  onSelect,
}: {
  ideas: WsIdea[];
  axes: string[];
  userId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const sorted = useMemo(() => [...ideas].sort((a, b) => b.createdAt - a.createdAt), [ideas]);
  if (ideas.length === 0) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h2>All ideas</h2>
        <span className="muted small">{ideas.length}</span>
      </div>
      <ul className="idea-list">
        {sorted.map((idea) => (
          <li key={idea.id}>
            <button className={`idea-row ${idea.id === selectedId ? "on" : ""}`} onClick={() => onSelect(idea.id)}>
              <i className={`dot ${idea.parentId ? "dot-iteration" : "dot-original"} ${idea.placement === "estimate" ? "dot-hollow" : ""}`} />
              <span className="idea-row-title">{idea.title}</span>
              <span className="idea-row-meta">
                {idea.position ? idea.position.slice(0, axes.length).map(fmt).join(" · ") : placementLabel(idea)}
                {idea.authorId === userId ? " · you" : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Coordinates({ idea, axes }: { idea: WsIdea; axes: string[] }) {
  if (!idea.position) return <div className="coords muted">{placementLabel(idea)}</div>;
  return (
    <dl className="coords">
      {axes.map((axis, i) => (
        <div key={axis}>
          <dt>{axis}</dt>
          <dd>{fmt(idea.position![i])}</dd>
        </div>
      ))}
    </dl>
  );
}

function placementLabel(idea: WsIdea): string {
  switch (idea.placement) {
    case "waiting":
      return "Waiting for the first round";
    case "placing":
      return "Placing…";
    case "estimate":
      return "Estimated spot";
    case "ai":
      return "Placed by AI";
    case "manual":
      return "Placed by hand";
  }
}
