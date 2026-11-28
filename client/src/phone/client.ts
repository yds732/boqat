// The phone's connection to the game: joining, silent rejoin after a dropped
// connection, and everything the screens need, as one snapshot React can
// subscribe to. Uses only the events in shared/protocol.ts. Owner: Agent B.

import type { Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  Collision,
  PhoneAuth,
  PhoneJoinAck,
  PhoneState,
  RevealPayload,
  ServerToClientEvents,
  VoteChoice,
} from "@idea-collider/shared/protocol";
import {
  EMPTY_SAVED,
  SAVE_KEY,
  attachLine,
  emptyKeptLog,
  ideaError,
  isReset,
  keptKey,
  nicknameError,
  parseKeptLog,
  parseSaved,
  recordKept,
  recordWinner,
  sessionIdFromUrl,
  tidy,
  withLine,
  type Identity,
  type KeptLog,
  type PendingIdea,
  type Saved,
} from "./logic";
import { readJson, writeJson } from "./storage";

export type PhoneSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** "online" means connected and, if we have joined before, joined again. */
export type Status = "connecting" | "online" | "offline";

export interface Snapshot {
  status: Status;
  /** When the connection was last lost (or first failed), for the delayed banner. */
  offlineSince: number | null;
  identity: Identity | null;
  joining: boolean;
  state: PhoneState | null;
  reveal: RevealPayload | null;
  votes: Record<string, VoteChoice>;
  finalPick: string | null;
  /** AI lines that arrived after their collision (collision:line). */
  lines: Record<string, string>;
  pending: PendingIdea[];
}

export const ACK_TIMEOUT_MS = 5000;
export const RETRY_MS = 2000;

const ROUND_CLEARED = { votes: {}, finalPick: null, reveal: null, lines: {}, pending: [] } satisfies Partial<Snapshot>;

export class PhoneClient {
  private snap: Snapshot;
  private readonly listeners = new Set<() => void>();
  /** Bumped on every (re)join attempt and disconnect, so stale retries stop. */
  private attempt = 0;

  constructor(
    private readonly socket: PhoneSocket,
    private readonly storage: Storage | null,
    private readonly now: () => number = Date.now,
  ) {
    const saved = parseSaved(readJson(storage, SAVE_KEY), now());
    this.snap = {
      status: "connecting",
      offlineSince: null,
      identity: saved.identity,
      joining: false,
      state: null,
      reveal: saved.reveal,
      votes: saved.votes,
      finalPick: saved.finalPick,
      lines: saved.lines,
      pending: [],
    };
    this.bind();
  }

  // ---------- React glue (useSyncExternalStore) ----------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): Snapshot => this.snap;

  /** Sent with every connection attempt so the server can match a returning phone to its player. */
  handshakeAuth(): PhoneAuth {
    const id = this.snap.identity;
    return id ? { playerId: id.playerId } : {};
  }

  // ---------- Actions ----------

  /** Joins with a nickname. Resolves to an error message, or null on success. */
  async join(raw: string): Promise<string | null> {
    const error = nicknameError(raw);
    if (error) return error;
    if (!this.socket.connected) return "Can't reach the game yet. Check you're on the same Wi-Fi as the big screen.";
    const nickname = tidy(raw);
    this.set({ joining: true });
    try {
      const ack = await this.socket.timeout(ACK_TIMEOUT_MS).emitWithAck("phone:join", { nickname });
      this.acceptJoin(nickname, ack);
      return null;
    } catch {
      this.set({ joining: false });
      return "The game didn't answer. Try again.";
    }
  }

  /** Sends an idea. Resolves to an error message, or null on success. */
  async submitIdea(raw: string): Promise<string | null> {
    const error = ideaError(raw);
    if (error) return error;
    if (this.snap.status !== "online") return "Reconnecting. Your idea is still here.";
    const text = tidy(raw);
    try {
      const ack = await this.socket.timeout(ACK_TIMEOUT_MS).emitWithAck("phone:idea", { text });
      if (!ack.ok) return ack.error || "That idea wasn't accepted.";
      const known = this.snap.state?.myIdeas.some((i) => i.id === ack.ideaId) ?? false;
      if (!known) this.set({ pending: [...this.snap.pending, { id: ack.ideaId, text, createdAt: this.now() }] });
      return null;
    } catch {
      return "That didn't go through. Try again.";
    }
  }

