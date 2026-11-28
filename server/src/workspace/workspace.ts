// The idea workspace: a prompt, up to three priorities as axes, and ideas the
// AI places in that space. The first round (at least 3 ideas) is scaled to fill
// -10..10 on every axis, and that scale is then fixed. Positions never leave
// -10..10: later ideas and iterations that score beyond it sit on the edge.
// Anyone can edit an idea, set its position by hand, and change its links: each
// link points from an idea to one it inspired.

import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  AXIS_RANGE,
  FIRST_ROUND_SPREAD,
  BLEND,
  LIMITS,
  MAX_AXES,
  MIN_IDEAS_TO_PLOT,
  type BlendSource,
  type Vec3,
  WEIGHT_RANGE,
  type WorkspaceState,
  type WsAck,
  type WsIdea,
} from "@idea-collider/shared/workspace";
import type { ProfanityCheck } from "../profanity";
import type { Placer, PlaceRequest } from "./placer";
import type { Blender } from "./blender";
import { buildReadme, fallbackWrapUp, lineage, wrapUpRequest } from "./readme";

export interface WorkspaceOptions {
  placer: Placer | null;
  /** Writes blended ideas and README wrap-ups, or null for plain fallback text. */
  blender?: Blender | null;
  isProfane: ProfanityCheck;
  onChange: (state: WorkspaceState) => void;
  /** Where to save the workspace so it survives a restart. Leave out to keep it in memory only. */
  file?: string;
}

interface Scale {
  min: number;
  max: number;
}

interface Saved {
  prompt: string;
  axes: string[];
  ideas: WsIdea[];
  users: Array<[string, string]>;
  raw: Array<[string, number[]]>;
  rawBy: Array<[string, "ai" | "estimate"]>;
  scales: Scale[] | null;
  manual?: Array<[string, number[]]>;
}

const clean = (text: unknown, max: number): string =>
  typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, max + 1) : "";

/** Like clean, but keeps line breaks (for Markdown): trims each line's end and collapses runs of blank lines. */
const cleanText = (text: unknown, max: number): string =>
  typeof text === "string"
    ? text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((line) => line.replace(/[ \t]+$/, ""))
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, max + 1)
    : "";

