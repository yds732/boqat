// The contract for the Map stage (Organise): the step between the 3D Idea
// Space (Explore) and the wrap-up (Communicate). Votes on 3D ideas suggest a
// mark (Keep, Maybe, Dim) that anyone can override; the kept ideas become a
// shared mind map: one main idea in the centre, branches and sub-branches
// around it, as a strict tree. It reads the workspace but never changes it.
// Socket.IO namespace: /mindmap

import type { WorkspaceState } from "./workspace";

export type Mark = "keep" | "maybe" | "dim";
export type CardKind = "idea" | "feature" | "question" | "note";
export type Vote = 1 | -1;
/** Votes per idea: voter id → +1 or -1. */
export type Votes = Record<string, Record<string, Vote>>;

export const MAP_LIMITS = { title: 60, description: 400, notes: 1000 } as const;
export const CARD_KINDS: CardKind[] = ["idea", "feature", "question", "note"];
export const KIND_ICONS: Record<CardKind, string> = { idea: "💡", feature: "✦", question: "?", note: "✎" };

/** One idea's mark. The vote suggests it; a person can override it. */
export interface IdeaMark {
  /** From net votes: above 0 keep, 0 or no votes maybe, below 0 dim. */
  suggested: Mark;
  /** Set by the Keep / Maybe / Dim buttons; null = follow the vote. */
  override: Mark | null;
}

export interface MapCard {
  id: string;
  /** At most MAP_LIMITS.title. */
  title: string;
  description: string;
  notes: string;
  kind: CardKind;
  /** Null only for the centre card. */
  parentId: string | null;
  /** Position among its siblings. */
  order: number;
  /** The 3D ideas this card came from: one when imported, several after a merge, none when made on the map. */
  sourceIds: string[];
  /** Set when someone drags it to a spot by hand; null = placed by the layout. */
  pinned: [number, number] | null;
  createdBy: string;
  updatedAt: number;
}

export interface MindMapState {
  /** The 3D project, read-only here. */
  workspace: WorkspaceState;
  votes: Votes;
  /** Every 3D idea's mark, by idea id. */
  marks: Record<string, IdeaMark>;
  /** Whether Maybe ideas go into the map alongside Keep (shared by everyone). */
  includeMaybe: boolean;
  /** Empty until "Build map". */
  cards: MapCard[];
  centreId: string | null;
  /** "Map is ready" pressed: unlocks the wrap-up document. Editing stays open. */
  ready: boolean;
  /** The starter map is being made. */
  building: boolean;
  starterBy: "ai" | "template" | null;
  /** When the map was built: 3D ideas added after it show as new. */
  builtAt: number | null;
  /** Each person's one pick in the 3D space: user id → idea id. Once picks exist, the map is built from them. */
  picks: Record<string, string>;
  /** Who is connected now, on either page. When all of them have picked, the map builds itself. Not saved. */
  people: { userId: string; name: string }[];
}

/** Who has which card selected, by connection. Not saved. */
export type Presence = Record<string, { name: string; cardId: string | null }>;

export type MmAck = { ok: true; id?: string } | { ok: false; error: string };

export interface CardDraft {
  parentId: string;
  title: string;
  kind?: CardKind;
  description?: string;
  sourceIds?: string[];
  /** Position among the siblings; leave out to add at the end. */
  order?: number;
}

export interface CardEdit {
  cardId: string;
  title?: string;
  description?: string;
  notes?: string;
  kind?: CardKind;
}