  vote(collisionId: string, choice: VoteChoice): void {
    if (this.snap.status !== "online" || this.snap.votes[collisionId]) return;
    this.socket.emit("phone:vote", { collisionId, choice });
    this.set({ votes: { ...this.snap.votes, [collisionId]: choice } });
  }

  pickFinal(collisionId: string): void {
    if (this.snap.status !== "online" || this.snap.finalPick) return;
    this.socket.emit("phone:final", { collisionId });
    this.set({ finalPick: collisionId });
  }

  /** Forgets this phone's player, for a shared phone or a wrong name before rejoining. */
  forget(): void {
    this.attempt++;
    this.set({ ...ROUND_CLEARED, identity: null, state: null, joining: false, status: this.socket.connected ? "online" : this.snap.status });
  }

  // ---------- Socket events ----------

  private bind(): void {
    const s = this.socket;

    s.on("connect", () => {
      if (this.snap.identity) {
        this.set({ status: "connecting" });
        void this.rejoin();
      } else {
        this.set({ status: "online", offlineSince: null });
      }
    });

    s.on("disconnect", (reason) => {
      this.attempt++;
      this.set({ status: "offline", offlineSince: this.snap.offlineSince ?? this.now() });
      // The client only reconnects by itself after network drops; if the server
      // closed the connection on purpose, ask again.
      if (reason === "io server disconnect") setTimeout(() => s.connect(), RETRY_MS);
    });

    s.on("connect_error", () => {
      if (this.snap.offlineSince === null || this.snap.status !== "offline") {
        this.set({ status: "offline", offlineSince: this.snap.offlineSince ?? this.now() });
      }
      if (!s.active) setTimeout(() => s.connect(), RETRY_MS);
    });

    s.on("state:phone", (state) => this.onState(state));

    s.on("collision:line", ({ collisionId, aiLine }) => {
      const patch: Partial<Snapshot> = { lines: { ...this.snap.lines, [collisionId]: aiLine } };
      const r = this.snap.reveal;
      if (r && r.collision.id === collisionId && !r.collision.aiLine) patch.reveal = { ...r, collision: { ...r.collision, aiLine } };
      this.set(patch);
      this.updateKeptLog((log) => attachLine(log, collisionId, aiLine));
    });

    s.on("reveal", (payload) => {
      const reveal = { ...payload, collision: withLine(payload.collision, this.snap.lines) };
      this.set({ reveal });
      this.updateKeptLog((log) => recordWinner(log, reveal.collision, payload.authors));
    });
  }

  private async rejoin(): Promise<void> {
    const id = this.snap.identity;
    if (!id) return;
    const attempt = ++this.attempt;
    let ack: PhoneJoinAck;
    try {
      ack = await this.socket.timeout(ACK_TIMEOUT_MS).emitWithAck("phone:join", { nickname: id.nickname });
    } catch {
      setTimeout(() => {
        if (attempt === this.attempt && this.socket.connected) void this.rejoin();
      }, RETRY_MS);
      return;
    }
    if (attempt === this.attempt) this.acceptJoin(id.nickname, ack);
  }

