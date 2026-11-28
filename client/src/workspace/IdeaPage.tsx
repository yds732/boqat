// The idea page: a full page over the point space for discussing one idea at
// length. Title, details, pros and cons, each written in Markdown with a
// preview. Anyone can edit it. Saving the title or details places the idea
// again; pros and cons never move it.

import { useEffect, useRef, useState } from "react";
import { LIMITS, type WsAck, type WsIdea } from "@idea-collider/shared/workspace";
import { Markdown } from "./Blend";

type Field = "title" | "details" | "pros" | "cons";
type Texts = Record<Field, string>;

const textsOf = (idea: WsIdea): Texts => ({
  title: idea.title,
  details: idea.details,
  pros: idea.pros ?? "",
  cons: idea.cons ?? "",
});

const FIELDS: Field[] = ["title", "details", "pros", "cons"];

export function IdeaPage({
  idea,
  onClose,
  onSaveText,
  onSaveNotes,
}: {
  idea: WsIdea;
  onClose: () => void;
  onSaveText: (title: string, details: string) => Promise<WsAck>;
  onSaveNotes: (pros: string, cons: string) => Promise<WsAck>;
}) {
  /** What the idea said when you started (or last saved, or took someone else's change). */
  const [base, setBase] = useState<Texts>(() => textsOf(idea));
  const [draft, setDraft] = useState<Texts>(() => textsOf(idea));
  /** Fields someone else changed while you were editing them. */
  const [clashes, setClashes] = useState<Field[]>([]);
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({ kind: "idle" });

  // Take in other people's changes to fields you haven't touched.
  const latest = textsOf(idea);
  const latestKey = FIELDS.map((f) => latest[f]).join("\u0000");
  useEffect(() => {
    const now = textsOf(idea);
    const nextBase = { ...base };
    const nextDraft = { ...draft };
    const clash: Field[] = [];
    let changed = false;
    for (const f of FIELDS) {
      if (now[f] === base[f]) continue;
      if (draft[f] === base[f] || draft[f] === now[f]) {
        nextDraft[f] = now[f];
        nextBase[f] = now[f];
        changed = true;
      } else clash.push(f);
    }
    if (changed) {
      setBase(nextBase);
      setDraft(nextDraft);
    }
    setClashes(clash);
    // Only when the idea itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestKey]);

  const dirty = FIELDS.some((f) => draft[f] !== base[f]);

  const save = async () => {
    if (!dirty || status.kind === "saving") return;
    setStatus({ kind: "saving" });
    const textChanged = draft.title !== base.title || draft.details !== base.details;
    const notesChanged = draft.pros !== base.pros || draft.cons !== base.cons;
    const results: WsAck[] = [];
    if (textChanged) results.push(await onSaveText(draft.title, draft.details));
    if (notesChanged) results.push(await onSaveNotes(draft.pros, draft.cons));
    const failed = results.find((r): r is { ok: false; error: string } => !r.ok);
    if (failed) {
      setStatus({ kind: "error", text: failed.error });
      return;
    }
    setBase({ ...draft });
    setClashes([]);
    setStatus({ kind: "saved" });
  };

  const close = () => {
    if (dirty && !confirm("Close without saving your changes to this idea?")) return;
    onClose();
  };

  // Cmd/Ctrl+S saves; Esc closes (asking first if there are unsaved changes).
  const keys = useRef({ save, close });
  keys.current = { save, close };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void keys.current.save();
      } else if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) {
        keys.current.close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const set = (f: Field) => (value: string) => {
    setDraft((d) => ({ ...d, [f]: value }));
    if (status.kind !== "idle") setStatus({ kind: "idle" });
  };

  return (
    <div className="idea-page" role="dialog" aria-modal="true" aria-label={`Idea page: ${draft.title || idea.title}`}>
      <header className="idea-page-head">
        <button className="ghost" onClick={close}>
          ← Back to the space
        </button>
        <div className="idea-page-status" aria-live="polite">
          {status.kind === "saving" && "Saving…"}
          {status.kind === "saved" && !dirty && "Saved"}
          {status.kind === "error" && <span className="error">{status.text}</span>}
          {status.kind === "idle" && dirty && "Unsaved changes"}
        </div>
        <button className="primary" disabled={!dirty || status.kind === "saving" || !draft.title.trim()} onClick={() => void save()}>
          Save
        </button>
      </header>

      <div className="idea-page-body">
        {clashes.length > 0 && (
          <p className="idea-page-clash">
            Someone else changed the {clashes.join(" and ")} while you were editing. Saving will replace their version with yours.
          </p>
        )}

        <label className="idea-page-title">
          <span className="eyebrow">Title</span>
          <input value={draft.title} maxLength={LIMITS.title} onChange={(e) => set("title")(e.target.value)} placeholder="Name the idea" />
        </label>
        <p className="idea-page-meta">
          by {idea.authorName}
          {idea.parentIds.length > 0 && ` · builds on ${idea.parentIds.length} ${idea.parentIds.length === 1 ? "idea" : "ideas"}`}
          {" · "}changing the title or details places the idea again; pros and cons don't move it
        </p>

        <MarkdownField label="Details" value={draft.details} max={LIMITS.details} onChange={set("details")} placeholder="What is it, who is it for, how would it work?" />

        <div className="idea-page-pair">
          <MarkdownField label="Pros" tone="pro" value={draft.pros} max={LIMITS.notes} onChange={set("pros")} placeholder={"- What's good about it\n- Who it helps"} />
          <MarkdownField label="Cons" tone="con" value={draft.cons} max={LIMITS.notes} onChange={set("cons")} placeholder={"- What could go wrong\n- What it costs"} />
        </div>

        <p className="hint">
          Markdown: **bold**, *italic*, `code`, # headings, - lists, 1. numbered lists, &gt; quotes and [links](https://…). ⌘S or Ctrl+S
          saves.
        </p>
      </div>
    </div>
  );
}

/** A Markdown text with Write and Preview tabs. Double-click the preview to write. */
function MarkdownField({
  label,
  value,
  max,
  onChange,
  placeholder,
  tone,
}: {
  label: string;
  value: string;
  max: number;
  onChange: (value: string) => void;
  placeholder: string;
  tone?: "pro" | "con";
}) {
  const [mode, setMode] = useState<"write" | "preview">(() => (value.trim() ? "preview" : "write"));
  const box = useRef<HTMLTextAreaElement>(null);

  // The box grows with what's written in it.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(120, el.scrollHeight + 2)}px`;
  }, [value, mode]);

  return (
    <section className={`md-field${tone ? ` md-field-${tone}` : ""}`}>
      <div className="md-field-head">
        <h3>{label}</h3>
        <span className="count">
          {value.length}/{max}
        </span>
        <div className="segmented small-seg" role="group" aria-label={`${label}: write or preview`}>
          <button className={mode === "write" ? "on" : ""} onClick={() => setMode("write")}>
            Write
          </button>
          <button className={mode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>
            Preview
          </button>
        </div>
      </div>
      {mode === "write" ? (
        <textarea
          ref={box}
          className="md-input"
          value={value}
          maxLength={max}
          placeholder={placeholder}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div className="md-preview markdown" title="Double-click to write" onDoubleClick={() => setMode("write")}>
          {value.trim() ? <Markdown text={value} /> : <p className="muted">Nothing yet. Double-click to write.</p>}
        </div>
      )}
    </section>
  );
}
