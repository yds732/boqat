// Blending in Idea Space: the tray where you weigh the ideas you picked, the
// recipe of a blend, and the README of a final idea.

import { Fragment, useState, type ReactNode } from "react";
import { BLEND, WEIGHT_RANGE, type WsAck, type WsIdea } from "@idea-collider/shared/workspace";

export interface TrayItem {
  id: string;
  /** 1..100: how much people want this idea in the blend. */
  weight: number;
}

export const DEFAULT_WEIGHT = 50;

/** Shares that add up to 1, in tray order. */
export const shares = (tray: TrayItem[]) => {
  const total = tray.reduce((s, t) => s + t.weight, 0) || 1;
  return tray.map((t) => t.weight / total);
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

// ---------- The tray ----------

export function BlendSection({
  tray,
  ideas,
  onWeight,
  onEven,
  onRemove,
  onBlend,
  onSelect,
}: {
  tray: TrayItem[];
  ideas: WsIdea[];
  onWeight: (id: string, weight: number) => void;
  onEven: () => void;
  onRemove: (id: string) => void;
  onBlend: (sources: TrayItem[], done: (res: WsAck) => void) => void;
  onSelect: (id: string) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const share = shares(tray);
  const items = tray.map((t, i) => ({ ...t, idea: ideas.find((x) => x.id === t.id), share: share[i] }));
  const tooMany = tray.length > BLEND.max;
  const blocked = items.find((t) => t.idea?.final) ?? null;
  const unplaced = items.some((t) => !t.idea?.position);

  return (
    <section className="section blend-tray">
      <div className="section-head">
        <h2>Blend these {tray.length}</h2>
        <button className="link" onClick={onEven}>
          Even out
        </button>
      </div>
      <p className="hint">
        Weigh each idea by how much people want it. The new idea borrows most from the heavier ones, and lands closer to
        them in the cube.
      </p>
      <ol className="tray-list">
        {items.map((t, i) => (
          <li key={t.id} className="tray-item">
            <div className="tray-row">
              <span className="tray-badge">{i + 1}</span>
              <button className="link tray-title" onClick={() => onSelect(t.id)}>
                {t.idea?.final ? "★ " : ""}
                {t.idea?.title ?? "Removed idea"}
              </button>
              <span className="tray-share">{pct(t.share)}</span>
              <button className="link tray-remove" aria-label={`Remove ${t.idea?.title ?? "idea"}`} onClick={() => onRemove(t.id)}>
                ×
              </button>
            </div>
            <input
              type="range"
              className="weight"
              min={WEIGHT_RANGE.min}
              max={WEIGHT_RANGE.max}
              value={t.weight}
              aria-label={`How much you want ${t.idea?.title ?? "this idea"}`}
              onChange={(e) => onWeight(t.id, Number(e.target.value))}
            />
            <div className="tray-bar">
              <i style={{ width: pct(t.share) }} />
            </div>
          </li>
        ))}
      </ol>
      {tooMany && <p className="error">Blend at most {BLEND.max} ideas at once.</p>}
      {blocked && <p className="error">“{blocked.idea!.title}” is final, so it isn’t blended any more.</p>}
      {error && <p className="error">{error}</p>}
      <button
        className="primary blend-go"
        disabled={busy || tooMany || !!blocked || unplaced}
        onClick={() => {
          setBusy(true);
          onBlend(tray, (res) => {
            setBusy(false);
            setError(res.ok ? "" : res.error);
          });
        }}
      >
        {busy ? "Blending…" : `Blend into a new idea`}
      </button>
    </section>
  );
}

// ---------- A blend's recipe ----------

export function Recipe({ idea, ideas, onSelect }: { idea: WsIdea; ideas: WsIdea[]; onSelect: (id: string) => void }) {
  if (!idea.blend) return null;
  return (
    <div className="recipe">
      <div className="recipe-head">{idea.blend.status === "writing" ? "Blending… the AI is writing it" : "Made from"}</div>
      {[...idea.blend.sources]
        .sort((a, b) => b.weight - a.weight)
        .map((s) => {
          const src = ideas.find((i) => i.id === s.ideaId);
          return (
            <div key={s.ideaId} className="recipe-row">
              <div className="recipe-line">
                <span className="recipe-pct">{pct(s.weight)}</span>
                <button className="link" onClick={() => onSelect(s.ideaId)}>
                  {src?.title ?? "Removed idea"}
                </button>
                <span className="muted small">{src ? `by ${src.authorName}` : ""}</span>
              </div>
              <div className="tray-bar">
                <i style={{ width: pct(s.weight) }} />
              </div>
              {s.takes && <div className="recipe-takes">Takes {s.takes}</div>}
            </div>
          );
        })}
    </div>
  );
}

// ---------- README ----------

export function ReadmeModal({ idea, onClose }: { idea: WsIdea; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const markdown = idea.readme?.markdown ?? "";
  const writing = idea.readme?.status !== "ready";
  const download = () => {
    const blob = new Blob([markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `README-${idea.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "idea"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={`README for ${idea.title}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="eyebrow">README.md</span>
          <div className="row">
            <button className="ghost" disabled={writing} onClick={download}>
              Download .md
            </button>
            <button
              className="ghost"
              disabled={writing}
              onClick={() => {
                void navigator.clipboard?.writeText(markdown).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button className="link" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="modal-body markdown">{writing ? <p className="muted">Writing the README…</p> : <Markdown text={markdown} />}</div>
      </div>
    </div>
  );
}

/** Renders the small Markdown subset the README uses, as React elements (no HTML injection). */
export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;
      out.push(
        lang === "mermaid" ? (
          <details key={key++} className="md-diagram">
            <summary>Chain diagram (draws on GitHub)</summary>
            <pre>{body.join("\n")}</pre>
          </details>
        ) : (
          <pre key={key++}>{body.join("\n")}</pre>
        ),
      );
      continue;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      const Tag = `h${heading[1].length}` as "h1" | "h2" | "h3";
      out.push(<Tag key={key++}>{inline(heading[2])}</Tag>);
      i++;
      continue;
    }
    if (line.startsWith("> ")) {
      out.push(<blockquote key={key++}>{inline(line.slice(2))}</blockquote>);
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        const cells = splitRow(lines[i]);
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
        i++;
      }
      out.push(
        <table key={key++}>
          <thead>
            <tr>
              {rows[0].map((c, j) => (
                <th key={j}>{inline(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((r, n) => (
              <tr key={n}>
                {r.map((c, j) => (
                  <td key={j}>{inline(c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    if (/^\s*- /.test(line)) {
      const items: Array<{ depth: number; text: string }> = [];
      while (i < lines.length && /^\s*- /.test(lines[i])) {
        const m = /^(\s*)- (.*)$/.exec(lines[i])!;
        items.push({ depth: Math.floor(m[1].length / 2), text: m[2] });
        i++;
      }
      out.push(<ul key={key++}>{nest(items, 0, 0).nodes}</ul>);
      continue;
    }
    if (/^\s*\d+[.)] /.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+[.)] /.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(/^\s*\d+[.)] /, ""))}</li>);
        i++;
      }
      out.push(<ol key={key++}>{items}</ol>);
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    out.push(<p key={key++}>{inline(line)}</p>);
    i++;
  }
  return <>{out}</>;
}

function nest(items: Array<{ depth: number; text: string }>, start: number, depth: number): { nodes: ReactNode[]; end: number } {
  const nodes: ReactNode[] = [];
  let i = start;
  while (i < items.length && items[i].depth >= depth) {
    const item = items[i];
    i++;
    let children: ReactNode = null;
    if (i < items.length && items[i].depth > item.depth) {
      const sub = nest(items, i, items[i].depth);
      children = <ul>{sub.nodes}</ul>;
      i = sub.end;
    }
    nodes.push(
      <li key={i}>
        {inline(item.text)}
        {children}
      </li>,
    );
  }
  return { nodes, end: i };
}

/** Splits a table row on pipes that aren't escaped. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  for (let i = 1; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) {
      cur += line[i] + line[i + 1];
      i++;
    } else if (line[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += line[i];
  }
  return cells;
}

/** **bold**, *italic*, `code` and [links](https://…), with backslash escapes. */
function inline(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let buf = "";
  let key = 0;
  const flush = () => {
    if (buf) parts.push(<Fragment key={key++}>{buf}</Fragment>);
    buf = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      buf += text[++i];
    } else if (c === "[" && /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.test(text.slice(i))) {
      // Only http(s) links, opened in a new tab.
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.exec(text.slice(i))!;
      flush();
      parts.push(
        <a key={key++} href={m[2]} target="_blank" rel="noopener noreferrer">
          {inline(m[1])}
        </a>,
      );
      i += m[0].length - 1;
    } else if (text.startsWith("**", i)) {
      const end = findClose(text, "**", i + 2);
      if (end < 0) {
        buf += c;
        continue;
      }
      flush();
      parts.push(<strong key={key++}>{inline(text.slice(i + 2, end))}</strong>);
      i = end + 1;
    } else if (c === "*" || c === "`") {
      const end = findClose(text, c, i + 1);
      if (end < 0) {
        buf += c;
        continue;
      }
      flush();
      const inner = text.slice(i + 1, end);
      parts.push(c === "*" ? <em key={key++}>{inline(inner)}</em> : <code key={key++}>{inner}</code>);
      i = end;
    } else buf += c;
  }
  flush();
  return parts;
}

function findClose(text: string, mark: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (text.startsWith(mark, i)) return i;
  }
  return -1;
}
