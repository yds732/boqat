// The Map stage on the server: votes and marks on 3D ideas, and the shared
// mind map built from the kept ones, as a strict tree. It reads the workspace
// but never changes it. Every change is saved and broadcast.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WorkspaceState } from "@idea-collider/shared/workspace";
import {
  CARD_KINDS,
  MAP_LIMITS,
  isDescendant,
  suggestedMark,
  type CardDraft,
  type CardEdit,
  type IdeaMark,
  type MapCard,
  type Mark,
  type MindMapState,
  type MmAck,
  type Votes,
} from "@idea-collider/shared/mindmap";
import { templateStarter, type StarterCard, type StarterPlan, type StarterRequest, type StarterWriter } from "./starter";

export interface MindMapOptions {
  /** The workspace as it is now. */
  workspace: () => WorkspaceState;
  /** Suggests the starter map, or null to always use the template. */
  writer: StarterWriter | null;
  onChange: (state: MindMapState) => void;
  /** Where to save, so a restart keeps the map. Leave out to keep it in memory. */
  file?: string;
}

interface Saved {
  prompt: string;
  votes: Votes;
  overrides: Record<string, Mark>;
  includeMaybe: boolean;
  cards: MapCard[];
  centreId: string | null;
  ready: boolean;
  starterBy: "ai" | "template" | null;
  builtAt: number | null;
  picks?: Record<string, string>;
}

const MARKS: Mark[] = ["keep", "maybe", "dim"];
const fail = (error: string): MmAck => ({ ok: false, error });
const GONE = "That card no longer exists.";

/** Trims a text field; null if it's not a string or too long. */
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length <= max ? s : null;
};

export class MindMap {
  private prompt = "";
  private votes: Votes = {};
  private overrides: Record<string, Mark> = {};
  private includeMaybe = false;
  private cards: MapCard[] = [];
  private centreId: string | null = null;
  private isReady = false;
  private starterBy: "ai" | "template" | null = null;
  private builtAt: number | null = null;
  private building: Promise<void> | null = null;
  private picks: Record<string, string> = {};
  private people: { userId: string; name: string }[] = [];

  constructor(private readonly opts: MindMapOptions) {
    this.load();
    this.sync(false);
  }

  // ---------- Votes and marks ----------

  vote(ideaId: unknown, voterId: unknown, vote: unknown): MmAck {
    if (!this.hasIdea(ideaId)) return fail("That idea no longer exists.");
    if (typeof voterId !== "string" || !voterId || voterId.length > 64) return fail("Open the Idea Space first.");
    if (vote !== 1 && vote !== -1 && vote !== 0) return fail("Unknown vote.");
    const forIdea = (this.votes[ideaId] ??= {});
    if (vote === 0) delete forIdea[voterId];
    else forIdea[voterId] = vote;
    if (Object.keys(forIdea).length === 0) delete this.votes[ideaId];
    return this.changed();
  }

  mark(ideaId: unknown, mark: unknown): MmAck {
    if (!this.hasIdea(ideaId)) return fail("That idea no longer exists.");
    if (mark === null) delete this.overrides[ideaId];
    else if (MARKS.includes(mark as Mark)) this.overrides[ideaId] = mark as Mark;
    else return fail("Unknown mark.");
    return this.changed();
  }

  // ---------- Picks ----------

  /** One pick per person; a pick for a new idea replaces the old one. */
  pick(userId: unknown, ideaId: unknown): MmAck {
    if (typeof userId !== "string" || !userId || userId.length > 64) return fail("Open the Idea Space first.");
    if (ideaId === null) delete this.picks[userId];
    else if (this.hasIdea(ideaId)) this.picks[userId] = ideaId;
    else return fail("That idea no longer exists.");
    return this.everyonePicked() ? this.build() : this.changed();
  }

  /** Who is connected now. Someone leaving can complete the picks. */
  setPeople(people: { userId: string; name: string }[]): void {
    this.people = people;
    if (this.everyonePicked()) this.build();
    else this.opts.onChange(this.state());
  }

  private everyonePicked(): boolean {
    if (this.cards.length || this.building || !this.people.length) return false;
    return this.people.every((p) => this.picks[p.userId]);
  }

  setIncludeMaybe(on: unknown): MmAck {
    this.includeMaybe = on === true;
    return this.changed();
  }

  // ---------- Building ----------

