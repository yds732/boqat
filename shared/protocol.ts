// The contract between the server, the phones and the big screen.
// Section 6 of CLAUDE.md. Only Agent 0 changes this file: if you need a change,
// stop and report it instead of editing here.

// ---------- Types ----------

export type Phase = "LOBBY" | "WRITE" | "COLLIDE" | "FINAL" | "REVEAL" | "DONE";
export type IdeaSource = "player" | "wildcard" | "wikipedia" | "wall";
export type VoteChoice = "keep" | "bin";

export const PHASES: readonly Phase[] = ["LOBBY", "WRITE", "COLLIDE", "FINAL", "REVEAL", "DONE"];

export interface Player {
  id: string;
  nickname: string;
  joinedAt: number;
}

export interface Idea {
  id: string;
  text: string;
  /** null when it isn't a player's idea */
  authorId: string | null;
  source: IdeaSource;
  createdAt: number;
}

export interface Collision {
  id: string;
  a: Idea;
  b: Idea;
  aiLine?: string;
  keep: number;
  bin: number;
  kept?: boolean;
  createdAt: number;
}

// ---------- Event names ----------

export const PhoneEvents = {
  join: "phone:join",
  idea: "phone:idea",
  vote: "phone:vote",
  final: "phone:final",
} as const;

export const ScreenEvents = {
  hello: "screen:hello",
} as const;

export const HostEvents = {
  collide: "host:collide",
  next: "host:next",
  keep: "host:keep",
  bin: "host:bin",
  final: "host:final",
  reset: "host:reset",
  demo: "host:demo",
  wildcards: "host:wildcards",
  config: "host:config",
} as const;

export const ServerEvents = {
  stateScreen: "state:screen",
  statePhone: "state:phone",
  collision: "collision",
  collisionLine: "collision:line",
  voteUpdate: "vote:update",
  reveal: "reveal",
} as const;

// ---------- Payloads: phone → server ----------

export interface PhoneJoinPayload {
  nickname: string;
}
export interface PhoneJoinAck {
  playerId: string;
  sessionId: string;
  phase: Phase;
}

export interface PhoneIdeaPayload {
  text: string;
}
export type PhoneIdeaAck = { ok: true; ideaId: string } | { ok: false; error: string };

export interface PhoneVotePayload {
  collisionId: string;
  choice: VoteChoice;
}

export interface PhoneFinalPayload {
  collisionId: string;
}

// ---------- Payloads: screen → server ----------

export interface HostWildcardsPayload {
  on: boolean;
}

export interface HostConfigPayload {
  challenge?: string;
  writeSeconds?: number;
}

// ---------- Payloads: server → clients ----------

export interface ScreenState {
  phase: Phase;
  challenge: string;
  /** Epoch ms when the current phase's timer ends, or null if no timer is running. */
  endsAt: number | null;
  playerCount: number;
  ideaCount: number;
  current?: Collision;
  /** Collisions kept so far (the kept wall). */
  wall: Collision[];
  /** The top 3 collisions during FINAL. */
  final?: Collision[];
  joinUrl: string;
  /** Address of the take-home page. Only set in DONE: show it as the QR code. */
  takeHomeUrl?: string;
}

/** Built separately for each player. During WRITE it must never contain other players' ideas. */
export interface PhoneState {
  phase: Phase;
  challenge: string;
  endsAt: number | null;
  myIdeas: Idea[];
  current?: Collision;
  final?: Collision[];
  /** Address of the take-home page. Only set in DONE: show it as the link. */
  takeHomeUrl?: string;
}

export interface CollisionPayload {
  collision: Collision;
}

export interface CollisionLinePayload {
  collisionId: string;
  aiLine: string;
}

export interface VoteUpdatePayload {
  collisionId: string;
  keep: number;
  bin: number;
}

export interface RevealPayload {
  collision: Collision;
  /** Nicknames of the two authors. */
  authors: string[];
}

// ---------- Take-home page (HTTP, not a socket event) ----------
// The server serves the phone page at /s/<sessionId>. That page fetches
// GET /api/sessions/<sessionId>, which answers with a SessionSummary (or 404).

export const takeHomePath = (sessionId: string) => `/s/${sessionId}`;
export const sessionApiPath = (sessionId: string) => `/api/sessions/${sessionId}`;

export interface SessionSummary {
  sessionId: string;
  challenge: string;
  /** Every kept collision, in the order they were kept. */
  kept: Collision[];
  /** The winning collision and its authors' nicknames, once revealed. */
  winner?: RevealPayload;
}

// ---------- Reconnecting (optional) ----------
// A phone that reconnects sends phone:join again with the same nickname and
// gets its player back. To make that instant and exact, also pass the playerId
// from the first join when connecting: io({ auth: { playerId } }).

export interface PhoneAuth {
  playerId?: string;
}

// ---------- Socket.IO event maps ----------
// Use as: new Server<ClientToServerEvents, ServerToClientEvents>()
// and io() as Socket<ServerToClientEvents, ClientToServerEvents>.

export interface ClientToServerEvents {
  "phone:join": (payload: PhoneJoinPayload, ack: (res: PhoneJoinAck) => void) => void;
  "phone:idea": (payload: PhoneIdeaPayload, ack: (res: PhoneIdeaAck) => void) => void;
  "phone:vote": (payload: PhoneVotePayload) => void;
  "phone:final": (payload: PhoneFinalPayload) => void;

  "screen:hello": () => void;

  "host:collide": () => void;
  "host:next": () => void;
  "host:keep": () => void;
  "host:bin": () => void;
  "host:final": () => void;
  "host:reset": () => void;
  "host:demo": () => void;
  "host:wildcards": (payload: HostWildcardsPayload) => void;
  "host:config": (payload: HostConfigPayload) => void;
}

export interface ServerToClientEvents {
  "state:screen": (state: ScreenState) => void;
  "state:phone": (state: PhoneState) => void;
  collision: (payload: CollisionPayload) => void;
  "collision:line": (payload: CollisionLinePayload) => void;
  "vote:update": (payload: VoteUpdatePayload) => void;
  reveal: (payload: RevealPayload) => void;
}