  private acceptJoin(nickname: string, ack: PhoneJoinAck): void {
    const prev = this.snap.identity;
    if (prev && prev.sessionId !== ack.sessionId) this.moveKeptLog(prev.sessionId, ack.sessionId);
    const identity: Identity = { nickname, playerId: ack.playerId, sessionId: ack.sessionId, savedAt: this.now() };
    const patch: Partial<Snapshot> = { identity, status: "online", offlineSince: null, joining: false };
    // A first join starts clean. A rejoin keeps votes and lines: they're keyed by
    // collision id, so nothing from another session can match. (A host reset
    // gives a new session id while phones stay joined, so a changed id doesn't
    // mean a new round.)
    if (!prev) Object.assign(patch, ROUND_CLEARED);
    else if (prev.playerId !== ack.playerId) patch.pending = [];
    // The ack carries the phase, so the screen can move on even before state:phone arrives.
    if (!this.snap.state) patch.state = { phase: ack.phase, challenge: "", endsAt: null, myIdeas: [] };
    this.set(patch);
  }

  private onState(state: PhoneState): void {
    const patch: Partial<Snapshot> = { state };
    // After a host reset the server has a new session id; DONE tells us which.
    const sessionId = sessionIdFromUrl(state.takeHomeUrl);
    const id = this.snap.identity;
    if (sessionId && id && sessionId !== id.sessionId) {
      this.moveKeptLog(id.sessionId, sessionId);
      patch.identity = { ...id, sessionId };
    }
    if (isReset(this.snap.state?.phase, state.phase)) Object.assign(patch, ROUND_CLEARED);
    if (state.phase === "LOBBY" || state.phase === "WRITE") {
      // Nothing is voted on or kept before COLLIDE, so anything saved is from an
      // earlier round (a host reset, even one that happened while this page was closed).
      if (Object.keys(this.snap.votes).length > 0 || this.snap.finalPick) Object.assign(patch, { votes: {}, finalPick: null });
      if (Object.keys(this.snap.lines).length > 0) patch.lines = {};
      this.updateKeptLog((log) => (log.collisions.length > 0 || log.winnerId ? emptyKeptLog(log.sessionId) : log));
    }
    if (state.phase !== "FINAL" && state.phase !== "REVEAL" && state.phase !== "DONE") patch.reveal = null;
    const pending = patch.pending ?? this.snap.pending;
    if (pending.length > 0) {
      const known = new Set(state.myIdeas.map((i) => i.id));
      patch.pending = pending.filter((p) => !known.has(p.id));
    }
    this.set(patch);

    const lines = this.snap.lines;
    const seen: Collision[] = state.current ? [withLine(state.current, lines)] : [];
    this.updateKeptLog((log) => {
      let next = recordKept(log, seen, { challenge: state.challenge });
      if (state.final) next = recordKept(next, state.final.map((c) => withLine(c, lines)), { assumeKept: true });
      return next;
    });
  }

  // ---------- Saving ----------

  private moveKeptLog(from: string, to: string): void {
    const log = parseKeptLog(readJson(this.storage, keptKey(from)), from);
    if (log.collisions.length === 0 && !log.winnerId) return;
    writeJson(this.storage, keptKey(to), { ...log, sessionId: to });
    try {
      this.storage?.removeItem(keptKey(from));
    } catch {
      // Blocked storage: the old copy just stays.
    }
  }

  private updateKeptLog(update: (log: KeptLog) => KeptLog): void {
    const sessionId = this.snap.identity?.sessionId;
    if (!sessionId) return;
    const key = keptKey(sessionId);
    const log = parseKeptLog(readJson(this.storage, key), sessionId);
    const next = update(log.sessionId ? log : emptyKeptLog(sessionId));
    if (next !== log) writeJson(this.storage, key, next);
  }

  private set(patch: Partial<Snapshot>): void {
    const prev = this.snap;
    this.snap = { ...prev, ...patch };
    const s = this.snap;
    if (
      s.identity !== prev.identity ||
      s.votes !== prev.votes ||
      s.finalPick !== prev.finalPick ||
      s.reveal !== prev.reveal ||
      s.lines !== prev.lines
    ) {
      const saved: Saved = s.identity
        ? { identity: s.identity, votes: s.votes, finalPick: s.finalPick, reveal: s.reveal, lines: s.lines }
        : EMPTY_SAVED;
      writeJson(this.storage, SAVE_KEY, saved);
    }
    for (const l of this.listeners) l();
  }
}