  /** Builds the starter map. Resolves in the background; settled() waits for it. */
  build(): MmAck {
    if (this.building) return { ok: true };
    if (this.cards.length) return fail("The map is already built. Start it again first.");
    const ws = this.opts.workspace();
    const included = ws.ideas.filter((i) => this.included(i.id)).map((i) => i.id);
    if (!included.length) return fail("Pick at least one idea first.");
    // Each pick counts as an up vote, so the most picked idea lands in the centre.
    const votes = structuredClone(this.votes);
    for (const [userId, ideaId] of Object.entries(this.picks)) (votes[ideaId] ??= {})[`pick:${userId}`] = 1;
    const req: StarterRequest = { prompt: ws.prompt, axes: ws.axes, ideas: ws.ideas, votes, included };
    const prompt = ws.prompt;
    this.building = (async () => {
      // Yield first, so this.building is set before the code below clears it.
      await Promise.resolve();
      let plan: StarterPlan | null = null;
      if (this.opts.writer) {
        try {
          plan = await this.opts.writer(req);
        } catch {
          plan = null;
        }
      }
      this.building = null;
      // A new project or a map built meanwhile makes this one moot.
      if (this.opts.workspace().prompt !== prompt || this.cards.length) {
        this.changed();
        return;
      }
      this.starterBy = plan ? "ai" : "template";
      this.plant(plan ?? templateStarter(req));
      this.changed();
    })();
    return this.changed();
  }

  /** Throws the map away (votes and marks stay) so it can be built again. */
  clear(): MmAck {
    this.cards = [];
    this.centreId = null;
    this.isReady = false;
    this.starterBy = null;
    this.builtAt = null;
    this.picks = {};
    return this.changed();
  }

  // ---------- Cards ----------

  add(draft: CardDraft, userId: string): MmAck {
    if (!draft || typeof draft !== "object") return fail("Nothing to add.");
    if (!this.card(draft.parentId)) return fail(GONE);
    const title = clean(draft.title, MAP_LIMITS.title);
    if (!title) return fail(`Give the card a title of at most ${MAP_LIMITS.title} characters.`);
    const description = clean(draft.description ?? "", MAP_LIMITS.description);
    if (description === null) return fail(`Descriptions are at most ${MAP_LIMITS.description} characters.`);
    const kind = draft.kind ?? "idea";
    if (!CARD_KINDS.includes(kind)) return fail("Unknown card type.");
    const sourceIds = Array.isArray(draft.sourceIds) ? [...new Set(draft.sourceIds)] : [];
    for (const s of sourceIds) {
      if (!this.hasIdea(s)) return fail("That idea no longer exists.");
      if (this.cards.some((c) => c.sourceIds.includes(s))) return fail("That idea is already on the map.");
    }
    const card: MapCard = {
      id: randomUUID(),
      title,
      description,
      notes: "",
      kind,
      parentId: draft.parentId,
      order: 0,
      sourceIds,
      pinned: null,
      createdBy: typeof userId === "string" ? userId.slice(0, 64) : "",
      updatedAt: Date.now(),
    };
    this.cards.push(card);
    this.placeAmongSiblings(card, typeof draft.order === "number" ? draft.order : Infinity);
    this.changed();
    return { ok: true, id: card.id };
  }

  edit(edit: CardEdit): MmAck {
    const card = this.card(edit?.cardId);
    if (!card) return fail(GONE);
    const next: Partial<MapCard> = {};
    if (edit.title !== undefined) {
      const title = clean(edit.title, MAP_LIMITS.title);
      if (!title) return fail(`Titles are 1 to ${MAP_LIMITS.title} characters.`);
      next.title = title;
    }
    for (const field of ["description", "notes"] as const) {
      if (edit[field] === undefined) continue;
      const value = clean(edit[field], MAP_LIMITS[field]);
      if (value === null) return fail(`That ${field === "notes" ? "note" : "description"} is too long (at most ${MAP_LIMITS[field]} characters).`);
      next[field] = value;
    }
    if (edit.kind !== undefined) {
      if (!CARD_KINDS.includes(edit.kind)) return fail("Unknown card type.");
      next.kind = edit.kind;
    }
    Object.assign(card, next, { updatedAt: Date.now() });
    return this.changed();
  }