/** A stable pseudo-random number in -1..1 from a string. */
function hashUnit(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

const round = (n: number) => Math.round(n * 100) / 100;
const clampToRange = (n: number) => Math.max(-AXIS_RANGE, Math.min(AXIS_RANGE, n));

export class Workspace {
  private prompt = "";
  private axes: string[] = [];
  private ideas: WsIdea[] = [];
  private users = new Map<string, string>();
  /** The AI's own scores, before scaling. */
  private raw = new Map<string, number[]>();
  private rawBy = new Map<string, "ai" | "estimate">();
  /** Positions set by hand, already clamped. Cleared when the priorities change. */
  private manual = new Map<string, number[]>();
  /** Fixed per-axis scale, set by the first round. */
  private scales: Scale[] | null = null;
  /** Bumped by every change that makes scores stale. */
  private generation = 0;
  private queue: Promise<void> = Promise.resolve();
  private running = false;
  private rerun = false;
  /** AI writing in the background (blends and READMEs), so settled() can wait for it. */
  private writing = new Set<Promise<void>>();
  /** The latest README request per idea, so an older answer never overwrites a newer one. */
  private readmeTickets = new Map<string, object>();

  constructor(private readonly opts: WorkspaceOptions) {
    this.load();
  }

  // ---------- People ----------

  join(rawName: unknown, userId?: string): { userId: string; name: string } {
    const name = clean(rawName, LIMITS.name).slice(0, LIMITS.name) || "Guest";
    const safeName = this.opts.isProfane(name) ? "Guest" : name;
    if (userId && this.users.has(userId)) return { userId, name: this.users.get(userId)! };
    const id = randomUUID();
    this.users.set(id, safeName);
    this.changed();
    return { userId: id, name: safeName };
  }

  // ---------- Prompt and priorities ----------

  setup(rawPrompt: unknown, rawAxes: unknown): WsAck {
    const prompt = clean(rawPrompt, LIMITS.prompt);
    if (!prompt) return { ok: false, error: "Write the prompt first." };
    if (prompt.length > LIMITS.prompt) return { ok: false, error: `Keep the prompt to ${LIMITS.prompt} characters.` };
    const axes = Array.isArray(rawAxes) ? rawAxes.map((a) => clean(a, LIMITS.axis)).filter(Boolean) : [];
    if (axes.length < 1) return { ok: false, error: "Add at least one priority." };
    if (axes.length > MAX_AXES) return { ok: false, error: `Use at most ${MAX_AXES} priorities.` };
    if (axes.some((a) => a.length > LIMITS.axis)) return { ok: false, error: `Keep each priority to ${LIMITS.axis} characters.` };
    if (this.opts.isProfane(prompt) || axes.some((a) => this.opts.isProfane(a))) {
      return { ok: false, error: "Let's keep it friendly. Try different words." };
    }

    const axesChanged = axes.join("\n") !== this.axes.join("\n");
    const promptChanged = prompt !== this.prompt;
    this.prompt = prompt;
    this.axes = axes;
    if (axesChanged || promptChanged) {
      // New priorities mean a new space: every idea is scored again and the scale is reset.
      this.raw.clear();
      this.rawBy.clear();
      this.manual.clear();
      this.scales = null;
      this.generation++;
    }
    this.changed();
    this.schedule();
    return { ok: true };
  }

  // ---------- Ideas ----------

  add(userId: string, rawTitle: unknown, rawDetails: unknown): WsAck {
    return this.createIdea(userId, rawTitle, rawDetails, []);
  }

  /** A new idea linked from every one of `parentIds`. */
  iterate(userId: string, parentIds: unknown, rawTitle: unknown, rawDetails: unknown): WsAck {
    const ids = this.existingIds(parentIds);
    if (!ids || ids.length === 0) return { ok: false, error: "Pick at least one idea that still exists." };
    return this.createIdea(userId, rawTitle, rawDetails, ids);
  }

  /** Replaces every link into and out of one idea. Links don't move ideas. */
  connect(ideaId: unknown, rawInspiredBy: unknown, rawInspires: unknown): WsAck {
    const idea = this.ideas.find((i) => i.id === ideaId);
    if (!idea) return { ok: false, error: "That idea no longer exists." };
    const inspiredBy = this.existingIds(rawInspiredBy);
    const inspires = this.existingIds(rawInspires);
    if (!inspiredBy || !inspires) return { ok: false, error: "One of those ideas no longer exists." };
    if (inspiredBy.includes(idea.id) || inspires.includes(idea.id)) return { ok: false, error: "An idea can't link to itself." };
    if (inspiredBy.some((id) => inspires.includes(id))) return { ok: false, error: "A link can only point one way." };
    idea.parentIds = inspiredBy;
    for (const other of this.ideas) {
      if (other === idea) continue;
      const has = other.parentIds.includes(idea.id);
      if (inspires.includes(other.id) && !has) other.parentIds = [...other.parentIds, idea.id];
      if (!inspires.includes(other.id) && has) other.parentIds = other.parentIds.filter((p) => p !== idea.id);
    }
    this.changed();
    this.refreshReadmes(idea.id);
    for (const id of inspires) this.refreshReadmes(id);
    return { ok: true, id: idea.id };
  }

  /** Anyone can edit any idea. */
  edit(_userId: string, ideaId: unknown, rawTitle: unknown, rawDetails: unknown): WsAck {
    const idea = this.ideas.find((i) => i.id === ideaId);
    if (!idea) return { ok: false, error: "That idea no longer exists." };
    const checked = this.checkText(rawTitle, rawDetails);
    if (!checked.ok) return checked.ack;
    // Saving without a change (the idea page does) mustn't send the idea to be placed again.
    if (checked.title === idea.title && checked.details === idea.details) return { ok: true, id: idea.id };
    idea.title = checked.title;
    idea.details = checked.details;
    if (!idea.blend) {
      this.raw.delete(idea.id);
      this.rawBy.delete(idea.id);
      this.generation++;
    }
    this.changed();
    this.schedule();
    this.refreshReadmes(idea.id);
    return { ok: true, id: idea.id };
  }

  /** Sets an idea's pros and cons (Markdown). Anyone can. They don't move the idea. */
  notes(ideaId: unknown, rawPros: unknown, rawCons: unknown): WsAck {
    const idea = this.ideas.find((i) => i.id === ideaId);
    if (!idea) return { ok: false, error: "That idea no longer exists." };
    const pros = cleanText(rawPros, LIMITS.notes);
    const cons = cleanText(rawCons, LIMITS.notes);
    if (pros.length > LIMITS.notes || cons.length > LIMITS.notes) {
      return { ok: false, error: `Keep the pros and the cons to ${LIMITS.notes} characters each.` };
    }
    if (this.opts.isProfane(pros) || this.opts.isProfane(cons)) return { ok: false, error: "Let's keep it friendly. Try different words." };
    if (pros === (idea.pros ?? "") && cons === (idea.cons ?? "")) return { ok: true, id: idea.id };
    idea.pros = pros;
    idea.cons = cons;
    this.changed();
    return { ok: true, id: idea.id };
  }

  /**
   * Anyone can move an idea once it has been placed. Each value is clamped to -10..10.
   * Null hands it back to the AI's spot.
   */
  move(_userId: string, ideaId: unknown, rawPosition: unknown): WsAck {
    const idea = this.ideas.find((i) => i.id === ideaId);
    if (!idea) return { ok: false, error: "That idea no longer exists." };
    if (!idea.position) return { ok: false, error: "Wait until the idea has been placed." };
    if (rawPosition === null) {
      this.manual.delete(idea.id);
    } else {
      const n = this.axes.length;
      if (!Array.isArray(rawPosition) || rawPosition.length < n || !rawPosition.slice(0, n).every((v) => typeof v === "number" && Number.isFinite(v))) {
        return { ok: false, error: `Give a number for each of the ${n} priorities.` };
      }
      this.manual.set(idea.id, (rawPosition as number[]).slice(0, n).map((v) => round(clampToRange(v))));
    }
    this.applyPositions();
    this.changed();
    return { ok: true, id: idea.id };
  }

  // ---------- Blends and final ideas ----------

  /**
   * Combines 2 to 4 placed ideas into a new one at the weighted average of their
   * positions. The AI writes its title and details in the background.
   */
  blend(userId: string, rawSources: unknown): WsAck {
    const author = this.users.get(userId);
    if (!author) return { ok: false, error: "Join first." };
    if (!Array.isArray(rawSources)) return { ok: false, error: "Pick the ideas to blend." };
    if (rawSources.length < BLEND.min || rawSources.length > BLEND.max) {
      return { ok: false, error: `Blend ${BLEND.min} to ${BLEND.max} ideas.` };
    }
    const picked: Array<{ idea: WsIdea; weight: number }> = [];
    for (const raw of rawSources as Array<{ ideaId?: unknown; weight?: unknown }>) {
      const idea = this.ideas.find((i) => i.id === raw?.ideaId);
      if (!idea) return { ok: false, error: "One of those ideas no longer exists." };
      if (picked.some((p) => p.idea === idea)) return { ok: false, error: "Pick each idea only once." };
      if (idea.final) return { ok: false, error: `"${idea.title}" is final, so it isn't blended any more.` };
      if (!idea.position) return { ok: false, error: "Wait until every idea has been placed." };
      const w = raw?.weight;
      if (typeof w !== "number" || !Number.isFinite(w) || w < WEIGHT_RANGE.min || w > WEIGHT_RANGE.max) {
        return { ok: false, error: `Give each idea a weight from ${WEIGHT_RANGE.min} to ${WEIGHT_RANGE.max}.` };
      }
      picked.push({ idea, weight: w });
    }
    const total = picked.reduce((sum, p) => sum + p.weight, 0);
    const sources: BlendSource[] = picked.map((p) => ({ ideaId: p.idea.id, weight: round(p.weight / total), takes: "" }));
    // Rounding can leave the shares a hair off 1: give the difference to the heaviest.
    const heaviest = sources.reduce((a, b) => (b.weight > a.weight ? b : a));
    heaviest.weight = round(heaviest.weight + 1 - sources.reduce((sum, s) => sum + s.weight, 0));

    const fallback = this.fallbackBlend(sources);
    const idea: WsIdea = {
      id: randomUUID().slice(0, 8),
      title: fallback.title,
      details: fallback.details,
      authorId: userId,
      authorName: author,
      // Its sources are also its links, so the inspirations view and links editor see them.
      parentIds: sources.map((src) => src.ideaId),
      position: null,
      placement: "blend",
      blend: { sources, status: this.opts.blender ? "writing" : "ready" },
      createdAt: Date.now(),
    };
    this.ideas.push(idea);
    this.applyPositions();
    this.changed();
    if (this.opts.blender) this.background(() => this.writeBlend(idea));
    return { ok: true, id: idea.id };
  }

  /** Anyone can mark an idea final, or take the mark off. A final idea gets a README. */
  setFinal(ideaId: unknown, final: unknown): WsAck {
    const idea = this.ideas.find((i) => i.id === ideaId);
    if (!idea) return { ok: false, error: "That idea no longer exists." };
    if (final === true) {
      idea.final = true;
      this.startReadme(idea);
    } else {
      delete idea.final;
      delete idea.readme;
    }
    this.changed();
    return { ok: true, id: idea.id };
  }

  private fallbackBlend(sources: BlendSource[]): { title: string; details: string } {
    const named = sources
      .map((s) => ({ s, idea: this.ideas.find((i) => i.id === s.ideaId)! }))
      .sort((a, b) => b.s.weight - a.s.weight);
    const title = named
      .slice(0, 2)
      .map((n) => n.idea.title)
      .join(" × ")
      .slice(0, LIMITS.title);
    const list = named.map((n) => `${n.idea.title} (${Math.round(n.s.weight * 100)}%)`);
    const details = `A blend of ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}.`.slice(0, LIMITS.details);
    return { title, details };
  }

  private async writeBlend(idea: WsIdea): Promise<void> {
    const blend = idea.blend!;
    const order = [...blend.sources].sort((a, b) => b.weight - a.weight);
    const text = await this.opts.blender!.blend({
      prompt: this.prompt,
      axes: [...this.axes],
      sources: order.map((s) => {
        const src = this.ideas.find((i) => i.id === s.ideaId)!;
        return { title: src.title, details: src.details, weight: s.weight };
      }),
    });
    if (!this.ideas.includes(idea)) return; // reset meanwhile
    if (text) {
      idea.title = text.title;
      idea.details = text.details;
      order.forEach((s, i) => (s.takes = text.takes[i] ?? ""));
    }
    blend.status = "ready";
    this.changed();
    this.refreshReadmes(idea.id);
  }

  private startReadme(idea: WsIdea): void {
    const markdown = (wrapUp = fallbackWrapUp(this.ideas, idea)) =>
      buildReadme({ prompt: this.prompt, axes: this.axes, ideas: this.ideas, final: idea, wrapUp, date: new Date() });
    if (!this.opts.blender) {
      idea.readme = { status: "ready", markdown: markdown() };
      return;
    }
    const ticket = {};
    this.readmeTickets.set(idea.id, ticket);
    idea.readme = { status: "writing", markdown: "" };
    const req = wrapUpRequest(this.prompt, this.axes, this.ideas, idea);
    this.background(async () => {
      const wrapUp = await this.opts.blender!.wrapUp(req);
      // Dropped if the idea was un-marked, reset, or the README was started again meanwhile.
      if (!this.ideas.includes(idea) || !idea.final || this.readmeTickets.get(idea.id) !== ticket) return;
      idea.readme = { status: "ready", markdown: markdown(wrapUp ?? undefined) };
      this.changed();
    });
  }

  /** Rewrites the README of every final idea whose chain includes this idea. */
  private refreshReadmes(changedId: string): void {
    for (const idea of this.ideas) {
      if (idea.final && lineage(this.ideas, idea.id).some((i) => i.id === changedId)) this.startReadme(idea);
    }
  }

  private background(task: () => Promise<void>): void {
    const p = task()
      .catch((err) => console.error("Idea Space background task failed:", err))
      .finally(() => this.writing.delete(p));
    this.writing.add(p);
  }

  reset(): void {
    this.prompt = "";
    this.axes = [];
    this.ideas = [];
    this.raw.clear();
    this.rawBy.clear();
    this.manual.clear();
    this.scales = null;
    this.generation++;
    this.changed();
  }

  // ---------- State ----------

  state(): WorkspaceState {
    return {
      prompt: this.prompt,
      axes: [...this.axes],
      ideas: this.ideas.map((i) => ({ ...i, position: i.position ? ([...i.position] as Vec3) : null })),
      userCount: this.users.size,
      calibrated: this.scales !== null,
      aiAvailable: this.opts.placer !== null,
    };
  }

  /** Resolves once every idea that can be placed has been placed. For tests and shutdown. */
  async settled(): Promise<void> {
    let last: Promise<void> | undefined;
    while (last !== this.queue || this.writing.size > 0) {
      last = this.queue;
      await last;
      await Promise.all([...this.writing]);
    }
  }

  // ---------- Placement ----------

  /** Unique ids that all exist, or null if any doesn't (or it isn't a list of strings). */
  private existingIds(raw: unknown): string[] | null {
    if (!Array.isArray(raw) || !raw.every((id) => typeof id === "string")) return null;
    const ids = [...new Set(raw as string[])];
    return ids.every((id) => this.ideas.some((i) => i.id === id)) ? ids : null;
  }

  private createIdea(userId: string, rawTitle: unknown, rawDetails: unknown, parentIds: string[]): WsAck {
    const author = this.users.get(userId);
    if (!author) return { ok: false, error: "Join first." };
    if (!this.prompt || this.axes.length === 0) return { ok: false, error: "Set the prompt and priorities first." };
    const checked = this.checkText(rawTitle, rawDetails);
    if (!checked.ok) return checked.ack;
    const idea: WsIdea = {
      id: randomUUID().slice(0, 8),
      title: checked.title,
      details: checked.details,
      authorId: userId,
      authorName: author,
      parentIds,
      position: null,
      placement: "waiting",
      createdAt: Date.now(),
    };
    this.ideas.push(idea);
    this.generation++;
    this.changed();
    this.schedule();
    return { ok: true, id: idea.id };
  }

  private checkText(
    rawTitle: unknown,
    rawDetails: unknown,
  ): { ok: true; title: string; details: string } | { ok: false; ack: WsAck } {
    const title = clean(rawTitle, LIMITS.title);
    const details = cleanText(rawDetails, LIMITS.details);
    if (!title) return { ok: false, ack: { ok: false, error: "Give the idea a title." } };
    if (title.length > LIMITS.title) return { ok: false, ack: { ok: false, error: `Keep the title to ${LIMITS.title} characters.` } };
    if (details.length > LIMITS.details) {
      return { ok: false, ack: { ok: false, error: `Keep the details to ${LIMITS.details} characters.` } };
    }
    if (this.opts.isProfane(title) || this.opts.isProfane(details)) {
      return { ok: false, ack: { ok: false, error: "Let's keep it friendly. Try different words." } };
    }
    return { ok: true, title, details };
  }

  /** Runs placement after the current change. Calls never overlap. */
  private schedule(): void {
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.running = true;
    this.queue = this.queue.then(async () => {
      try {
        do {
          this.rerun = false;
          await this.placeAll();
        } while (this.rerun);
      } finally {
        this.running = false;
      }
    });
  }

  private async placeAll(): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt++) {
      if (this.axes.length === 0 || this.ideas.length < MIN_IDEAS_TO_PLOT) {
        for (const idea of this.ideas) {
          idea.position = null;
          if (!idea.blend) idea.placement = "waiting";
        }
        this.changed();
        return;
      }
      // Blends are never scored: they sit between their sources.
      const scorable = this.ideas.filter((i) => !i.blend);
      const pending = this.scales ? scorable.filter((i) => !this.raw.has(i.id)) : scorable;
      if (pending.length === 0) return;

      const generation = this.generation;
      for (const idea of pending) if (!this.manual.has(idea.id)) idea.placement = "placing";
      this.changed();
      const scores = await this.score(pending);
      if (generation !== this.generation) continue; // something changed meanwhile: score again

      for (const idea of pending) {
        this.raw.set(idea.id, scores[idea.id].values);
        this.rawBy.set(idea.id, scores[idea.id].by);
      }
      if (!this.scales) this.scales = this.calibrate();
      this.applyPositions();
      this.changed();
      return;
    }
  }

  private async score(list: WsIdea[]): Promise<Record<string, { values: number[]; by: "ai" | "estimate" }>> {
    const n = this.axes.length;
    const req: PlaceRequest = {
      prompt: this.prompt,
      axes: [...this.axes],
      ideas: list.map((idea) => {
        const parents = idea.parentIds
          .map((id) => this.ideas.find((p) => p.id === id))
          .filter((p): p is WsIdea => p !== undefined)
          .map((p) => ({ title: p.title, details: p.details, ...(this.raw.has(p.id) ? { score: this.raw.get(p.id) } : {}) }));
        return {
          id: idea.id,
          title: idea.title,
          details: idea.details,
          ...(parents.length > 0 ? { parents } : {}),
        };
      }),
      anchors: this.ideas
        .filter((i) => this.raw.has(i.id) && !list.includes(i))
        .slice(0, 30)
        .map((i) => ({ title: i.title, score: this.raw.get(i.id)! })),
    };

    let result: Record<string, number[]> | null = null;
    if (this.opts.placer) {
      try {
        result = await this.opts.placer(req);
      } catch {
        result = null;
      }
    }

    const out: Record<string, { values: number[]; by: "ai" | "estimate" }> = {};
    for (const idea of list) {
      const fromAi = result?.[idea.id];
      if (fromAi && fromAi.length >= n && fromAi.slice(0, n).every(Number.isFinite)) {
        out[idea.id] = { values: fromAi.slice(0, n), by: "ai" };
      } else {
        out[idea.id] = { values: this.estimate(idea), by: "estimate" };
      }
    }
    return out;
  }

  /** A rough, stable spot for when the AI is unavailable: near the middle of its parents, or spread out. */
  private estimate(idea: WsIdea): number[] {
    const parentRaws = idea.parentIds.map((id) => this.raw.get(id)).filter((r): r is number[] => r !== undefined);
    return this.axes.map((axis, i) => {
      const jitter = hashUnit(`${idea.id}:${idea.title}:${axis}:${i}`);
      // A rough guess shouldn't claim an extreme: originals stay within the first round's spread.
      if (parentRaws.length === 0) return round(jitter * FIRST_ROUND_SPREAD);
      const mean = parentRaws.reduce((sum, r) => sum + r[i], 0) / parentRaws.length;
      return round(mean + jitter * 3);
    });
  }

  /**
   * Fixes the scale from the original ideas: they spread over -FIRST_ROUND_SPREAD..FIRST_ROUND_SPREAD.
   * The scale only ever shrinks the scores, never stretches them: a first round that sits
   * close together keeps the AI's own numbers (its -10..10 scale, where 0 is neutral), so
   * later ideas that score outside it land in proportion instead of being pushed to the edge.
   */
  private calibrate(): Scale[] {
    const originals = this.ideas.filter((i) => i.parentIds.length === 0 && this.raw.has(i.id));
    const basis = originals.length > 0 ? originals : this.ideas.filter((i) => this.raw.has(i.id));
    const minSpan = 2 * FIRST_ROUND_SPREAD;
    return this.axes.map((_, axis) => {
      const values = basis.map((i) => this.raw.get(i.id)![axis]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      if (Number.isFinite(min) && max - min >= minSpan) return { min, max };
      return { min: -FIRST_ROUND_SPREAD, max: FIRST_ROUND_SPREAD };
    });
  }

  private applyPositions(): void {
    if (!this.scales) return;
    for (const idea of this.ideas) {
      const manual = this.manual.get(idea.id);
      if (manual) {
        const position: Vec3 = [0, 0, 0];
        manual.forEach((v, axis) => (position[axis] = v));
        idea.position = position;
        idea.placement = "manual";
        continue;
      }
      if (idea.blend) continue;
      const raw = this.raw.get(idea.id);
      if (!raw) continue;
      const position: Vec3 = [0, 0, 0];
      this.scales.forEach((scale, axis) => {
        const t = (raw[axis] - scale.min) / (scale.max - scale.min);
        position[axis] = round(clampToRange(-FIRST_ROUND_SPREAD + 2 * FIRST_ROUND_SPREAD * t));
      });
      idea.position = position;
      idea.placement = this.rawBy.get(idea.id) ?? "estimate";
    }
    // Blends last, oldest first, so a blend of blends uses its sources' fresh spots.
    // A blend moved by hand stays where it was put (it was placed above, with the others).
    for (const idea of [...this.ideas].filter((i) => i.blend && !this.manual.has(i.id)).sort((a, b) => a.createdAt - b.createdAt)) {
      const placed = idea.blend!.sources
        .map((s) => ({ w: s.weight, pos: this.ideas.find((i) => i.id === s.ideaId)?.position ?? null }))
        .filter((s): s is { w: number; pos: Vec3 } => s.pos !== null);
      const total = placed.reduce((sum, s) => sum + s.w, 0);
      idea.position =
        total > 0 ? ([0, 1, 2].map((k) => round(placed.reduce((sum, s) => sum + s.w * s.pos[k], 0) / total)) as Vec3) : null;
      idea.placement = "blend";
    }
  }

  // ---------- Saving ----------

  private changed(): void {
    this.save();
    this.opts.onChange(this.state());
  }

  private save(): void {
    if (!this.opts.file) return;
    const saved: Saved = {
      prompt: this.prompt,
      axes: this.axes,
      ideas: this.ideas,
      users: [...this.users],
      raw: [...this.raw],
      rawBy: [...this.rawBy],
      scales: this.scales,
      manual: [...this.manual],
    };
    try {
      mkdirSync(path.dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(saved));
      renameSync(tmp, this.opts.file);
    } catch (err) {
      console.error("Could not save the workspace:", err);
    }
  }

  private load(): void {
    if (!this.opts.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.opts.file, "utf8")) as Saved;
      this.prompt = saved.prompt ?? "";
      this.axes = saved.axes ?? [];
      // Older saves had a single parentId.
      this.ideas = (saved.ideas ?? []).map((i) => {
        const old = i as WsIdea & { parentId?: string | null };
        const { parentId, ...rest } = old;
        return { ...rest, parentIds: Array.isArray(old.parentIds) ? old.parentIds : parentId ? [parentId] : [] };
      });
      this.users = new Map(saved.users ?? []);
      this.raw = new Map(saved.raw ?? []);
      this.rawBy = new Map(saved.rawBy ?? []);
      this.scales = saved.scales ?? null;
      this.manual = new Map(saved.manual ?? []);
      // Older saves could hold positions beyond the cube.
      for (const idea of this.ideas) if (idea.position) idea.position = idea.position.map((v) => round(clampToRange(v))) as Vec3;
      for (const idea of this.ideas) if (idea.placement === "placing") idea.placement = "waiting";
      // Recompute positions from the saved scores, so a change to the scale applies to older saves too.
      this.applyPositions();
      // Writing that was cut off by a restart: blends keep their plain text, READMEs are written again.
      for (const idea of this.ideas) if (idea.blend?.status === "writing") idea.blend.status = "ready";
      for (const idea of this.ideas) if (idea.final && idea.readme?.status !== "ready") this.startReadme(idea);
      this.schedule();
    } catch {
      // Nothing saved yet.
    }
  }
}
