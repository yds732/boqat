// The idea workspace page: set a prompt and up to three priorities, add ideas,
// and see the AI place them in a 3D space. Anyone can edit, move or link any idea,
// and build a new iteration on one or several ideas at once. Links are arrows from
// an idea to the one it inspired.

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { io, type Socket } from "socket.io-client";
import {
  AXIS_RANGE,
  BLEND,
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
import type { TitleMode } from "./labels";
import { BlendSection, DEFAULT_WEIGHT, ReadmeModal, Recipe } from "./Blend";
import { SampleSection } from "./Samples";

// Connects only once the page is listening (see App), so the state the server
// sends straight after connecting can't arrive before anyone hears it.
const socket: Socket<WsServerEvents, WsClientEvents> = io("/workspace", { autoConnect: false });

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
  const [titles, setTitles] = useState<TitleMode>("less");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** The idea whose inspirations are shown, with everything else greyed out. */
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Blend weights (1..100) for selected ideas, kept while they stay selected. */
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [readmeId, setReadmeId] = useState<string | null>(null);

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
    else socket.connect();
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
  // Ideas can't be deleted, but a new project clears them all.
  const liveSelection = selectedIds.filter((id) => ideas.some((i) => i.id === id));
  const selected = liveSelection.length === 1 ? ideas.find((i) => i.id === liveSelection[0])! : null;
  const selectedMany = liveSelection.length > 1 ? liveSelection.map((id) => ideas.find((i) => i.id === id)!) : [];
  const hovered = hover ? ideas.find((i) => i.id === hover.id) ?? null : null;
  const focusIdea = focusId ? ideas.find((i) => i.id === focusId) ?? null : null;
  const focus = useMemo(() => (focusIdea ? inspirationsOf(focusIdea.id, ideas) : null), [focusIdea, ideas]);
  const readmeIdea = readmeId ? ideas.find((i) => i.id === readmeId && i.final) ?? null : null;
  // Two to four selected ideas can be blended: they become the tray, weighted.
  const tray = selectedMany.length >= BLEND.min ? selectedMany.map((i) => ({ id: i.id, weight: weights[i.id] ?? DEFAULT_WEIGHT })) : [];

  /** A plain click selects just that idea; with `add`, it toggles it in the selection. */
  const select = (id: string | null, add = false) => {
    if (id === null) {
      if (!add) setSelectedIds([]);
      return;
    }
    if (add) setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
    else setSelectedIds([id]);
  };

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

        <SampleSection state={state} onSelect={(id) => select(id)} />

        {ready && selected && (
          <SelectedSection
            key={selected.id}
            idea={selected}
            axes={state.axes}
            ideas={ideas}
            mine={selected.authorId === user.userId}
            focused={focusId === selected.id}
            onFocus={(on) => setFocusId(on ? selected.id : null)}
            onClose={() => select(null)}
            onSelect={(id) => select(id)}
            onReadme={() => setReadmeId(selected.id)}
          />
        )}

        {ready && selectedMany.length > 0 && (
          <ManySection key={liveSelection.join(",")} selected={selectedMany} onRemove={(id) => select(id, true)} onClose={() => select(null)} onSelect={(id) => select(id)} />
        )}

        {ready && tray.length > 0 && (
          <BlendSection
            tray={tray}
            ideas={ideas}
            onWeight={(id, weight) => setWeights((w) => ({ ...w, [id]: weight }))}
            onEven={() => setWeights({})}
            onRemove={(id) => select(id, true)}
            onSelect={(id) => select(id)}
            onBlend={(sources, done) =>
              socket.emit("ws:blend", { sources: sources.map((t) => ({ ideaId: t.id, weight: t.weight })) }, (res) => {
                done(res);
                if (res.ok && res.id) {
                  setWeights({});
                  select(res.id);
                }
              })
            }
          />
        )}

        {ready && <AddSection />}

        {ready && (
          <IdeaList ideas={ideas} axes={state.axes} userId={user.userId} selectedIds={liveSelection} onSelect={select} />
        )}

        <footer className="panel-foot">
          <span>Signed in as {user.name}</span>
          <a className="link" href="/wrapup.html">
            Wrap up
          </a>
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
          <div className="stage-controls">
            <div className="segmented" role="group" aria-label="Idea titles">
              <button className={titles === "less" ? "on" : ""} onClick={() => setTitles("less")}>
                See less
              </button>
              <button className={titles === "all" ? "on" : ""} onClick={() => setTitles("all")}>
                See all
              </button>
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
        </div>

        <Space
          axes={state.axes}
          ideas={ideas}
          mode={mode}
          titles={titles}
          selectedIds={liveSelection}
          focus={focus}
          tray={tray}
          onSelect={select}
          onHover={setHover}
        />

        {focusIdea && (
          <div className="focus-banner">
            <span>
              Showing what inspired <strong>{focusIdea.title}</strong>
            </span>
            <button className="link" onClick={() => setFocusId(null)}>
              Show everything
            </button>
          </div>
        )}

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
            <i className="dot dot-blend" /> Blend
          </span>
          <span>
            <i className="dot dot-final" /> Final
          </span>
          <span>
            <i className="dot dot-estimate" /> Estimated spot
          </span>
          <span>
            <i className="arrow-key" /> Inspired
          </span>
          <span className="legend-hint">
            Shift-click several to blend or iterate ·{" "}
            {mode === "3d" ? "Drag to rotate · scroll to zoom" : `Fainter = further back${state.axes[2] ? ` on ${state.axes[2]}` : ""}`}
          </span>
        </div>

        {hovered && hover && !liveSelection.includes(hovered.id) && (
          <div className="hovercard" style={{ left: hover.x + 16, top: hover.y + 12 }}>
            <div className="hovercard-title">{hovered.title}</div>
            {hovered.details && <div className="hovercard-body">{hovered.details}</div>}
            <Coordinates idea={hovered} axes={state.axes} />
            <div className="hovercard-meta">by {hovered.authorName}</div>
          </div>
        )}
      </main>
      {readmeIdea && <ReadmeModal idea={readmeIdea} onClose={() => setReadmeId(null)} />}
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
  focused,
  onFocus,
  onClose,
  onSelect,
  onReadme,
}: {
  idea: WsIdea;
  axes: string[];
  ideas: WsIdea[];
  mine: boolean;
  focused: boolean;
  onFocus: (on: boolean) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onReadme: () => void;
}) {
  const [action, setAction] = useState<"none" | "edit" | "iterate" | "move" | "links">("none");
  const inspiredBy = idea.parentIds.map((id) => ideas.find((i) => i.id === id)).filter((i): i is WsIdea => i !== undefined);
  const inspires = ideas.filter((i) => i.parentIds.includes(idea.id));
  const setFinal = (final: boolean) => {
    socket.emit("ws:final", { ideaId: idea.id, final }, (res) => {
      if (res.ok && final) onReadme();
    });
  };

  return (
    <section className="section selected">
      <div className="section-head">
        <h2>Selected idea</h2>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="selected-title">
        {idea.final && <span className="final-badge">★ Final</span>}
        {idea.title}
      </div>
      <div className="selected-meta">
        by {idea.authorName}
        {mine && " (you)"} · {placementLabel(idea)}
      </div>
      {idea.details && <p className="selected-body">{idea.details}</p>}
      <Coordinates idea={idea} axes={axes} />
      <Recipe idea={idea} ideas={ideas} onSelect={onSelect} />
      <Relation
        label={idea.blend ? "Also inspired by" : "Inspired by"}
        ideas={inspiredBy.filter((p) => !idea.blend?.sources.some((s) => s.ideaId === p.id))}
        onSelect={onSelect}
      />
      <Relation label="Inspired" ideas={inspires} onSelect={onSelect} />

      <button className={`ghost wide ${focused ? "on" : ""}`} onClick={() => onFocus(!focused)}>
        {focused ? "Show everything" : "Show only its inspirations"}
      </button>

      {idea.final ? (
        <div className="row">
          <button className="primary final-on" onClick={onReadme}>
            {idea.readme?.status === "ready" ? "Open README" : "Writing README…"}
          </button>
          <button className="ghost" onClick={() => setFinal(false)}>
            Not final
          </button>
        </div>
      ) : (
        <button className="ghost wide" disabled={idea.blend?.status === "writing"} onClick={() => setFinal(true)}>
          ★ Mark as final idea and write its README
        </button>
      )}

      {action === "none" && (
        <div className="row">
          <button className="primary" onClick={() => setAction("iterate")}>
            Iterate on this
          </button>
          <button className="ghost" onClick={() => setAction("edit")}>
            Edit
          </button>
          {idea.position && !idea.blend && (
            <button className="ghost" onClick={() => setAction("move")}>
              Move
            </button>
          )}
          <button className="ghost" onClick={() => setAction("links")}>
            Links
          </button>
        </div>
      )}

      {action === "move" && idea.position && <PositionForm idea={idea} axes={axes} onDone={() => setAction("none")} />}

      {action === "links" && <LinksForm idea={idea} ideas={ideas} onDone={() => setAction("none")} />}

      {action === "edit" && (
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
            socket.emit("ws:iterate", { parentIds: [idea.id], title, details }, (res) => {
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

function Relation({ label, ideas, onSelect }: { label: string; ideas: WsIdea[]; onSelect: (id: string) => void }) {
  if (ideas.length === 0) return null;
  return (
    <p className="relation">
      {label}{" "}
      {ideas.map((i, n) => (
        <span key={i.id}>
          {n > 0 && ", "}
          <button className="link" onClick={() => onSelect(i.id)}>
            {i.title}
          </button>
        </span>
      ))}
    </p>
  );
}

/** Several ideas selected: build one new idea on all of them. */
function ManySection({
  selected,
  onRemove,
  onClose,
  onSelect,
}: {
  selected: WsIdea[];
  onRemove: (id: string) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const [iterating, setIterating] = useState(false);
  return (
    <section className="section selected">
      <div className="section-head">
        <h2>{selected.length} ideas selected</h2>
        <button className="link" onClick={onClose}>
          Clear
        </button>
      </div>
      <ul className="chips">
        {selected.map((i) => (
          <li key={i.id}>
            <span>{i.title}</span>
            <button className="chip-x" aria-label={`Remove ${i.title} from the selection`} onClick={() => onRemove(i.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      {iterating ? (
        <IdeaForm
          submitLabel="Add iteration"
          detailsLabel="What it takes from each, or adds"
          onCancel={() => setIterating(false)}
          onSubmit={(title, details, done) =>
            socket.emit("ws:iterate", { parentIds: selected.map((i) => i.id), title, details }, (res) => {
              done(res);
              if (res.ok && res.id) onSelect(res.id);
            })
          }
        />
      ) : (
        <button className="primary" onClick={() => setIterating(true)}>
          Iterate on these {selected.length}
        </button>
      )}
      <p className="hint">The new idea gets an arrow from each of these.</p>
    </section>
  );
}

type LinkChoice = "in" | "none" | "out";

/** Every link of one idea, both ways: which ideas inspired it, and which it inspired. */
function LinksForm({ idea, ideas, onDone }: { idea: WsIdea; ideas: WsIdea[]; onDone: () => void }) {
  const others = useMemo(() => ideas.filter((i) => i.id !== idea.id).sort((a, b) => a.title.localeCompare(b.title)), [ideas, idea.id]);
  const [choice, setChoice] = useState<Record<string, LinkChoice>>(() =>
    Object.fromEntries(
      others.map((o) => [o.id, idea.parentIds.includes(o.id) ? "in" : o.parentIds.includes(idea.id) ? "out" : "none"]),
    ),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = () => {
    const pick = (c: LinkChoice) => others.filter((o) => (choice[o.id] ?? "none") === c).map((o) => o.id);
    setBusy(true);
    socket.emit("ws:connect", { ideaId: idea.id, inspiredBy: pick("in"), inspires: pick("out") }, (res: WsAck) => {
      setBusy(false);
      if (res.ok) onDone();
      else setError(res.error);
    });
  };

  if (others.length === 0) return <p className="hint">There are no other ideas to link to yet.</p>;

  return (
    <div className="idea-form">
      <p className="hint">For each idea, choose which way the arrow points, or no link.</p>
      <ul className="links">
        {others.map((o) => (
          <li key={o.id}>
            <span className="links-title">{o.title}</span>
            <div className="segmented small-seg" role="group" aria-label={`Link with ${o.title}`}>
              {(
                [
                  ["in", "→ this", `${o.title} inspired this idea`],
                  ["none", "None", "No link"],
                  ["out", "this →", `This idea inspired ${o.title}`],
                ] as const
              ).map(([value, label, title]) => (
                <button
                  key={value}
                  type="button"
                  title={title}
                  className={(choice[o.id] ?? "none") === value ? "on" : ""}
                  onClick={() => setChoice({ ...choice, [o.id]: value })}
                >
                  {label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy} onClick={save}>
          Save links
        </button>
        <button type="button" className="ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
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
  selectedIds,
  onSelect,
}: {
  ideas: WsIdea[];
  axes: string[];
  userId: string;
  selectedIds: string[];
  onSelect: (id: string, add: boolean) => void;
}) {
  const sorted = useMemo(() => [...ideas].sort((a, b) => b.createdAt - a.createdAt), [ideas]);
  if (ideas.length === 0) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h2>All ideas</h2>
        <span className="muted small">Shift-click to select several</span>
      </div>
      <ul className="idea-list">
        {sorted.map((idea) => (
          <li key={idea.id}>
            <button
              className={`idea-row ${selectedIds.includes(idea.id) ? "on" : ""}`}
              aria-pressed={selectedIds.includes(idea.id)}
              // Shift-click would otherwise also select text across the page.
              onMouseDown={(e) => e.shiftKey && e.preventDefault()}
              onClick={(e) => onSelect(idea.id, e.shiftKey || e.metaKey || e.ctrlKey)}
            >
              <i
                className={`dot ${idea.final ? "dot-final" : idea.blend ? "dot-blend" : idea.parentIds.length > 0 ? "dot-iteration" : "dot-original"} ${
                  idea.placement === "estimate" ? "dot-hollow" : ""
                }`}
              />
              <span className="idea-row-title">
                {idea.final && "★ "}
                {idea.title}
              </span>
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

/** An idea plus every idea that led to it, following the arrows back as far as they go. */
function inspirationsOf(id: string, ideas: WsIdea[]): Set<string> {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const seen = new Set<string>([id]);
  const queue = [id];
  while (queue.length > 0) {
    for (const parent of byId.get(queue.shift()!)?.parentIds ?? []) {
      if (!seen.has(parent)) {
        seen.add(parent);
        queue.push(parent);
      }
    }
  }
  return seen;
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
    case "blend":
      return idea.blend?.status === "writing" ? "Blending…" : `Blend of ${idea.blend?.sources.length ?? 0}`;
  }
}