  move(payload: { cardId: string; parentId: string; order: number }): MmAck {
    const card = this.card(payload?.cardId);
    const parent = this.card(payload?.parentId);
    if (!card || !parent) return fail(GONE);
    if (card.id === this.centreId) return fail("The main idea stays in the centre. Make another card the main idea instead.");
    if (parent.id === card.id || isDescendant(this.cards, card.id, parent.id)) return fail("A card can't move inside its own branch.");
    const from = card.parentId;
    card.parentId = parent.id;
    card.updatedAt = Date.now();
    this.placeAmongSiblings(card, typeof payload.order === "number" ? payload.order : Infinity);
    if (from && from !== parent.id) this.renumber(from);
    return this.changed();
  }

  pin(payload: { cardId: string; pinned: [number, number] | null }): MmAck {
    const card = this.card(payload?.cardId);
    if (!card) return fail(GONE);
    const p = payload.pinned;
    if (p !== null && !(Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)))) {
      return fail("Unknown position.");
    }
    card.pinned = p ? [p[0], p[1]] : null;
    return this.changed();
  }

  /** Merges every card into the first: titles joined, text concatenated, sources and children combined. */
  merge(payload: { cardIds: string[] }): MmAck {
    const ids = Array.isArray(payload?.cardIds) ? [...new Set(payload.cardIds)] : [];
    const cards = ids.map((id) => this.card(id));
    if (cards.length < 2) return fail("Pick two or more cards to merge.");
    if (cards.some((c) => !c)) return fail(GONE);
    const [survivor, ...rest] = cards as MapCard[];
    const removed = new Set(rest.map((c) => c.id));
    const join = (values: string[], sep: string, max: number) => values.filter(Boolean).join(sep).slice(0, max).trim();
    survivor.title = join(cards.map((c) => c!.title), " + ", MAP_LIMITS.title);
    survivor.description = join(cards.map((c) => c!.description), "\n\n", MAP_LIMITS.description);
    survivor.notes = join(cards.map((c) => c!.notes), "\n\n", MAP_LIMITS.notes);
    survivor.sourceIds = [...new Set(cards.flatMap((c) => c!.sourceIds))];
    survivor.updatedAt = Date.now();
    if (this.centreId && removed.has(this.centreId)) {
      survivor.parentId = null;
      this.centreId = survivor.id;
    }
    // If the survivor hung under a merged card, it takes that card's place.
    while (survivor.parentId && removed.has(survivor.parentId)) survivor.parentId = this.card(survivor.parentId)!.parentId;
    for (const c of this.cards) if (c.parentId && removed.has(c.parentId) && c !== survivor) c.parentId = survivor.id;
    this.cards = this.cards.filter((c) => !removed.has(c.id));
    this.renumberAll();
    this.changed();
    return { ok: true, id: survivor.id };
  }

  delete(payload: { cardId: string }): MmAck {
    const card = this.card(payload?.cardId);
    if (!card) return fail(GONE);
    if (card.id === this.centreId) return fail("The main idea can't be deleted. Make another card the main idea first.");
    const siblings = this.siblings(card.parentId);
    const at = siblings.indexOf(card);
    const children = this.siblings(card.id);
    // Children take the deleted card's place among its siblings.
    const order = [...siblings.slice(0, at), ...children, ...siblings.slice(at + 1)];
    for (const c of children) c.parentId = card.parentId;
    order.forEach((c, n) => (c.order = n));
    this.cards = this.cards.filter((c) => c !== card);
    return this.changed();
  }

  /** Makes a card the main idea. The old centre becomes its child. */
  centre(payload: { cardId: string }): MmAck {
    const card = this.card(payload?.cardId);
    if (!card) return fail(GONE);
    if (card.id === this.centreId) return { ok: true };
    const old = this.card(this.centreId);
    const from = card.parentId;
    card.parentId = null;
    this.centreId = card.id;
    if (old) {
      old.parentId = card.id;
      this.placeAmongSiblings(old, Infinity);
    }
    if (from) this.renumber(from);
    return this.changed();
  }

  /** Puts cards back as they were (and removes others): undo for a delete or a merge. Refused if the tree would break. */
  restore(payload: { cards: MapCard[]; removeIds: string[] }): MmAck {
    const incoming = Array.isArray(payload?.cards) ? payload.cards : [];
    const removeIds = new Set(Array.isArray(payload?.removeIds) ? payload.removeIds : []);
    const next = this.cards.filter((c) => !removeIds.has(c.id)).map((c) => ({ ...c }));
    for (const raw of incoming) {
      const card = this.sanitise(raw);
      if (!card) return fail("Can't undo that.");
      const at = next.findIndex((c) => c.id === card.id);
      if (at >= 0) next[at] = card;
      else next.push(card);
    }
    if (!this.validTree(next)) return fail("Can't undo that any more: the map has changed.");
    this.cards = next;
    return this.changed();
  }

  ready(payload: { ready: boolean }): MmAck {
    if (payload?.ready && !this.cards.length) return fail("Build the map first.");
    this.isReady = payload?.ready === true;
    return this.changed();
  }

  // ---------- Following the workspace ----------

  /** Call when the workspace changes: a new prompt starts afresh; deleted ideas drop out. */
  sync(emit = true): void {
    const ws = this.opts.workspace();
    if (ws.prompt !== this.prompt) {
      this.prompt = ws.prompt;
      this.votes = {};
      this.overrides = {};
      this.includeMaybe = false;
      this.cards = [];
      this.centreId = null;
      this.isReady = false;
      this.starterBy = null;
      this.builtAt = null;
      this.picks = {};
    }
    const ids = new Set(ws.ideas.map((i) => i.id));
    for (const id of Object.keys(this.votes)) if (!ids.has(id)) delete this.votes[id];
    for (const id of Object.keys(this.overrides)) if (!ids.has(id)) delete this.overrides[id];
    for (const [u, id] of Object.entries(this.picks)) if (!ids.has(id)) delete this.picks[u];
    for (const c of this.cards) if (c.sourceIds.some((s) => !ids.has(s))) c.sourceIds = c.sourceIds.filter((s) => ids.has(s));
    if (emit) this.changed();
    else this.save();
  }

  state(): MindMapState {
    const workspace = this.opts.workspace();
    const marks: Record<string, IdeaMark> = {};
    for (const i of workspace.ideas) marks[i.id] = { suggested: suggestedMark(this.votes, i.id), override: this.overrides[i.id] ?? null };
    return {
      workspace,
      votes: structuredClone(this.votes),
      marks,
      includeMaybe: this.includeMaybe,
      cards: structuredClone(this.cards),
      centreId: this.centreId,
      ready: this.isReady,
      building: this.building !== null,
      starterBy: this.starterBy,
      builtAt: this.builtAt,
      picks: { ...this.picks },
      people: this.people.map((p) => ({ ...p })),
    };
  }

  /** Resolves once a starter map being built is done. For tests. */
  async settled(): Promise<void> {
    while (this.building) await this.building;
  }

  // ---------- Internals ----------

  private included(ideaId: string): boolean {
    const picked = Object.values(this.picks);
    if (picked.length) return picked.includes(ideaId);
    const mark = this.overrides[ideaId] ?? suggestedMark(this.votes, ideaId);
    return mark === "keep" || (mark === "maybe" && this.includeMaybe);
  }

  /** Turns a starter plan into cards. */
  private plant(plan: StarterPlan): void {
    const ideas = new Set(this.opts.workspace().ideas.map((i) => i.id));
    const now = Date.now();
    const cards: MapCard[] = [];
    const used = new Set<string>();
    const make = (s: StarterCard, parentId: string | null, order: number): void => {
      const sourceIds = s.sourceIds.filter((id) => ideas.has(id) && !used.has(id));
      sourceIds.forEach((id) => used.add(id));
      const card: MapCard = {
        id: randomUUID(),
        title: s.title.slice(0, MAP_LIMITS.title) || "Untitled",
        description: s.description.slice(0, MAP_LIMITS.description),
        notes: "",
        kind: s.kind,
        parentId,
        order,
        sourceIds,
        pinned: null,
        createdBy: "starter",
        updatedAt: now,
      };
      cards.push(card);
      s.children.forEach((c, n) => make(c, card.id, n));
    };
    make({ ...plan.centre, children: [] }, null, 0);
    const centre = cards[0];
    [...plan.centre.children, ...plan.branches].forEach((b, n) => make(b, centre.id, n));
    this.cards = cards;
    this.centreId = centre.id;
    this.builtAt = now;
  }

  private card(id: unknown): MapCard | undefined {
    return typeof id === "string" ? this.cards.find((c) => c.id === id) : undefined;
  }

  private siblings(parentId: string | null): MapCard[] {
    return this.cards.filter((c) => c.parentId === parentId && c.id !== this.centreId).sort((a, b) => a.order - b.order);
  }

  /** Puts a card at `index` among its siblings and renumbers them 0, 1, 2… */
  private placeAmongSiblings(card: MapCard, index: number): void {
    const others = this.siblings(card.parentId).filter((c) => c !== card);
    const at = Math.max(0, Math.min(others.length, Math.floor(index)));
    others.splice(Number.isFinite(at) ? at : others.length, 0, card);
    others.forEach((c, n) => (c.order = n));
  }

  private renumber(parentId: string): void {
    this.siblings(parentId).forEach((c, n) => (c.order = n));
  }

  private renumberAll(): void {
    for (const id of new Set(this.cards.map((c) => c.parentId))) if (id) this.renumber(id);
  }

  private sanitise(raw: unknown): MapCard | null {
    if (!raw || typeof raw !== "object") return null;
    const c = raw as MapCard;
    const title = clean(c.title, MAP_LIMITS.title);
    const description = clean(c.description, MAP_LIMITS.description);
    const notes = clean(c.notes, MAP_LIMITS.notes);
    if (typeof c.id !== "string" || !title || description === null || notes === null || !CARD_KINDS.includes(c.kind)) return null;
    if (c.parentId !== null && typeof c.parentId !== "string") return null;
    const ideas = new Set(this.opts.workspace().ideas.map((i) => i.id));
    return {
      id: c.id,
      title,
      description,
      notes,
      kind: c.kind,
      parentId: c.parentId,
      order: typeof c.order === "number" ? c.order : 0,
      sourceIds: Array.isArray(c.sourceIds) ? c.sourceIds.filter((s) => typeof s === "string" && ideas.has(s)) : [],
      pinned: Array.isArray(c.pinned) && c.pinned.length === 2 ? [Number(c.pinned[0]), Number(c.pinned[1])] : null,
      createdBy: typeof c.createdBy === "string" ? c.createdBy : "",
      updatedAt: Date.now(),
    };
  }

  /** One root (the centre), every parent exists, no loops, each idea on one card. */
  private validTree(cards: MapCard[]): boolean {
    const byId = new Map(cards.map((c) => [c.id, c]));
    if (byId.size !== cards.length) return false;
    const roots = cards.filter((c) => c.parentId === null);
    if (roots.length !== 1 || roots[0].id !== this.centreId) return false;
    for (const c of cards) {
      if (c.parentId !== null && !byId.has(c.parentId)) return false;
      const seen = new Set<string>();
      let at: MapCard | undefined = c;
      while (at && at.parentId !== null) {
        if (seen.has(at.id)) return false;
        seen.add(at.id);
        at = byId.get(at.parentId);
      }
    }
    const sources = cards.flatMap((c) => c.sourceIds);
    return new Set(sources).size === sources.length;
  }

  private hasIdea(ideaId: unknown): ideaId is string {
    return typeof ideaId === "string" && this.opts.workspace().ideas.some((i) => i.id === ideaId);
  }

  private changed(): MmAck {
    this.save();
    this.opts.onChange(this.state());
    return { ok: true };
  }

  private save(): void {
    if (!this.opts.file) return;
    const saved: Saved = {
      prompt: this.prompt,
      votes: this.votes,
      overrides: this.overrides,
      includeMaybe: this.includeMaybe,
      cards: this.cards,
      centreId: this.centreId,
      ready: this.isReady,
      starterBy: this.starterBy,
      builtAt: this.builtAt,
      picks: this.picks,
    };
    try {
      mkdirSync(path.dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(saved));
      renameSync(tmp, this.opts.file);
    } catch (err) {
      console.error("Could not save the map:", err);
    }
  }

  private load(): void {
    if (!this.opts.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.opts.file, "utf8")) as Partial<Saved>;
      this.prompt = saved.prompt ?? "";
      this.votes = saved.votes ?? {};
      this.overrides = saved.overrides ?? {};
      this.includeMaybe = saved.includeMaybe ?? false;
      this.cards = saved.cards ?? [];
      this.centreId = saved.centreId ?? null;
      this.isReady = saved.ready ?? false;
      this.starterBy = saved.starterBy ?? null;
      this.builtAt = saved.builtAt ?? null;
      this.picks = saved.picks ?? {};
    } catch {
      // Nothing saved yet.
    }
  }
}
