// Asks Claude where each idea sits on the priorities. One call scores a batch
// of ideas, so the first round is judged side by side and the scale is fair.

import Anthropic from "@anthropic-ai/sdk";
import { hasCredentials, type PitchClient } from "../ai";

export interface PlaceRequest {
  prompt: string;
  axes: string[];
  ideas: Array<{
    id: string;
    title: string;
    details: string;
    /** The ideas this one builds on, with their scores when they already have them. */
    parents?: Array<{ title: string; details: string; score?: number[] }>;
  }>;
  /** Ideas already placed, so new scores stay consistent with earlier ones. */
  anchors: Array<{ title: string; score: number[] }>;
}

/** Scores per idea id, one number per axis, or null if the call failed. Never rejects. */
export type Placer = (req: PlaceRequest) => Promise<Record<string, number[]> | null>;

export const SYSTEM_PROMPT = `You place ideas in a priority space for a team brainstorming tool.

You get a project prompt, one to three priorities, and some ideas. Score every idea on every priority, in the order the priorities are listed, from -10 (does very poorly on that priority) to 10 (does very well). Judge each idea on its merits for the prompt, and score the ideas relative to each other so real differences show.

Use the ends of the scale sparingly. Most ideas belong between -6 and 6. Give 8 or more (or -8 or less) only when an idea is clearly exceptional on that priority, and 10 or -10 almost never: only for an idea that could hardly do better or worse on it. Use decimals where they help.

When an idea builds on one or more earlier ideas, you are given those ideas and their scores. Start from their scores (when there are several, from what combining them would give) and move only the priorities that the new features actually change, by an amount that matches how much they change.

If reference ideas are listed, keep your scores consistent with theirs.

Reply with JSON only, no other text: {"scores": {"<idea id>": [number, ...]}}`;

function userMessage(req: PlaceRequest): string {
  const lines = [`Project prompt: ${req.prompt}`, "", "Priorities:"];
  req.axes.forEach((axis, i) => lines.push(`${i + 1}. ${axis}`));
  if (req.anchors.length > 0) {
    lines.push("", "Reference ideas already placed:");
    for (const a of req.anchors) lines.push(`- "${a.title}": [${a.score.join(", ")}]`);
  }
  lines.push("", "Ideas to score:");
  for (const idea of req.ideas) {
    lines.push(`- id ${idea.id}: "${idea.title}"${idea.details ? ` (${idea.details})` : ""}`);
    for (const parent of idea.parents ?? []) {
      const where = parent.score ? `, scored [${parent.score.join(", ")}]` : "";
      lines.push(`  Builds on "${parent.title}"${parent.details ? ` (${parent.details})` : ""}${where}`);
    }
  }
  return lines.join("\n");
}

/** Pulls the scores out of the model's reply. Returns null when nothing usable is there. */
export function parseScores(text: string, ids: string[], axisCount: number): Record<string, number[]> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const scores = (parsed as { scores?: unknown })?.scores;
  if (!scores || typeof scores !== "object") return null;
  const out: Record<string, number[]> = {};
  for (const id of ids) {
    const value = (scores as Record<string, unknown>)[id];
    if (
      Array.isArray(value) &&
      value.length === axisCount &&
      value.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      out[id] = value as number[];
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function createAiPlacer(opts: { client: PitchClient; model?: string }): Placer {
  const model = opts.model || "claude-opus-5-5";
  return async (req) => {
    try {
      const response = await opts.client.beta.messages.create(
        {
          model,
          max_tokens: 8000,
          system: SYSTEM_PROMPT,
          // Low effort keeps placement quick; thinking is always on for this model.
          output_config: { effort: "low" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content: userMessage(req) }],
        },
        { timeout: 60_000, maxRetries: 1 },
      );
      if (response.stop_reason === "refusal") return null;
      const block = response.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") return null;
      return parseScores(
        block.text,
        req.ideas.map((i) => i.id),
        req.axes.length,
      );
    } catch (err) {
      console.warn("AI placement skipped:", err instanceof Error ? err.message : err);
      return null;
    }
  };
}

/** The real placer, or null (logged once) when no Anthropic credential is found. */
export async function createAiPlacerFromEnv(): Promise<Placer | null> {
  if (!(await hasCredentials())) {
    console.log("No Anthropic credential found: ideas get estimated positions.");
    return null;
  }
  return createAiPlacer({ client: new Anthropic(), model: process.env.AI_MODEL });
}
