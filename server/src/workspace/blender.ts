// Asks Claude to write a blended idea from weighted source ideas, and to write
// the wrap-up for a final idea's README. Both calls fail soft: on any error,
// refusal or unusable reply they resolve to null, and the workspace falls back
// to plain text it builds itself.

import Anthropic from "@anthropic-ai/sdk";
import { LIMITS } from "@idea-collider/shared/workspace";
import { hasCredentials, type PitchClient } from "../ai";
import type { ProfanityCheck } from "../profanity";

export interface BlendRequest {
  prompt: string;
  axes: string[];
  /** Sorted heaviest first. Weight is a share, 0..1. */
  sources: Array<{ title: string; details: string; weight: number }>;
}

export interface BlendText {
  title: string;
  details: string;
  /** One phrase per source, in the order given: what the blend takes from it. */
  takes: string[];
}

export interface WrapUpRequest {
  prompt: string;
  axes: string[];
  final: { title: string; details: string; position: number[] | null };
  /** Every idea in the chain, oldest first, as plain lines. */
  chain: string[];
}

export interface WrapUpText {
  summary: string;
  /** Short bullets: what the final idea does. */
  does: string[];
}

export interface Blender {
  blend(req: BlendRequest): Promise<BlendText | null>;
  wrapUp(req: WrapUpRequest): Promise<WrapUpText | null>;
}

export const BLEND_SYSTEM_PROMPT = `You combine ideas for a team brainstorming tool. The ideas came from different people working on their own.

You get a project prompt, its priorities, and two to four source ideas. Each source has a weight in percent: how much the group wants it. Invent ONE new idea that answers the prompt and genuinely uses every source, borrowing from each in proportion to its weight. The heaviest source is the backbone; lighter ones add a feature or a twist. A source under 15% may be only a small touch.

Do not just list the sources side by side. The new idea must be something none of them is on its own, and specific enough that someone could picture doing it this week.

For each source, in the order given, say in a short phrase (at most 14 words) which part of it the new idea uses.

Reply with JSON only, no other text:
{"title": "<at most 8 words>", "details": "<one to three sentences, at most 60 words>", "takes": ["<phrase for source 1>", "<phrase for source 2>"]}

Plain text inside the strings: no emoji, hashtags or markdown. Keep it kind and safe for a public room.`;

export const WRAPUP_SYSTEM_PROMPT = `You write the wrap-up section of a README for an idea that a team chose as final in a brainstorming tool.

You get the project prompt, its priorities, the final idea, and the chain of ideas, blends and iterations that led to it. Write a summary of the final idea in two to four sentences: what it is, who it is for, and how it answers the prompt. Then list three to five short bullets saying what it does, each starting with a verb.

Be concrete and plain. Do not invent facts beyond what the ideas say, and do not praise the idea.

Reply with JSON only, no other text:
{"summary": "<two to four sentences>", "does": ["<bullet>", "<bullet>", "<bullet>"]}`;

function blendMessage(req: BlendRequest): string {
  const lines = [`Project prompt: ${req.prompt}`, `Priorities: ${req.axes.map((a, i) => `${i + 1}. ${a}`).join("  ")}`, "", "Sources:"];
  for (const s of req.sources) {
    lines.push(`- ${Math.round(s.weight * 100)}% "${s.title}"${s.details ? ` (${s.details})` : ""}`);
  }
  return lines.join("\n");
}

function wrapUpMessage(req: WrapUpRequest): string {
  const where = req.final.position
    ? req.axes.map((a, i) => `${a} ${req.final.position![i]}`).join(", ")
    : "not placed yet";
  return [
    `Project prompt: ${req.prompt}`,
    `Priorities: ${req.axes.join(", ")}`,
    "",
    `Final idea: "${req.final.title}"${req.final.details ? ` (${req.final.details})` : ""}`,
    `Where it sits, from -10 to 10: ${where}`,
    "",
    "How it came together, oldest first:",
    ...req.chain.map((c) => `- ${c}`),
  ].join("\n");
}

/** Finds the JSON object in a reply. */
function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const tidy = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "").slice(0, max).trim() : "";

/** Checks a blend reply. Returns null when it can't be used. */
export function parseBlend(text: string, sourceCount: number, isProfane: ProfanityCheck): BlendText | null {
  const json = parseJson(text);
  if (!json) return null;
  const title = tidy(json.title, LIMITS.title);
  const details = tidy(json.details, LIMITS.details);
  if (!title || !details) return null;
  const rawTakes = Array.isArray(json.takes) ? json.takes : [];
  const takes = Array.from({ length: sourceCount }, (_, i) => tidy(rawTakes[i], 140));
  if ([title, details, ...takes].some((t) => t && isProfane(t))) return null;
  return { title, details, takes };
}

/** Checks a wrap-up reply. Returns null when it can't be used. */
export function parseWrapUp(text: string, isProfane: ProfanityCheck): WrapUpText | null {
  const json = parseJson(text);
  if (!json) return null;
  const summary = tidy(json.summary, 900);
  const does = (Array.isArray(json.does) ? json.does : []).map((d) => tidy(d, 200)).filter(Boolean).slice(0, 6);
  if (!summary) return null;
  if ([summary, ...does].some((t) => isProfane(t))) return null;
  return { summary, does };
}

export function createAiBlender(opts: { client: PitchClient; isProfane: ProfanityCheck; model?: string }): Blender {
  const model = opts.model || "claude-opus-5-5";
  const ask = async (system: string, content: string): Promise<string | null> => {
    try {
      const response = await opts.client.beta.messages.create(
        {
          model,
          max_tokens: 8000,
          system,
          output_config: { effort: "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content }],
        },
        { timeout: 60_000, maxRetries: 0 },
      );
      if (response.stop_reason === "refusal") return null;
      const block = response.content.find((b) => b.type === "text");
      return block && block.type === "text" ? block.text : null;
    } catch (err) {
      console.warn("AI blend text skipped:", err instanceof Error ? err.message : err);
      return null;
    }
  };
  return {
    async blend(req) {
      const text = await ask(BLEND_SYSTEM_PROMPT, blendMessage(req));
      return text ? parseBlend(text, req.sources.length, opts.isProfane) : null;
    },
    async wrapUp(req) {
      const text = await ask(WRAPUP_SYSTEM_PROMPT, wrapUpMessage(req));
      return text ? parseWrapUp(text, opts.isProfane) : null;
    },
  };
}

/** The real blender, or null (quietly) when no Anthropic credential is found. */
export async function createAiBlenderFromEnv(isProfane: ProfanityCheck): Promise<Blender | null> {
  if (!(await hasCredentials())) return null;
  return createAiBlender({ client: new Anthropic(), isProfane, model: process.env.AI_MODEL });
}
