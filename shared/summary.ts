// The contract for the wrap-up: the end of an Idea Space session. Everyone
// votes each idea up or down (net above 0 = kept, below 0 = dropped), the group
// picks one final idea, and gets a master document: a summary, the final idea
// in full, and next steps for it.
// Socket.IO namespace: /wrapup. The document as Markdown: GET /api/wrapup.md

import type { WorkspaceState, WsIdea } from "./workspace";

export type IdeaMark = "kept" | "dropped";
export type Vote = 1 | -1;
/** Votes per idea: voter id → +1 or -1. */
export type Votes = Record<string, Record<string, Vote>>;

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
  /** The final idea this document was written for. */
  finalId: string;
  /** "ai" = written by Claude; "template" = no AI was available, so it was built from the data. */
  by: "ai" | "template";
  writing: WrapUpWriting;
  createdAt: number;
}

export interface WrapUpState {
  workspace: WorkspaceState;
  votes: Votes;
  finalId: string | null;
  /** True while the document is being written. */
  writing: boolean;
  /** The latest document, or null until one is written. Stale once the final idea changes. */
  doc: WrapUpDoc | null;
}

export type WuAck = { ok: true } | { ok: false; error: string };

export interface WuClientEvents {
  /** Votes an idea up (1) or down (-1); 0 takes the vote back. voterId is the person's Idea Space user id. */
  "wu:vote": (payload: { ideaId: string; voterId: string; vote: Vote | 0 }, ack: (res: WuAck) => void) => void;
  /** Picks the final idea, or null to clear it. */
  "wu:final": (payload: { ideaId: string | null }, ack: (res: WuAck) => void) => void;
  /** Writes the document for the final idea. Falls back to the template without AI. */
  "wu:write": (ack: (res: WuAck) => void) => void;
}

export interface WuServerEvents {
  "wu:state": (state: WrapUpState) => void;
}

export const wrapUpMarkdownPath = "/api/wrapup.md";

// ---------- Helpers both sides use ----------

export interface Tally {
  up: number;
  down: number;
  net: number;
}

export function tally(votes: Votes, ideaId: string): Tally {
  const values = Object.values(votes[ideaId] ?? {});
  const up = values.filter((v) => v === 1).length;
  const down = values.length - up;
  return { up, down, net: up - down };
}

/** Net votes above 0 = kept, below 0 = dropped, no entry = undecided. The final idea is always kept. */
export function marksFromVotes(votes: Votes, ideaIds: string[], finalId: string | null = null): Record<string, IdeaMark> {
  const marks: Record<string, IdeaMark> = {};
  for (const id of ideaIds) {
    const { net } = tally(votes, id);
    if (net > 0) marks[id] = "kept";
    else if (net < 0) marks[id] = "dropped";
  }
  if (finalId && ideaIds.includes(finalId)) marks[finalId] = "kept";
  return marks;
}

/** The idea with the highest net votes (most up votes breaks ties), or null if none is above 0. */
export function topVoted(votes: Votes, ideaIds: string[]): string | null {
  let best: { id: string; t: Tally } | null = null;
  for (const id of ideaIds) {
    const t = tally(votes, id);
    if (t.net <= 0) continue;
    if (!best || t.net > best.t.net || (t.net === best.t.net && t.up > best.t.up)) best = { id, t };
  }
  return best?.id ?? null;
}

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

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

const scoreLine = (idea: WsIdea, axes: string[]): string =>
  idea.position ? axes.map((a, i) => `${a} ${fmt(idea.position![i])}`).join(" · ") : "not placed yet";

const voteLine = (t: Tally) => `▲ ${t.up} ▼ ${t.down}`;

const ideaBullet = (idea: WsIdea, axes: string[], votes: Votes): string => {
  const details = idea.details ? ` ${idea.details}` : "";
  return `- **${idea.title}** (${idea.authorName}).${details} _${scoreLine(idea, axes)} · ${voteLine(tally(votes, idea.id))}_`;
};

/** The master document as Markdown. */
export function wrapUpMarkdown(state: WrapUpState, now = Date.now()): string {
  const { workspace: ws, votes } = state;
  const marks = marksFromVotes(votes, ws.ideas.map((i) => i.id), state.finalId);
  const bullet = (i: WsIdea) => ideaBullet(i, ws.axes, votes);
  const final = ws.ideas.find((i) => i.id === state.finalId) ?? null;
  const kept = ws.ideas.filter((i) => marks[i.id] === "kept" && i.id !== state.finalId);
  const dropped = ws.ideas.filter((i) => marks[i.id] === "dropped");
  const undecided = ws.ideas.filter((i) => !marks[i.id] && i.id !== state.finalId);
  const people = [...new Set(ws.ideas.map((i) => i.authorName))];
  const doc = state.doc && state.doc.finalId === state.finalId ? state.doc : null;

  const out: string[] = [];
  out.push(`# ${ws.prompt || "Idea Space"}`, "");
  out.push(`_Wrapped up ${new Date(now).toISOString().slice(0, 10)} · ${ws.ideas.length} ideas from ${people.length} ${people.length === 1 ? "person" : "people"}_`, "");
  if (ws.axes.length) out.push(`**Priorities:** ${ws.axes.join(", ")} (scored -10 to 10; beyond 10 means it went further than the first round)`, "");

  if (doc) out.push("## Summary", "", doc.writing.summary, "");

  out.push("## Final idea", "");
  if (final) {
    out.push(`### ${final.title}`, "", final.details || "_No details written._", "");
    out.push(`- **By:** ${final.authorName}`);
    out.push(`- **Scores:** ${scoreLine(final, ws.axes)}`);
    out.push(`- **Votes:** ${voteLine(tally(votes, final.id))}`);
    const chain = lineage(ws.ideas, final.id);
    if (chain.length) out.push(`- **Grew from:** ${chain.map((i) => `${i.title} (${i.authorName})`).join(", ")}`);
    const its = iterationsOf(ws.ideas, final.id);
    if (its.length) out.push(`- **Built on by:** ${its.map((i) => `${i.title} (${i.authorName})`).join(", ")}`);
    out.push("");
  } else {
    out.push("_No final idea picked yet._", "");
  }

  if (doc) {
    out.push("## Next steps", "");
    if (doc.writing.questions.length) out.push("### Questions to answer", "", ...doc.writing.questions.map((q) => `- ${q}`), "");
    if (doc.writing.hints.length) out.push("### Hints", "", ...doc.writing.hints.map((h) => `- ${h}`), "");
    if (doc.writing.tasks.length) {
      out.push("### Tasks", "", ...doc.writing.tasks.map((t) => `- [ ] **${t.title}**: ${t.detail}`), "");
    }
  }

  out.push(`## Kept by vote (${kept.length})`, "", ...(kept.length ? kept.map(bullet) : ["_None._"]), "");
  out.push(`## Dropped by vote (${dropped.length})`, "", ...(dropped.length ? dropped.map(bullet) : ["_None._"]), "");
  if (undecided.length) out.push(`## Not decided (${undecided.length})`, "", ...undecided.map(bullet), "");
  if (people.length) out.push("## Contributors", "", people.join(", "), "");
  if (doc) out.push(`---`, "", doc.by === "ai" ? "_Summary and next steps written by Claude._" : "_Summary and next steps from a template (no AI was available)._", "");
  return out.join("\n");
}
