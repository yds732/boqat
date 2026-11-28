// The wrap-up page (Write-up): the master document, written from the map once
// the group ticks "Map is ready". Download it as Markdown, copy it, or print it.

import { useEffect, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { wrapUpMarkdown, wrapUpMarkdownPath, type WrapUpState, type WuAck, type WuClientEvents, type WuServerEvents } from "@idea-collider/shared/summary";
import { StageBar } from "../common/StageBar";

// Connects only once the page is listening, so the first state isn't missed.
const socket: Socket<WuServerEvents, WuClientEvents> = io("/wrapup", { autoConnect: false });

export function App() {
  const [state, setState] = useState<WrapUpState | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    socket.on("wu:state", setState);
    if (!socket.connected) socket.connect();
    return () => {
      socket.off("wu:state", setState);
    };
  }, []);

  if (!state) return <div className="loading">Connecting…</div>;
  const { map } = state;
  const doc = state.doc && state.doc.finalId === map.centreId ? state.doc : null;
  const write = () => socket.emit("wu:write", (res: WuAck) => setError(res.ok ? "" : res.error));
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
    <div className="with-rail">
      <StageBar stage="wrapup" project={state.workspace.prompt} />
      <main className="wu-main">
        {!map.ready ? (
          <div className="empty">
            <h1>Finish the map first</h1>
            <a className="button primary" href="/workspace.html#map">
              ← Back to the map
            </a>
          </div>
        ) : (
          <>
            <div className="toolbar">
              <button type="button" className="primary" disabled={state.writing} onClick={write}>
                {state.writing ? "Writing…" : doc ? "↻ Rewrite" : "Write it up"}
              </button>
              <span className="spacer" />
              <a className="button" href={wrapUpMarkdownPath} download>
                Download .md
              </a>
              <button type="button" onClick={() => void copy()}>
                {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" onClick={() => window.print()}>
                Print / PDF
              </button>
            </div>
            {error ? <p className="error">{error}</p> : null}
            <article className="paper">
              <Markdown text={wrapUpMarkdown(state)} />
            </article>
          </>
        )}
      </main>
    </div>
  );
}

/** Just enough Markdown for this document: headings, nested bullets, tasks, quotes, bold and italics. */
function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { depth: number; node: ReactNode }[] = [];
  const flush = () => {
    if (!list.length) return;
    out.push(
      <ul key={out.length}>
        {list.map((l, n) => (
          <li key={n} style={{ marginLeft: l.depth * 20 }}>
            {l.node}
          </li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const line of text.split("\n")) {
    const bullet = line.match(/^(\s*)- (\[ \] )?(.*)$/);
    if (bullet) {
      list.push({ depth: bullet[1].length / 2, node: <>{bullet[2] ? <input type="checkbox" disabled /> : null} {inline(bullet[3])}</> });
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,3}) (.*)$/);
    if (h) {
      const level = h[1].length;
      out.push(level === 1 ? <h1 key={out.length}>{h[2]}</h1> : level === 2 ? <h2 key={out.length}>{h[2]}</h2> : <h3 key={out.length}>{h[2]}</h3>);
    } else if (line === "---") out.push(<hr key={out.length} />);
    else if (line.startsWith("> ")) out.push(<blockquote key={out.length}>{inline(line.slice(2))}</blockquote>);
    else out.push(<p key={out.length}>{inline(line)}</p>);
  }
  flush();
  return <>{out}</>;
}

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_)/g).map((part, n) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={n}>{part.slice(2, -2)}</strong>;
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_") && part.length > 2)) return <em key={n}>{inline(part.slice(1, -1))}</em>;
    return part;
  });
}