export interface MmClientEvents {
  /** Says who this connection is, for votes and presence. */
  "mm:hello": (payload: { userId: string; name: string }) => void;
  /** 1 up, -1 down, 0 takes the vote back. */
  "mm:vote": (payload: { ideaId: string; vote: Vote | 0 }, ack: (res: MmAck) => void) => void;
  /** Overrides the suggested mark, or null to follow the vote again. */
  "mm:mark": (payload: { ideaId: string; mark: Mark | null }, ack: (res: MmAck) => void) => void;
  /** This person's pick (null takes it back). Builds the map once everyone connected has picked. */
  "mm:pick": (payload: { ideaId: string | null }, ack: (res: MmAck) => void) => void;
  "mm:includeMaybe": (payload: { on: boolean }, ack: (res: MmAck) => void) => void;
  /** Builds the starter map (AI, or the template without it). Refused once a map exists. */
  "mm:build": (ack: (res: MmAck) => void) => void;
  /** Throws the map away so it can be built again. */
  "mm:clear": (ack: (res: MmAck) => void) => void;
  "mm:add": (payload: CardDraft, ack: (res: MmAck) => void) => void;
  "mm:edit": (payload: CardEdit, ack: (res: MmAck) => void) => void;
  /** Re-parents a card and its whole sub-branch. */
  "mm:move": (payload: { cardId: string; parentId: string; order: number }, ack: (res: MmAck) => void) => void;
  "mm:pin": (payload: { cardId: string; pinned: [number, number] | null }, ack: (res: MmAck) => void) => void;
  /** Merges two or more cards into the first. */
  "mm:merge": (payload: { cardIds: string[] }, ack: (res: MmAck) => void) => void;
  /** Deletes a card; its children move up to its parent. */
  "mm:delete": (payload: { cardId: string }, ack: (res: MmAck) => void) => void;
  /** Makes a card the main idea; the old centre becomes its child. */
  "mm:centre": (payload: { cardId: string }, ack: (res: MmAck) => void) => void;
  /** Puts cards back as they were and removes others: how undo reverses a delete or a merge. */
  "mm:restore": (payload: { cards: MapCard[]; removeIds: string[] }, ack: (res: MmAck) => void) => void;
  "mm:ready": (payload: { ready: boolean }, ack: (res: MmAck) => void) => void;
  /** Presence only, not saved. */
  "mm:select": (payload: { cardId: string | null }) => void;
}

export interface MmServerEvents {
  "mm:state": (state: MindMapState) => void;
  "mm:presence": (presence: Presence) => void;
}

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

export function suggestedMark(votes: Votes, ideaId: string): Mark {
  const { net } = tally(votes, ideaId);
  return net > 0 ? "keep" : net < 0 ? "dim" : "maybe";
}

export function effectiveMark(state: { votes: Votes; marks: Record<string, { override: Mark | null }> }, ideaId: string): Mark {
  return state.marks[ideaId]?.override ?? suggestedMark(state.votes, ideaId);
}

/** A card's children, in sibling order. */
export const childrenOf = (cards: MapCard[], id: string): MapCard[] =>
  cards.filter((c) => c.parentId === id).sort((a, b) => a.order - b.order);

/** True when `id` sits somewhere below `ancestorId`. A card is not its own descendant. */
export function isDescendant(cards: MapCard[], ancestorId: string, id: string): boolean {
  const byId = new Map(cards.map((c) => [c.id, c]));
  let at = byId.get(id)?.parentId ?? null;
  const seen = new Set<string>();
  while (at && !seen.has(at)) {
    if (at === ancestorId) return true;
    seen.add(at);
    at = byId.get(at)?.parentId ?? null;
  }
  return false;
}

/** The card a 3D idea is on, if any. */
export const cardForIdea = (cards: MapCard[], ideaId: string): MapCard | undefined => cards.find((c) => c.sourceIds.includes(ideaId));

/** The first-level card a card hangs under (itself if it is first level), or null for the centre. */
export function branchOf(cards: MapCard[], centreId: string | null, id: string): MapCard | null {
  const byId = new Map(cards.map((c) => [c.id, c]));
  let card = byId.get(id);
  while (card && card.parentId && card.parentId !== centreId) card = byId.get(card.parentId);
  return card && card.id !== centreId ? card : null;
}
