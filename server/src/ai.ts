// AI pitch line: one line under each collision, written by Claude
// (CLAUDE.md section 7). The server asks for it ahead of time, so the screen
// never waits. Any failure simply means the collision has no line.

import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "@anthropic-ai/sdk/lib/credentials";
import type { ProfanityCheck } from "./profanity";

export const DEFAULT_MODEL = "claude-opus-5-5";
export const MAX_LINE_CHARS = 140;
export const TIMEOUT_MS = 25_000;

// Fixed text, so the prompt prefix is the same on every call.
export const SYSTEM_PROMPT = `You write the one-line pitch shown under a "collision" on a big screen at a student hackathon.

You get a challenge and two ingredients that came from different people. Invent one concrete idea that genuinely uses both ingredients to answer the challenge, then pitch it.

Format: a name of one to three words, a colon, then one sentence. At most 18 words in total. Plain text only: no quotation marks, emoji or hashtags.

Make it specific enough that a student could picture doing it this week. Funny is good; nonsense is not. Keep it kind and safe for a public room, and never mock a person or group. If one ingredient can't be used, build the idea from the other ingredient and the challenge.

Examples:

Challenge: Make Week 5 less miserable
Ingredients: "silent disco" + "laundry room"
Laundry Rave: book a 40-minute wash slot and dance with headphones while it spins.

Challenge: Help people actually do the reading
Ingredients: "speed dating" + "the UL"
Book Speed Dating: three minutes per chapter, swap partners, leave knowing the gist of five.`;

/** Writes the line for one collision, or resolves to null if there isn't one. Never rejects. */
export type PitchWriter = (challenge: string, a: string, b: string) => Promise<string | null>;

/** The one SDK call this file uses, so tests can pass in a fake client. */
export interface PitchClient {
  beta: {
    messages: {
      create(
        body: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
        options?: { timeout?: number; maxRetries?: number },
      ): PromiseLike<Pick<Anthropic.Beta.Messages.BetaMessage, "stop_reason" | "content">>;
    };
  };
}

const QUOTES = `"'“”‘’`;
const LEADING_QUOTES = new RegExp(`^[${QUOTES}\\s]+`);
const TRAILING_QUOTES = new RegExp(`[${QUOTES}\\s]+$`);

/** Tidies the model's reply into one safe line, or returns null if it can't be used. */
export function cleanReply(text: string, isProfane: ProfanityCheck): string | null {
  const firstLine = text.trim().split(/\r?\n/)[0] ?? "";
  const line = firstLine.replace(LEADING_QUOTES, "").replace(TRAILING_QUOTES, "");
  if (line.length === 0 || line.length > MAX_LINE_CHARS) return null;
  if (isProfane(line)) return null;
  return line;
}

export function createPitchWriter(opts: {
  client: PitchClient;
  isProfane: ProfanityCheck;
  model?: string;
}): PitchWriter {
  const model = opts.model || DEFAULT_MODEL;
  return async (challenge, a, b) => {
    try {
      const response = await opts.client.beta.messages.create(
        {
          model,
          max_tokens: 8000,
          system: SYSTEM_PROMPT,
          // Thinking is always on for this model, so the parameter is left out.
          output_config: { effort: "high" },
          // If the model declines, the API retries on a suitable model in the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content: `Challenge: ${challenge}\nIngredients: "${a}" + "${b}"` }],
        },
        // A late line is useless, and we never retry during a session.
        { timeout: TIMEOUT_MS, maxRetries: 0 },
      );
      if (response.stop_reason === "refusal") return null;
      const block = response.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") return null;
      return cleanReply(block.text, opts.isProfane);
    } catch (err) {
      console.warn("AI line skipped:", err instanceof Error ? err.message : err);
      return null;
    }
  };
}

/** True if the SDK will find a key in the environment or an `ant auth login` profile. */
export async function hasCredentials(): Promise<boolean> {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  try {
    return (await loadConfig()) !== null;
  } catch {
    return false;
  }
}

/** Builds the real writer, or returns null (after logging once) when no credential is found. */
export async function createPitchWriterFromEnv(isProfane: ProfanityCheck): Promise<PitchWriter | null> {
  if (!(await hasCredentials())) {
    console.log("No Anthropic credential found: running without AI lines.");
    return null;
  }
  return createPitchWriter({ client: new Anthropic(), isProfane, model: process.env.AI_MODEL });
}
