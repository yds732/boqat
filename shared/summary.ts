// The contract for the wrap-up: the end of an Idea Space session. Once the
// group ticks "Map is ready" on the Organise page, the wrap-up writes the
// master document from the map: the main idea (the map's centre), its
// branches, open questions, decisions (Keep / Maybe / Dim with votes), and
// next steps. Socket.IO namespace: /wrapup. The document as Markdown: GET /api/wrapup.md

import type { WorkspaceState, WsIdea } from "./workspace";
import { KIND_ICONS, childrenOf, effectiveMark, tally, type MapCard, type Mark, type MindMapState } from "./mindmap";

export interface NextStepTask {
  title: string;
  detail: string;
}

/** The written part of the document. */
export interface WrapUpWriting {
  /** A short paragraph on what the group explored and where it landed. */
  summary: string;
  /** Open questions the group should answer next. */
  questions: string[];
  /** Hints: directions worth trying, risks to watch. */
  hints: string[];
  /** Concrete tasks to flesh the idea out. */
  tasks: NextStepTask[];
}

export interface WrapUpDoc {
  /** The map's centre card when this was written. */
  finalId: string;
  /** "ai" = written by Claude; "template" = no AI was available, so it was built from the map. */
  by: "ai" | "template";
  writing: WrapUpWriting;
  createdAt: number;
}

export interface WrapUpState {
  workspace: WorkspaceState;
  /** The Organise stage's map, which shapes the document. */
  map: MindMapState;
  /** True while the document is being written. */
  writing: boolean;
  /** The latest document, or null until one is written. */
  doc: WrapUpDoc | null;
}

export type WuAck = { ok: true } | { ok: false; error: string };

export interface WuClientEvents {
  /** Writes the document from the map. Refused until the map is ready. */
  "wu:write": (ack: (res: WuAck) => void) => void;
}

export interface WuServerEvents {
  "wu:state": (state: WrapUpState) => void;
}

export const wrapUpMarkdownPath = "/api/wrapup.md";

// ---------- Helpers both sides use ----------

/**
 * Every idea this one grew from: its inspirations, theirs, and so on back, oldest first.
 * An idea can have several inspirations, so this is a set, not a single chain.
 */
export function lineage(ideas: WsIdea[], id: string): WsIdea[] {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const seen = new Set<string>([id]);
  const found: WsIdea[] = [];
  const queue = [...(byId.get(id)?.parentIds ?? [])];
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    const parent = byId.get(parentId);
    if (!parent || seen.has(parentId)) continue;
    seen.add(parentId);
    found.push(parent);
    queue.push(...parent.parentIds);
  }
  // The workspace keeps ideas in the order they were added.
  const order = new Map(ideas.map((i, n) => [i.id, n]));
  return found.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

/** Ideas that built directly on this one. */
export const iterationsOf = (ideas: WsIdea[], id: string): WsIdea[] => ideas.filter((i) => i.parentIds.includes(id));

const voteLine = (map: MindMapState, id: string) => {
  const t = tally(map.votes, id);
  return `▲ ${t.up} ▼ ${t.down}`;
};

/** "from *Laundry rave*, Sam" for a card's source ideas, or "". */
export function credit(card: MapCard, ideas: WsIdea[]): string {
  const from = card.sourceIds.map((id) => ideas.find((i) => i.id === id)).filter((i): i is WsIdea => !!i);
  return from.length ? `from ${from.map((i) => `*${i.title}*, ${i.authorName}`).join("; ")}` : "";
}

const MARK_HEADING: Record<Mark, string> = { keep: "Kept", maybe: "Maybe", dim: "Dimmed" };

/** The master document as Markdown, shaped by the map. */
export function wrapUpMarkdown(state: WrapUpState, now = Date.now()): string {
  const { workspace: ws, map } = state;
  const cards = map.cards;
  const centre = cards.find((c) => c.id === map.centreId) ?? null;
  const people = [...new Set(ws.ideas.map((i) => i.authorName))];
  const doc = state.doc && state.doc.finalId === map.centreId ? state.doc : null;
  const cite = (c: MapCard) => credit(c, ws.ideas);

  const out: string[] = [];
  out.push(`# ${ws.prompt || "Idea Space"}`, "");
  out.push(`_Wrapped up ${new Date(now).toISOString().slice(0, 10)} · ${ws.ideas.length} ideas from ${people.length} ${people.length === 1 ? "person" : "people"}_`, "");
  if (ws.axes.length) out.push(`**Priorities:** ${ws.axes.join(", ")}`, "");
  if (doc) out.push("## Summary", "", doc.writing.summary, "");

  out.push("## Main idea", "");
  if (centre) {
    out.push(`### ${centre.title}`, "");
    if (centre.description) out.push(centre.description, "");
    if (centre.notes) out.push(`> ${centre.notes.replace(/\n/g, "\n> ")}`, "");
    if (cite(centre)) out.push(`_${cite(centre)}_`, "");
  } else {
    out.push("_The map isn't built yet._", "");
  }

  const bullets = (parentId: string, depth: number): string[] =>
    childrenOf(cards, parentId).flatMap((c) => {
      const text = [`**${c.title}**`, c.description ? `: ${c.description}` : "", cite(c) ? ` _(${cite(c)})_` : ""].join("");
      return [`${"  ".repeat(depth)}- ${KIND_ICONS[c.kind]} ${text}`, ...bullets(c.id, depth + 1)];
    });
  const branches = centre ? childrenOf(cards, centre.id).filter((c) => c.kind !== "question") : [];
  if (branches.length) {
    out.push("## Key branches", "");
    for (const b of branches) {
      out.push(`### ${KIND_ICONS[b.kind]} ${b.title}`, "");
      if (b.description) out.push(b.description, "");
      if (cite(b)) out.push(`_${cite(b)}_`, "");
      const sub = bullets(b.id, 0);
      if (sub.length) out.push(...sub, "");
    }
  }

  const questions = cards.filter((c) => c.kind === "question");
  if (questions.length || doc?.writing.questions.length) {
    out.push("## Open questions", "");
    for (const q of questions) {
      const parent = cards.find((c) => c.id === q.parentId);
      out.push(`- ${q.title}${parent && parent.id !== map.centreId ? ` _(${parent.title})_` : ""}`);
    }
    for (const q of doc?.writing.questions ?? []) out.push(`- ${q} _(suggested)_`);
    out.push("");
  }

  out.push("## Decisions", "");
  for (const m of ["keep", "maybe", "dim"] as Mark[]) {
    const ideas = ws.ideas.filter((i) => effectiveMark(map, i.id) === m);
    if (!ideas.length) continue;
    const items = ideas.map((i) => `${i.title} (${i.authorName}) · ${voteLine(map, i.id)}${map.marks[i.id]?.override ? " · set by hand" : ""}`);
    out.push(`- **${MARK_HEADING[m]}:** ${items.join("; ")}`);
  }
  out.push("");

  if (doc && (doc.writing.hints.length || doc.writing.tasks.length)) {
    out.push("## Next steps", "");
    if (doc.writing.tasks.length) out.push(...doc.writing.tasks.map((t) => `- [ ] **${t.title}**: ${t.detail}`), "");
    if (doc.writing.hints.length) out.push("### Hints", "", ...doc.writing.hints.map((h) => `- ${h}`), "");
  }
  if (people.length) out.push("## Contributors", "", people.join(", "), "");
  if (doc) out.push("---", "", doc.by === "ai" ? "_Summary and next steps written by Claude._" : "_Summary and next steps from a template (no AI was available)._", "");
  return out.join("\n");
}
