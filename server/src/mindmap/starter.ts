// The starter map the group reshapes: a main idea and branches built from the
// kept 3D ideas. Claude suggests one when a credential is available; without
// it (or if the call fails) the template builds one from votes and arrow links.

import Anthropic from "@anthropic-ai/sdk";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { CARD_KINDS, MAP_LIMITS, tally, type CardKind, type Votes } from "@idea-collider/shared/mindmap";
import { DEFAULT_MODEL, hasCredentials, type PitchClient } from "../ai";
import type { ProfanityCheck } from "../profanity";

export interface StarterRequest {
  prompt: string;
  axes: string[];
  ideas: WsIdea[];
  votes: Votes;
  /** The ideas that go into the map (Keep, plus Maybe when that is on), in workspace order. */
  included: string[];
}

export interface StarterCard {
  title: string;
  description: string;
  kind: CardKind;
  sourceIds: string[];
  children: StarterCard[];
}

export interface StarterPlan {
  centre: StarterCard;
  branches: StarterCard[];
}

/** Resolves to the AI's plan, or null if it couldn't make one. Never rejects. */
export type StarterWriter = (req: StarterRequest) => Promise<StarterPlan | null>;

export const STARTER_TIMEOUT_MS = 60_000;
const MAX_DEPTH = 3;
const MAX_NODES = 60;

const fromIdea = (idea: WsIdea): StarterCard => ({
  title: idea.title.slice(0, MAP_LIMITS.title),
  description: idea.details.slice(0, MAP_LIMITS.description),
  kind: "idea",
  sourceIds: [idea.id],
  children: [],
});

/** Centre = most net votes; ties go to most links, then the oldest. */
function pickCentre(ideas: WsIdea[], votes: Votes): WsIdea {
  const links = (i: WsIdea) => i.parentIds.length + ideas.filter((o) => o.parentIds.includes(i.id)).length;
  return [...ideas].sort(
    (a, b) => tally(votes, b.id).net - tally(votes, a.id).net || links(b) - links(a) || a.createdAt - b.createdAt,
  )[0];
}

/** The map without AI: the most voted idea in the centre, arrow links as branches. */
export function templateStarter(req: StarterRequest): StarterPlan {
  const included = req.ideas.filter((i) => req.included.includes(i.id));
  const centre = pickCentre(included, req.votes);
  const ids = new Set(included.map((i) => i.id));
  // Each idea hangs under its most voted included inspiration, if it has one.
  const parent = new Map<string, string>();
  for (const idea of included) {
    if (idea.id === centre.id) continue;
    const options = idea.parentIds.filter((p) => ids.has(p) && p !== idea.id);
    if (!options.length) continue;
    parent.set(idea.id, options.sort((a, b) => tally(req.votes, b).net - tally(req.votes, a).net)[0]);
  }
  // Links can form a loop; cut it so every idea still reaches the centre.
  for (const idea of included) {
    const seen = new Set<string>([idea.id]);
    let at = parent.get(idea.id);
    while (at && at !== centre.id) {
      if (seen.has(at)) {
        parent.delete(idea.id);
        break;
      }
      seen.add(at);
      at = parent.get(at);
    }
  }
  const cards = new Map(included.map((i) => [i.id, fromIdea(i)]));
  const branches: StarterCard[] = [];
  for (const idea of included) {
    if (idea.id === centre.id) continue;
    const p = parent.get(idea.id);
    if (p && p !== centre.id) cards.get(p)!.children.push(cards.get(idea.id)!);
    else branches.push(cards.get(idea.id)!);
  }
  return { centre: cards.get(centre.id)!, branches };
}

// ---------- AI ----------

export const SYSTEM_PROMPT = `You arrange a team's brainstorm into a starter mind map in a tool called Idea Space.

The team wrote ideas, linked ideas that inspired each other, and voted. You get the project prompt, the priorities, and the ideas they kept (each with an id, title, details, votes and what inspired it).

Make a starter map they will reshape together:
- centre: the main idea. Usually one of the kept ideas (give its ideaId). If two kept ideas clearly belong together, you may give a new title and description instead, with the ids in sourceIds.
- branches: 3 to 6 first-level branches around the centre. A branch can be a kept idea (ideaId) or a new grouping title that its children explain.
- children: under each branch, the kept ideas that belong there, plus up to 2 short feature cards per branch lifted from details you liked (kind "feature", with the idea's id in sourceIds).
- Up to 3 question cards in total (kind "question"): the open questions the team must answer.
- Use every kept idea at most once. At most 3 levels deep.

Titles are at most 60 characters, descriptions at most 300. Plain text, no emoji, no Markdown. Build on what the team wrote; it is a draft, not the final answer.

Reply with JSON only, no other text. A card is either {"ideaId": "..."} with optional "children", or {"title": "...", "description": "...", "kind": "idea" | "feature" | "question" | "note", "sourceIds": ["..."], "children": [...]}.
{"centre": {...}, "branches": [{...}]}`;

