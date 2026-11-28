// Writes the summary and next steps for the wrap-up document. With an
// Anthropic credential, Claude writes them; without one (or if the call
// fails), a template builds them from the ideas themselves.

import Anthropic from "@anthropic-ai/sdk";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { childrenOf, effectiveMark, tally, type MapCard, type Mark, type MindMapState } from "@idea-collider/shared/mindmap";
import type { NextStepTask, WrapUpWriting } from "@idea-collider/shared/summary";
import { DEFAULT_MODEL, hasCredentials, type PitchClient } from "../ai";
import type { ProfanityCheck } from "../profanity";

export interface WriteRequest {
  prompt: string;
  axes: string[];
  ideas: WsIdea[];
  /** The map the group made: its centre is the main idea. */
  map: MindMapState;
}

/** Resolves to the writing, or null if the AI couldn't write it. Never rejects. */
export type WrapUpWriter = (req: WriteRequest) => Promise<WrapUpWriting | null>;

export const TIMEOUT_MS = 120_000;
const MAX = { summary: 900, item: 300, taskTitle: 80, list: 6 } as const;

export const SYSTEM_PROMPT = `You write the closing document for a team brainstorm in a tool called Idea Space.

The team set a project prompt and priorities, wrote ideas in a 3D space, voted, and marked each idea Keep, Maybe or Dim. Then they organised the kept ideas into a mind map: one main idea in the centre, branches around it, with features, questions and notes. The map is their plan; follow its shape.

Write what helps them take the main idea forward this week:
- summary: 2 to 4 sentences on what the team explored, what the main idea is, and how its branches fit together.
- questions: 2 to 4 open questions the map doesn't already ask, specific to this idea.
- hints: 3 to 5 short hints: risks to watch, kept or dimmed ideas worth folding in, a thin branch that needs work.
- tasks: 4 to 6 concrete tasks in a sensible order, tied to the branches where you can. Each has a short title and one sentence of detail.

Build on what the team actually wrote. Be concrete and kind, plain text, no emoji, no Markdown inside the strings.

Reply with JSON only, no other text:
{"summary": "...", "questions": ["..."], "hints": ["..."], "tasks": [{"title": "...", "detail": "..."}]}`;

const byId = (req: WriteRequest) => new Map(req.ideas.map((i) => [i.id, i]));

/** The map as an indented outline: "- [kind] Title: description (from ...)". */
function outline(req: WriteRequest, parentId: string, depth: number): string[] {
  const ideas = byId(req);
  return childrenOf(req.map.cards, parentId).flatMap((c: MapCard) => {
    const from = c.sourceIds.map((id) => ideas.get(id)).filter((i): i is WsIdea => !!i).map((i) => `"${i.title}" by ${i.authorName}`);
    const line = `${"  ".repeat(depth)}- [${c.kind}] ${c.title}${c.description ? `: ${c.description}` : ""}${c.notes ? ` (notes: ${c.notes})` : ""}${from.length ? ` (from ${from.join(", ")})` : ""}`;
    return [line, ...outline(req, c.id, depth + 1)];
  });
}

export function userMessage(req: WriteRequest): string {
  const centre = req.map.cards.find((c) => c.id === req.map.centreId)!;
  const lines = [`Project prompt: ${req.prompt}`, `Priorities: ${req.axes.join(", ") || "none"}`, "", `Main idea: ${centre.title}${centre.description ? `: ${centre.description}` : ""}`, "", "The map:", ...outline(req, centre.id, 1)];
  const group = (m: Mark) => req.ideas.filter((i) => effectiveMark(req.map, i.id) === m);
  const describe = (i: WsIdea) => {
    const t = tally(req.map.votes, i.id);
    return `- "${i.title}" by ${i.authorName}${i.details ? `: ${i.details}` : ""} [votes +${t.up} -${t.down}]`;
  };
  lines.push("", "Kept ideas:", ...(group("keep").map(describe).length ? group("keep").map(describe) : ["- none"]));
  lines.push("", "Dimmed ideas:", ...(group("dim").map(describe).length ? group("dim").map(describe) : ["- none"]));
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

/** Summary and next steps built from the map alone, for when there is no AI. */
export function templateWriting(req: WriteRequest): WrapUpWriting {
  const centre = req.map.cards.find((c) => c.id === req.map.centreId)!;
  const branches = childrenOf(req.map.cards, centre.id).filter((c) => c.kind !== "question");
  const questionCards = req.map.cards.filter((c) => c.kind === "question").map((c) => c.title);
  const people = new Set(req.ideas.map((i) => i.authorName)).size;
  const kept = req.ideas.filter((i) => effectiveMark(req.map, i.id) === "keep").length;
  const dimmed = req.ideas.filter((i) => effectiveMark(req.map, i.id) === "dim");

  const summary = [
    `${people === 1 ? "One person" : `${people} people`} wrote ${req.ideas.length} ${req.ideas.length === 1 ? "idea" : "ideas"} for "${req.prompt}", kept ${kept}, and built them into a map around ${centre.title}.`,
    branches.length ? `It branches into ${branches.map((b) => b.title).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const questions = [
    ...questionCards,
    `Who exactly is ${centre.title} for, and what are they doing right before they would use it?`,
    `What is the smallest version of ${centre.title} you could try this week?`,
  ].slice(0, MAX.list);
  const thin = branches.filter((b) => childrenOf(req.map.cards, b.id).length === 0);
  const hints = [
    ...(thin.length ? [`${thin.map((b) => b.title).join(", ")} ${thin.length === 1 ? "has" : "have"} nothing under ${thin.length === 1 ? "it" : "them"} yet: worth a few minutes each.`] : []),
    ...(dimmed.length ? [`Look once more at the dimmed ideas: a detail from ${dimmed[0].title} might still be worth borrowing.`] : []),
    `Write down the riskiest assumption behind ${centre.title} and test that first.`,
  ];
  const tasks: NextStepTask[] = [
    { title: "Write the pitch", detail: `One paragraph: the problem, who has it, and how ${centre.title} solves it.` },
    ...branches.slice(0, 3).map((b) => ({ title: `Flesh out ${b.title}`.slice(0, MAX.taskTitle), detail: "Turn this branch into two or three concrete steps with an owner each." })),
    { title: "Make a rough prototype", detail: "Paper, slides or a mock-up: just enough for someone to react to." },
    { title: "Test with three people", detail: "Watch them use the prototype and note where they hesitate." },
  ];
  return { summary, questions, hints, tasks };
}
