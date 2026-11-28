// Writes the summary and next steps for the wrap-up document. With an
// Anthropic credential, Claude writes them; without one (or if the call
// fails), a template builds them from the ideas themselves.

import Anthropic from "@anthropic-ai/sdk";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { iterationsOf, lineage, tally, type IdeaMark, type NextStepTask, type Votes, type WrapUpWriting } from "@idea-collider/shared/summary";
import { DEFAULT_MODEL, hasCredentials, type PitchClient } from "../ai";
import type { ProfanityCheck } from "../profanity";

export interface WriteRequest {
  prompt: string;
  axes: string[];
  ideas: WsIdea[];
  /** Kept / dropped as the votes decided them. */
  marks: Record<string, IdeaMark>;
  votes: Votes;
  finalId: string;
}

/** Resolves to the writing, or null if the AI couldn't write it. Never rejects. */
export type WrapUpWriter = (req: WriteRequest) => Promise<WrapUpWriting | null>;

export const TIMEOUT_MS = 120_000;
const MAX = { summary: 900, item: 300, taskTitle: 80, list: 6 } as const;

export const SYSTEM_PROMPT = `You write the closing document for a team brainstorm in a tool called Idea Space.

The team set a project prompt and up to three priorities, wrote ideas, built iterations on each other's ideas, and an AI placed every idea on the priorities from -10 to 10 (past 10 means it went further than the first round). At the end everyone voted each idea up or down (net votes above 0 = kept, below 0 = dropped) and the team picked one final idea.

Write what helps them take the final idea forward this week:
- summary: 2 to 4 sentences on what the team explored, what the final idea is, and why it stands out on the priorities. Mention ideas it grew from or could borrow from when that helps.
- questions: 3 to 5 open questions the team must answer next, specific to this idea, not generic.
- hints: 3 to 5 short hints: directions worth trying, kept ideas that could fold in, risks to watch, a priority where it scores low and how to lift it.
- tasks: 4 to 6 concrete tasks to flesh the idea out, in a sensible order. Fit them to the kind of challenge: for a design challenge, things like sketches, user journeys, prototypes and tests with real people; for an event, a plan, a venue, a trial run. Each has a short title and one sentence of detail.

Build on what the team actually wrote. Be concrete and kind, plain text, no emoji, no Markdown inside the strings.

Reply with JSON only, no other text:
{"summary": "...", "questions": ["..."], "hints": ["..."], "tasks": [{"title": "...", "detail": "..."}]}`;

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

const scores = (idea: WsIdea, axes: string[]) =>
  idea.position ? axes.map((a, i) => `${a} ${fmt(idea.position![i])}`).join(", ") : "not placed";

const describe = (idea: WsIdea, axes: string[], votes: Votes = {}) => {
  const t = tally(votes, idea.id);
  const voted = t.up + t.down > 0 ? `, votes +${t.up} -${t.down}` : "";
  return `"${idea.title}" by ${idea.authorName}${idea.details ? `: ${idea.details}` : ""} [${scores(idea, axes)}${voted}]`;
};

export function userMessage(req: WriteRequest): string {
  const final = req.ideas.find((i) => i.id === req.finalId)!;
  const lines = [`Project prompt: ${req.prompt}`, `Priorities: ${req.axes.join(", ")}`, "", `Final idea: ${describe(final, req.axes, req.votes)}`];
  const chain = lineage(req.ideas, final.id);
  if (chain.length) lines.push(`It grew from: ${chain.map((i) => describe(i, req.axes)).join(" -> ")}`);
  const its = iterationsOf(req.ideas, final.id);
  if (its.length) lines.push(`Iterations built on it: ${its.map((i) => describe(i, req.axes)).join("; ")}`);
  const group = (mark: IdeaMark) => req.ideas.filter((i) => i.id !== final.id && req.marks[i.id] === mark);
  const kept = group("kept");
  const dropped = group("dropped");
  lines.push("", "Kept ideas:", ...(kept.length ? kept.map((i) => `- ${describe(i, req.axes, req.votes)}`) : ["- none"]));
  lines.push("", "Dropped ideas:", ...(dropped.length ? dropped.map((i) => `- ${describe(i, req.axes, req.votes)}`) : ["- none"]));
  return lines.join("\n");
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s && s.length <= max ? s : null;
};

/** Pulls the writing out of the model's reply. Returns null when nothing usable is there. */
export function parseWriting(text: string, isProfane: ProfanityCheck): WrapUpWriting | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const summary = str(raw.summary, MAX.summary);
  if (!summary) return null;
  const list = (v: unknown) =>
    (Array.isArray(v) ? v : []).map((x) => str(x, MAX.item)).filter((x): x is string => x !== null).slice(0, MAX.list);
  const tasks: NextStepTask[] = (Array.isArray(raw.tasks) ? raw.tasks : [])
    .map((t) => {
      const o = (t ?? {}) as Record<string, unknown>;
      const title = str(o.title, MAX.taskTitle);
      const detail = str(o.detail, MAX.item);
      return title && detail ? { title, detail } : null;
    })
    .filter((t): t is NextStepTask => t !== null)
    .slice(0, MAX.list);
  const writing = { summary, questions: list(raw.questions), hints: list(raw.hints), tasks };
  if (writing.questions.length + writing.hints.length + writing.tasks.length === 0) return null;
  const all = [summary, ...writing.questions, ...writing.hints, ...tasks.flatMap((t) => [t.title, t.detail])];
  if (all.some((s) => isProfane(s))) return null;
  return writing;
}

