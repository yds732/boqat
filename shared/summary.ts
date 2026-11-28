// The contract for the wrap-up: the end of an Idea Space session. The group
// marks ideas as kept or dropped, picks one final idea, and gets a master
// document: a summary, the final idea in full, and next steps for it.
// Socket.IO namespace: /wrapup. The document as Markdown: GET /api/wrapup.md

import type { WorkspaceState, WsIdea } from "./workspace";

export type IdeaMark = "kept" | "dropped";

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
  /** Ideas without an entry are still undecided. */
  marks: Record<string, IdeaMark>;
  finalId: string | null;
  /** True while the document is being written. */
  writing: boolean;
  /** The latest document, or null until one is written. Stale once the final idea changes. */
  doc: WrapUpDoc | null;
}

export type WuAck = { ok: true } | { ok: false; error: string };

export interface WuClientEvents {
  /** Marks an idea as kept or dropped; null makes it undecided again. */
  "wu:mark": (payload: { ideaId: string; mark: IdeaMark | null }, ack: (res: WuAck) => void) => void;
  /** Picks the final idea (which also keeps it), or null to clear it. */
  "wu:final": (payload: { ideaId: string | null }, ack: (res: WuAck) => void) => void;
  /** Writes the document for the final idea. Falls back to the template without AI. */
  "wu:write": (ack: (res: WuAck) => void) => void;
}

export interface WuServerEvents {
  "wu:state": (state: WrapUpState) => void;
}

export const wrapUpMarkdownPath = "/api/wrapup.md";

// ---------- Helpers both sides use ----------

/** The ideas this one grew from, oldest first. */
export function lineage(ideas: WsIdea[], id: string): WsIdea[] {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const chain: WsIdea[] = [];
  const seen = new Set<string>([id]);
  let parentId = byId.get(id)?.parentId ?? null;
  while (parentId && !seen.has(parentId) && byId.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId)!;
    chain.unshift(parent);
    parentId = parent.parentId;
  }
  return chain;
}

/** Ideas that built directly on this one. */
export const iterationsOf = (ideas: WsIdea[], id: string): WsIdea[] => ideas.filter((i) => i.parentId === id);

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

const scoreLine = (idea: WsIdea, axes: string[]): string =>
  idea.position ? axes.map((a, i) => `${a} ${fmt(idea.position![i])}`).join(" · ") : "not placed yet";

const ideaBullet = (idea: WsIdea, axes: string[]): string => {
  const details = idea.details ? ` ${idea.details}` : "";
  return `- **${idea.title}** (${idea.authorName}).${details} _${scoreLine(idea, axes)}_`;
};

/** The master document as Markdown. */
export function wrapUpMarkdown(state: WrapUpState, now = Date.now()): string {
  const { workspace: ws, marks } = state;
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
    const chain = lineage(ws.ideas, final.id);
    if (chain.length) out.push(`- **Grew from:** ${chain.map((i) => `${i.title} (${i.authorName})`).join(" → ")}`);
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

  out.push(`## Kept (${kept.length})`, "", ...(kept.length ? kept.map((i) => ideaBullet(i, ws.axes)) : ["_None._"]), "");
  out.push(`## Dropped (${dropped.length})`, "", ...(dropped.length ? dropped.map((i) => ideaBullet(i, ws.axes)) : ["_None._"]), "");
  if (undecided.length) out.push(`## Not decided (${undecided.length})`, "", ...undecided.map((i) => ideaBullet(i, ws.axes)), "");
  if (people.length) out.push("## Contributors", "", people.join(", "), "");
  if (doc) out.push(`---`, "", doc.by === "ai" ? "_Summary and next steps written by Claude._" : "_Summary and next steps from a template (no AI was available)._", "");
  return out.join("\n");
}