export function userMessage(req: StarterRequest): string {
  const byId = new Map(req.ideas.map((i) => [i.id, i]));
  const lines = [`Project prompt: ${req.prompt}`, `Priorities: ${req.axes.join(", ") || "none"}`, "", "Kept ideas:"];
  for (const id of req.included) {
    const idea = byId.get(id);
    if (!idea) continue;
    const t = tally(req.votes, id);
    const from = idea.parentIds.filter((p) => byId.has(p)).map((p) => `"${byId.get(p)!.title}" (${p})`);
    lines.push(
      `- id ${id}: "${idea.title}" by ${idea.authorName}${idea.details ? `: ${idea.details}` : ""} [votes +${t.up} -${t.down}${from.length ? `; inspired by ${from.join(", ")}` : ""}]`,
    );
  }
  return lines.join("\n");
}

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s.length <= max ? s : null;
};

/** Pulls a plan out of the model's reply, checked against the kept ideas. Null when nothing usable is there. */
export function parseStarter(reply: string, req: StarterRequest, isProfane: ProfanityCheck): StarterPlan | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const byId = new Map(req.ideas.filter((i) => req.included.includes(i.id)).map((i) => [i.id, i]));
  const used = new Set<string>();
  let nodes = 0;
  let bad = false;

  const card = (v: unknown, depth: number): StarterCard | null => {
    if (!v || typeof v !== "object" || nodes >= MAX_NODES) return null;
    const o = v as Record<string, unknown>;
    let result: StarterCard | null = null;
    if (typeof o.ideaId === "string") {
      const idea = byId.get(o.ideaId);
      if (!idea || used.has(idea.id)) return null;
      used.add(idea.id);
      result = fromIdea(idea);
    } else {
      const title = text(o.title, MAP_LIMITS.title);
      if (title === null) {
        if (typeof o.title === "string") bad = true;
        return null;
      }
      if (!title) return null;
      const description = text(o.description, MAP_LIMITS.description) ?? "";
      const kind = CARD_KINDS.includes(o.kind as CardKind) ? (o.kind as CardKind) : "idea";
      const sourceIds = (Array.isArray(o.sourceIds) ? o.sourceIds : []).filter(
        (s): s is string => typeof s === "string" && byId.has(s) && !used.has(s),
      );
      sourceIds.forEach((s) => used.add(s));
      if (isProfane(title) || isProfane(description)) bad = true;
      result = { title, description, kind, sourceIds: [...new Set(sourceIds)], children: [] };
    }
    nodes++;
    if (depth < MAX_DEPTH && Array.isArray(o.children)) {
      result.children = o.children.map((c) => card(c, depth + 1)).filter((c): c is StarterCard => c !== null);
    }
    return result;
  };

  const centre = card({ ...(raw.centre as object), children: [] }, 0);
  const branches = (Array.isArray(raw.branches) ? raw.branches : []).map((b) => card(b, 1)).filter((c): c is StarterCard => c !== null);
  if (bad || !centre) return null;
  // Kept ideas the AI left out still go on the map, under the centre.
  for (const id of req.included) if (byId.has(id) && !used.has(id)) branches.push(fromIdea(byId.get(id)!));
  return { centre, branches };
}

export function createStarterWriter(opts: { client: PitchClient; isProfane: ProfanityCheck; model?: string }): StarterWriter {
  const model = opts.model || DEFAULT_MODEL;
  return async (req) => {
    try {
      const response = await opts.client.beta.messages.create(
        {
          model,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          output_config: { effort: "high" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          messages: [{ role: "user", content: userMessage(req) }],
        },
        { timeout: STARTER_TIMEOUT_MS, maxRetries: 0 },
      );
      if (response.stop_reason === "refusal") return null;
      const block = response.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") return null;
      return parseStarter(block.text, req, opts.isProfane);
    } catch (err) {
      console.warn("AI starter map skipped:", err instanceof Error ? err.message : err);
      return null;
    }
  };
}

/** The real writer, or null (logged once) when no Anthropic credential is found. */
export async function createStarterWriterFromEnv(isProfane: ProfanityCheck): Promise<StarterWriter | null> {
  if (!(await hasCredentials())) {
    console.log("No Anthropic credential found: the map starts from its template.");
    return null;
  }
  return createStarterWriter({ client: new Anthropic(), isProfane, model: process.env.AI_MODEL });
}