export function createWrapUpWriter(opts: { client: PitchClient; isProfane: ProfanityCheck; model?: string }): WrapUpWriter {
  const model = opts.model || DEFAULT_MODEL;
  return async (req) => {
    try {
      const response = await opts.client.beta.messages.create(
        {
          model,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          // Thinking is always on for this model; high effort for a document people keep.
          output_config: { effort: "high" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content: userMessage(req) }],
        },
        { timeout: TIMEOUT_MS, maxRetries: 0 },
      );
      if (response.stop_reason === "refusal") return null;
      const block = response.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") return null;
      return parseWriting(block.text, opts.isProfane);
    } catch (err) {
      console.warn("AI wrap-up skipped:", err instanceof Error ? err.message : err);
      return null;
    }
  };
}

/** The real writer, or null (logged once) when no Anthropic credential is found. */
export async function createWrapUpWriterFromEnv(isProfane: ProfanityCheck): Promise<WrapUpWriter | null> {
  if (!(await hasCredentials())) {
    console.log("No Anthropic credential found: the wrap-up uses its template.");
    return null;
  }
  return createWrapUpWriter({ client: new Anthropic(), isProfane, model: process.env.AI_MODEL });
}

/** Summary and next steps built from the ideas alone, for when there is no AI. */
export function templateWriting(req: WriteRequest): WrapUpWriting {
  const final = req.ideas.find((i) => i.id === req.finalId)!;
  const others = (mark: IdeaMark) => req.ideas.filter((i) => i.id !== final.id && req.marks[i.id] === mark);
  const kept = others("kept");
  const dropped = others("dropped");
  const chain = lineage(req.ideas, final.id);
  const people = new Set(req.ideas.map((i) => i.authorName)).size;

  // Estimated spots are only rough placeholders, so the template doesn't read anything into them.
  const ranked = final.position && final.placement === "ai"
    ? req.axes.map((axis, i) => ({ axis, score: final.position![i] })).sort((a, b) => b.score - a.score)
    : [];
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;

  const summaryParts = [
    `${people === 1 ? "One person" : `${people} people`} wrote ${req.ideas.length} ${req.ideas.length === 1 ? "idea" : "ideas"} for "${req.prompt}" and chose ${final.title} as the final idea.`,
  ];
  if (best) summaryParts.push(`It scores best on ${best.axis} (${fmt(best.score)})${worst ? ` and lowest on ${worst.axis} (${fmt(worst.score)})` : ""}.`);
  if (chain.length) summaryParts.push(`It grew from ${chain.map((i) => i.title).join(", then ")}.`);
  const t = tally(req.votes, final.id);
  if (t.up + t.down > 0) summaryParts.push(`It got ${t.up} up ${t.up === 1 ? "vote" : "votes"} and ${t.down} down.`);
  if (kept.length) summaryParts.push(`${kept.length} other ${kept.length === 1 ? "idea was" : "ideas were"} voted up and kept as material to borrow from.`);

  const questions = [
    `Who exactly is ${final.title} for, and what are they doing right before they would use it?`,
    `What is the smallest version of ${final.title} you could try this week?`,
    ...(worst ? [`It scores lowest on ${worst.axis}. What would raise that without losing ${best!.axis}?`] : []),
    `How will you know it worked? Pick one thing you can measure or observe.`,
  ];
  const hints = [
    ...(kept.length ? [`Look at the kept ideas (${kept.slice(0, 3).map((i) => i.title).join(", ")}) for features to fold in.`] : []),
    ...(dropped.length ? [`Check the dropped ideas once more: a detail from ${dropped[0].title} might still be worth borrowing.`] : []),
    `Write down the riskiest assumption behind ${final.title} and test that first.`,
    `Build a new iteration in the Idea Space after each test, and watch where it moves on the priorities.`,
  ];
  const tasks: NextStepTask[] = [
    { title: "Write the pitch", detail: `One paragraph: the problem, who has it, and how ${final.title} solves it.` },
    { title: "Map the journey", detail: "Sketch the steps someone goes through, from first hearing about it to finishing." },
    { title: "Make a rough prototype", detail: "Paper, slides or a mock-up: just enough for someone to react to." },
    { title: "Test with three people", detail: "Watch them use the prototype and note where they hesitate." },
    { title: "Iterate and re-score", detail: `Add what you learn as an iteration and see how it shifts on ${req.axes.join(", ")}.` },
  ];
  return { summary: summaryParts.join(" "), questions, hints, tasks };
}
