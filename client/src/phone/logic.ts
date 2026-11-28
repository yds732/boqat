// Pure helpers for the phone page: validation, timers, saved state and the
// take-home record. No DOM or socket code here, so it's easy to test.
// Owner: Agent B.

import {
  PHASES,
  type Collision,
  type Idea,
  type Phase,
  type RevealPayload,
  type SessionSummary,
  type VoteChoice,
} from "@idea-collider/shared/protocol";

export const NICKNAME_MAX = 16;
export const IDEA_MAX = 80;
/** At most one idea per 3 s per person (section 3). The server enforces it too. */
export const IDEA_COOLDOWN_MS = 3000;
/** A saved identity older than this is ignored, so next week's event starts fresh. */
export const IDENTITY_TTL_MS = 12 * 60 * 60 * 1000;

export const SAVE_KEY = "idea-collider:phone:v1";
export const keptKey = (sessionId: string) => `idea-collider:kept:${sessionId}`;

// ---------- Validation ----------

/** Trims and collapses runs of whitespace (including newlines) to one space. */
export function tidy(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function nicknameError(raw: string): string | null {
  const name = tidy(raw);
  if (name.length === 0) return "Enter a nickname.";
  if (name.length > NICKNAME_MAX) return `Keep it to ${NICKNAME_MAX} characters.`;
  return null;
}

export function ideaError(raw: string): string | null {
  const text = tidy(raw);
  if (text.length === 0) return "Write an idea first.";
  if (text.length > IDEA_MAX) return `Keep it to ${IDEA_MAX} characters.`;
  return null;
}

// ---------- Timers ----------

/** Whole seconds until endsAt, never negative. null when no timer is running. */
export function secondsLeft(endsAt: number | null, now: number): number | null {
  if (endsAt === null) return null;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** 75 → "1:15", 9 → "0:09". */
export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** True when the phase moved backwards, which only happens when the host resets. */
export function isReset(prev: Phase | undefined, next: Phase): boolean {
  if (prev === undefined) return false;
  return PHASES.indexOf(next) < PHASES.indexOf(prev);
}

// ---------- Ideas ----------

/** An idea the server accepted (we have its id) but hasn't sent back in state:phone yet. */
export interface PendingIdea {
  id: string;
  text: string;
  createdAt: number;
}

/** The player's own ideas, newest first: the server's list plus any accepted ones still on their way. */
export function mergeIdeas(server: Idea[], pending: PendingIdea[]): { id: string; text: string }[] {
  const known = new Set(server.map((i) => i.id));
  const all = [
    ...server.map((i) => ({ id: i.id, text: i.text, createdAt: i.createdAt })),
    ...pending.filter((p) => !known.has(p.id)),
  ];
  return all.sort((x, y) => y.createdAt - x.createdAt).map(({ id, text }) => ({ id, text }));
}

export function isMyCollision(c: Collision, playerId: string | undefined): boolean {
  if (!playerId) return false;
  return c.a.authorId === playerId || c.b.authorId === playerId;
}

// ---------- Saved state (survives reloads and dropped connections) ----------

export interface Identity {
  nickname: string;
  playerId: string;
  sessionId: string;
  savedAt: number;
}

export interface Saved {
  identity: Identity | null;
  votes: Record<string, VoteChoice>;
  finalPick: string | null;
  reveal: RevealPayload | null;
  /** AI lines that arrived on their own (collision:line), by collision id. */
  lines: Record<string, string>;
}

export const EMPTY_SAVED: Saved = { identity: null, votes: {}, finalPick: null, reveal: null, lines: {} };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Reads what localStorage held, ignoring anything malformed or expired. */
export function parseSaved(raw: unknown, now: number): Saved {
  if (!isObject(raw)) return EMPTY_SAVED;
  const id = raw.identity;
  const identity =
    isObject(id) &&
    typeof id.nickname === "string" &&
    typeof id.playerId === "string" &&
    typeof id.sessionId === "string" &&
    typeof id.savedAt === "number" &&
    now - id.savedAt < IDENTITY_TTL_MS
      ? { nickname: id.nickname, playerId: id.playerId, sessionId: id.sessionId, savedAt: id.savedAt }
      : null;
  if (!identity) return EMPTY_SAVED;

  const votes: Record<string, VoteChoice> = {};
  if (isObject(raw.votes)) {
    for (const [k, v] of Object.entries(raw.votes)) if (v === "keep" || v === "bin") votes[k] = v;
  }
  const finalPick = typeof raw.finalPick === "string" ? raw.finalPick : null;
  const reveal = isObject(raw.reveal) && isObject(raw.reveal.collision) ? (raw.reveal as unknown as RevealPayload) : null;
  const lines: Record<string, string> = {};
  if (isObject(raw.lines)) {
    for (const [k, v] of Object.entries(raw.lines)) if (typeof v === "string") lines[k] = v;
  }
  return { identity, votes, finalPick, reveal, lines };
}

// ---------- Take-home record ----------

/** What this phone saw being kept, for the take-home page at /s/<sessionId>. */
export interface KeptLog {
  sessionId: string;
  challenge: string;
  collisions: Collision[];
  winnerId: string | null;
  /** Nicknames of the winner's authors, once revealed. */
  authors: string[];
}

export function emptyKeptLog(sessionId: string): KeptLog {
  return { sessionId, challenge: "", collisions: [], winnerId: null, authors: [] };
}

const isCollision = (c: unknown): c is Collision =>
  isObject(c) && typeof c.id === "string" && isObject(c.a) && isObject(c.b) && typeof c.a.text === "string" && typeof c.b.text === "string";

export function parseKeptLog(raw: unknown, sessionId: string): KeptLog {
  if (!isObject(raw) || raw.sessionId !== sessionId || !Array.isArray(raw.collisions)) return emptyKeptLog(sessionId);
  return {
    sessionId,
    challenge: typeof raw.challenge === "string" ? raw.challenge : "",
    collisions: raw.collisions.filter(isCollision),
    winnerId: typeof raw.winnerId === "string" ? raw.winnerId : null,
    authors: Array.isArray(raw.authors) ? raw.authors.filter((a): a is string => typeof a === "string") : [],
  };
}

/** Turns the server's GET /api/sessions/<id> answer into a log. null if it isn't one. */
export function keptLogFromSummary(raw: unknown, sessionId: string): KeptLog | null {
  if (!isObject(raw) || raw.sessionId !== sessionId || !Array.isArray(raw.kept)) return null;
  const summary = raw as unknown as SessionSummary;
  const winner = isObject(summary.winner) && isCollision(summary.winner.collision) ? summary.winner : undefined;
  return {
    sessionId,
    challenge: typeof summary.challenge === "string" ? summary.challenge : "",
    collisions: raw.kept.filter(isCollision),
    winnerId: winner ? winner.collision.id : null,
    authors: winner && Array.isArray(winner.authors) ? winner.authors.filter((a) => typeof a === "string") : [],
  };
}

/** The session id in a take-home address: "http://10.0.0.2:3000/s/ab12cd34" → "ab12cd34". */
export function sessionIdFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = /\/s\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/.exec(url);
  return m ? m[1] : null;
}

/**
 * Adds kept collisions to the log and drops ones that turned out binned.
 * `assumeKept` is for the FINAL list, which only ever holds kept collisions.
 */
export function recordKept(log: KeptLog, seen: Collision[], opts: { challenge?: string; assumeKept?: boolean } = {}): KeptLog {
  let collisions = log.collisions;
  for (const c of seen) {
    const kept = opts.assumeKept ? c.kept !== false : c.kept;
    const at = collisions.findIndex((x) => x.id === c.id);
    if (kept === true) {
      // Keep an AI line we already have if this copy of the collision lacks one.
      const aiLine = c.aiLine || (at === -1 ? undefined : collisions[at].aiLine);
      const stored: Collision = aiLine ? { ...c, kept: true, aiLine } : { ...c, kept: true };
      collisions = at === -1 ? [...collisions, stored] : collisions.map((x, i) => (i === at ? stored : x));
    } else if (kept === false && at !== -1) {
      collisions = collisions.filter((x) => x.id !== c.id);
    }
  }
  const challenge = opts.challenge ? opts.challenge : log.challenge;
  if (collisions === log.collisions && challenge === log.challenge) return log;
  return { ...log, challenge, collisions };
}

/** Fills in an AI line that arrived separately (collision:line), if the collision has none. */
export function withLine(c: Collision, lines: Record<string, string>): Collision {
  const line = lines[c.id];
  return c.aiLine || !line ? c : { ...c, aiLine: line };
}

/** Adds a late AI line to a collision already in the log. */
export function attachLine(log: KeptLog, collisionId: string, aiLine: string): KeptLog {
  if (!log.collisions.some((c) => c.id === collisionId && !c.aiLine)) return log;
  return { ...log, collisions: log.collisions.map((c) => (c.id === collisionId && !c.aiLine ? { ...c, aiLine } : c)) };
}

export function recordWinner(log: KeptLog, winner: Collision, authors: string[] = []): KeptLog {
  return { ...recordKept(log, [{ ...winner, kept: true }]), winnerId: winner.id, authors };
}

/** "/s/abc123" → "abc123". Anything else → null. */
export function takeHomeSessionId(pathname: string): string | null {
  const m = /^\/s\/([A-Za-z0-9_-]{1,64})\/?$/.exec(pathname);
  return m ? m[1] : null;
}

export const SOURCE_LABEL: Record<Idea["source"], string | null> = {
  player: null,
  wildcard: "Wildcard",
  wikipedia: "Wikipedia",
  wall: "From the wall",
};
