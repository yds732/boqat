// Session state machine: LOBBY → WRITE → COLLIDE → FINAL → REVEAL → DONE
// (CLAUDE.md section 3). The server is the single source of truth. Timers run
// here and clients get an endsAt timestamp. This file knows nothing about
// sockets: it sends everything through an Outbox, which sockets.ts connects.

import { randomUUID } from "node:crypto";
import type {
  Collision,
  CollisionLinePayload,
  CollisionPayload,
  HostConfigPayload,
  Idea,
  Phase,
  PhoneIdeaAck,
  PhoneJoinAck,
  PhoneState,
  Player,
  RevealPayload,
  ScreenState,
  SessionSummary,
  VoteChoice,
  VoteUpdatePayload,
} from "@idea-collider/shared/protocol";
import type { PitchWriter } from "./ai";
import { Collider } from "./collider";
import type { ProfanityCheck } from "./profanity";
import type { Store, WallEntry } from "./store";
import { Ballot, decide, pickWinner, topThree } from "./votes";
import type { Deck, SeedPlayer } from "./wildcards";

export const NICKNAME_MAX = 16;
export const IDEA_MAX = 80;
export const IDEA_GAP_MS = 3_000;
export const WRITE_SECONDS_DEFAULT = 90;
export const WRITE_SECONDS_MIN = 30;
export const WRITE_SECONDS_MAX = 180;
export const VOTE_MS = 10_000;
export const FINAL_MS = 15_000;
export const DEFAULT_CHALLENGE = "Make Week 5 less miserable";
/** How many earlier collisions the lobby screen gets to cycle through. */
const LOBBY_WALL_MAX = 30;

/** Where the session sends things. sockets.ts turns these into Socket.IO events. */
export interface Outbox {
  screenState(state: ScreenState): void;
  phoneState(playerId: string, state: PhoneState): void;
  collision(payload: CollisionPayload): void;
  collisionLine(payload: CollisionLinePayload): void;
  voteUpdate(payload: VoteUpdatePayload): void;
  reveal(payload: RevealPayload): void;
}

export interface SessionOptions {
  out: Outbox;
  store: Store;
  deck: Deck;
  challenges: string[];
  seedPlayers: SeedPlayer[];
  isProfane: ProfanityCheck;
  /** Writes the AI line, or null to run without lines. */
  pitch: PitchWriter | null;
  joinUrl: string;
  takeHomeUrl: (sessionId: string) => string;
  rng?: () => number;
}

export interface JoinRequest {
  nickname: string;
  socketId: string;
  /** The id from an earlier join, if the phone kept it. */
  playerId?: string;
  /** The phone's network address, used to recognise a quick reconnect. */
  address?: string;
}

interface PlayerRecord extends Player {
  sockets: Set<string>;
  address?: string;
  lastIdeaAt: number;
  /** A demo-mode player with no phone. */
  fake: boolean;
}

const shortId = () => randomUUID().slice(0, 12);

function cleanNickname(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, NICKNAME_MAX).trim();
}

function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The short text a kept collision goes by when it comes back as an ingredient. */
function wallText(entry: WallEntry): string {
  const name = entry.aiLine?.split(":")[0]?.trim();
  if (name && entry.aiLine?.includes(":") && name.length <= 40) return name;
  return shorten(`${entry.a.text} + ${entry.b.text}`, IDEA_MAX);
}

export class Session {
  private readonly opts: SessionOptions;
  private readonly rng: () => number;
  private readonly wildcardIdeas: Idea[];

  private sessionId = "";
  private currentPhase: Phase = "LOBBY";
  private challenge: string;
  private writeSeconds = WRITE_SECONDS_DEFAULT;
  private wildcardsOn = true;
  private endsAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private players = new Map<string, PlayerRecord>();
  private socketOwner = new Map<string, string>();

  private ideas: Idea[] = [];
  private collider = new Collider();
  /** Kept by earlier groups: shown in the lobby and used as wall ingredients. */
  private earlierWall: WallEntry[] = [];
  private wallIdeas: Idea[] = [];
  private demoLoaded = false;

  /** Every collision shown so far. */
  private shown: Collision[] = [];
  /** The next collision, picked ahead of time so COLLIDE is instant. */
  private onDeck: Collision | null = null;
  private current: Collision | undefined;
  private voteOpen = false;
  private ballot = new Ballot<VoteChoice>();
  private kept: Collision[] = [];

  private finalists: Collision[] = [];
  private finalBallot = new Ballot<string>();
  private revealed: RevealPayload | undefined;

  constructor(opts: SessionOptions) {
    this.opts = opts;
    this.rng = opts.rng ?? Math.random;
    this.challenge = opts.challenges[0] ?? DEFAULT_CHALLENGE;
    this.wildcardIdeas = [
      ...opts.deck.wildcards.map((text, i) => this.extraIdea(`wildcard:${i}`, text, "wildcard")),
      ...opts.deck.wikipedia.map((text, i) => this.extraIdea(`wikipedia:${i}`, text, "wikipedia")),
    ];
    this.startFresh();
  }

  get id(): string {
    return this.sessionId;
  }

  get phase(): Phase {
    return this.currentPhase;
  }

  // ---------- Phones: joining ----------

  join(req: JoinRequest): PhoneJoinAck {
    const player = this.findReturningPlayer(req) ?? this.addPlayer(req.nickname);
    this.attach(player, req.socketId, req.address);
    this.publishScreen();
    return { playerId: player.id, sessionId: this.sessionId, phase: this.currentPhase };
  }

  /** Reconnects a socket that already knows its player id. Returns false if the id is unknown. */
  resume(socketId: string, playerId: string, address?: string): boolean {
    const player = this.players.get(playerId);
    if (!player || player.fake) return false;
    this.attach(player, socketId, address);
    return true;
  }

  disconnect(socketId: string): void {
    const playerId = this.socketOwner.get(socketId);
    if (!playerId) return;
    this.socketOwner.delete(socketId);
    this.players.get(playerId)?.sockets.delete(socketId);
  }

  playerIdForSocket(socketId: string): string | undefined {
    return this.socketOwner.get(socketId);
  }

  nicknameOf(playerId: string): string | undefined {
    return this.players.get(playerId)?.nickname;
  }

  // ---------- Phones: ideas and votes ----------

  submitIdea(playerId: string | undefined, raw: unknown): PhoneIdeaAck {
    const player = playerId ? this.players.get(playerId) : undefined;
    if (!player) return { ok: false, error: "Join first." };
    if (this.currentPhase === "LOBBY") return { ok: false, error: "Writing hasn't started yet." };
    if (this.currentPhase !== "WRITE") return { ok: false, error: "Writing time is over." };

    const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (text.length === 0) return { ok: false, error: "Write something first." };
    if (text.length > IDEA_MAX) return { ok: false, error: `Keep it to ${IDEA_MAX} characters.` };
    const now = Date.now();
    if (now - player.lastIdeaAt < IDEA_GAP_MS) {
      return { ok: false, error: "One idea every 3 seconds. Try again in a moment." };
    }
    if (this.opts.isProfane(text)) return { ok: false, error: "Let's keep it friendly. Try different words." };

    const idea: Idea = { id: shortId(), text, authorId: player.id, source: "player", createdAt: now };
    player.lastIdeaAt = now;
    this.ideas.push(idea);
    this.publishScreen();
    this.opts.out.phoneState(player.id, this.phoneState(player.id));
    return { ok: true, ideaId: idea.id };
  }

  vote(playerId: string | undefined, collisionId: unknown, choice: unknown): void {
    if (!playerId || !this.players.has(playerId)) return;
    if (this.currentPhase !== "COLLIDE" || !this.voteOpen || !this.current) return;
    if (this.current.id !== collisionId) return;
    if (choice !== "keep" && choice !== "bin") return;
    this.ballot.cast(playerId, choice);
    this.current.keep = this.ballot.count("keep");
    this.current.bin = this.ballot.count("bin");
    this.opts.out.voteUpdate({ collisionId: this.current.id, keep: this.current.keep, bin: this.current.bin });
  }

  finalVote(playerId: string | undefined, collisionId: unknown): void {
    if (!playerId || !this.players.has(playerId)) return;
    if (this.currentPhase !== "FINAL") return;
    const finalist = this.finalists.find((c) => c.id === collisionId);
    if (finalist) this.finalBallot.cast(playerId, finalist.id);
  }

  // ---------- Host keys ----------

  /** N: move to the next phase. */
  next(): void {
    switch (this.currentPhase) {
      case "LOBBY":
        return this.startWrite();
      case "WRITE":
        return this.startCollide();
      case "COLLIDE":
        return this.startFinal();
      case "FINAL":
        return this.startReveal();
      case "REVEAL":
        return this.finish();
      case "DONE":
        return;
    }
  }

  /** F: jump to FINAL from any earlier phase. */
  jumpToFinal(): void {
    if (this.currentPhase === "LOBBY" || this.currentPhase === "WRITE" || this.currentPhase === "COLLIDE") {
      this.startFinal();
    }
  }

  /** Space: show the next collision and open its vote. */
  collide(): void {
    if (this.currentPhase !== "COLLIDE") return;
    this.settleCurrent();
    this.prepareOnDeck();
    const collision = this.onDeck;
    if (!collision) {
      this.publish();
      return;
    }
    this.onDeck = null;
    collision.createdAt = Date.now();
    this.collider.markShown(collision.a, collision.b);
    this.shown.push(collision);
    this.current = collision;
    this.ballot = new Ballot<VoteChoice>();
    this.voteOpen = true;
    this.endsAt = Date.now() + VOTE_MS;
    this.schedule(VOTE_MS, () => this.endVoteWindow());

    this.opts.out.collision({ collision: { ...collision } });
    this.publish();
    this.prepareOnDeck();
  }

  /** K: keep the collision on screen, whatever the votes say. */
  hostKeep(): void {
    if (this.currentPhase !== "COLLIDE" || !this.current) return;
    this.closeVote();
    this.setKept(this.current, true);
    this.publish();
  }

  /** X: bin the collision on screen and never show its ingredients again. */
  hostBin(): void {
    if (this.currentPhase !== "COLLIDE" || !this.current) return;
    const { a, b } = this.current;
    this.closeVote();
    this.setKept(this.current, false);
    this.collider.retire(a.id);
    this.collider.retire(b.id);
    const binned = new Set([a.id, b.id]);
    if (this.onDeck && (binned.has(this.onDeck.a.id) || binned.has(this.onDeck.b.id))) {
      this.onDeck = null;
      this.prepareOnDeck();
    }
    this.publish();
  }

  /** R: start a new session. Phones that are still connected stay joined. */
  reset(): void {
    for (const [id, player] of this.players) {
      if (player.fake || player.sockets.size === 0) this.players.delete(id);
      else player.lastIdeaAt = 0;
    }
    this.startFresh();
    this.publish();
  }

  /** D: load the seeded ideas from the fake players, once per session. */
  demo(): void {
    if (this.demoLoaded) return;
    if (this.opts.seedPlayers.length === 0) {
      console.log("Demo mode: content/seed-ideas.json has no ideas yet.");
      return;
    }
    this.demoLoaded = true;
    const now = Date.now();
    for (const seed of this.opts.seedPlayers) {
      const player = this.addPlayer(seed.nickname, true);
      for (const text of seed.ideas) {
        this.ideas.push({
          id: shortId(),
          text: shorten(text, IDEA_MAX),
          authorId: player.id,
          source: "player",
          createdAt: now,
        });
      }
    }
    this.prepareOnDeck();
    this.publish();
  }

  /** W: wildcards on or off. */
  setWildcards(on: boolean): void {
    this.wildcardsOn = on === true;
    this.onDeck = null;
    this.prepareOnDeck();
  }

  /** Sets the challenge and the writing time. Only before writing starts. */
  configure(config: HostConfigPayload): void {
    if (this.currentPhase !== "LOBBY") return;
    if (typeof config?.challenge === "string") {
      const challenge = config.challenge.replace(/\s+/g, " ").trim().slice(0, 120);
      if (challenge && !this.opts.isProfane(challenge)) this.challenge = challenge;
    }
    if (typeof config?.writeSeconds === "number" && Number.isFinite(config.writeSeconds)) {
      this.writeSeconds = Math.min(WRITE_SECONDS_MAX, Math.max(WRITE_SECONDS_MIN, Math.round(config.writeSeconds)));
    }
    this.publish();
  }

  // ---------- What clients see ----------

  screenState(): ScreenState {
    return {
      phase: this.currentPhase,
      challenge: this.challenge,
      endsAt: this.endsAt,
      playerCount: this.players.size,
      ideaCount: this.ideas.length,
      current: this.visibleCurrent(),
      wall:
        this.currentPhase === "LOBBY"
          ? this.earlierWall.slice(-LOBBY_WALL_MAX)
          : this.kept.map((c) => ({ ...c })),
      final: this.visibleFinal(),
      joinUrl: this.opts.joinUrl,
      takeHomeUrl: this.visibleTakeHomeUrl(),
    };
  }

  /** Built separately for each player: only ever their own ideas. */
  phoneState(playerId: string): PhoneState {
    return {
      phase: this.currentPhase,
      challenge: this.challenge,
      endsAt: this.endsAt,
      myIdeas: this.ideas.filter((idea) => idea.authorId === playerId),
      current: this.visibleCurrent(),
      final: this.visibleFinal(),
      takeHomeUrl: this.visibleTakeHomeUrl(),
    };
  }

  /** The winner and its authors, once revealed. Sent again to clients that connect late. */
  revealPayload(): RevealPayload | undefined {
    return this.revealed;
  }

  summary(): SessionSummary {
    return {
      sessionId: this.sessionId,
      challenge: this.challenge,
      kept: this.kept.map((c) => ({ ...c })),
      winner: this.revealed,
    };
  }

  // ---------- Phases ----------

  private startFresh(): void {
    this.clearTimer();
    this.sessionId = randomUUID().slice(0, 8);
    this.currentPhase = "LOBBY";
    this.endsAt = null;
    this.ideas = [];
    this.collider = new Collider();
    this.demoLoaded = false;
    this.shown = [];
    this.onDeck = null;
    this.current = undefined;
    this.voteOpen = false;
    this.kept = [];
    this.finalists = [];
    this.revealed = undefined;
    this.earlierWall = this.opts.store.loadWall();
    this.wallIdeas = this.earlierWall.map((entry) => this.extraIdea(`wall:${entry.id}`, wallText(entry), "wall"));
  }

  private startWrite(): void {
    this.currentPhase = "WRITE";
    const ms = this.writeSeconds * 1000;
    this.endsAt = Date.now() + ms;
    this.schedule(ms, () => this.startCollide());
    this.publish();
  }

  private startCollide(): void {
    this.clearTimer();
    this.currentPhase = "COLLIDE";
    this.endsAt = null;
    this.prepareOnDeck();
    this.publish();
  }

  private startFinal(): void {
    this.settleCurrent();
    this.onDeck = null;
    this.finalists = topThree(this.kept);
    if (this.finalists.length === 0) {
      // Nothing was kept, so there is nothing to vote on or reveal.
      this.finish();
      return;
    }
    this.currentPhase = "FINAL";
    this.current = undefined;
    this.finalBallot = new Ballot<string>();
    this.endsAt = Date.now() + FINAL_MS;
    this.schedule(FINAL_MS, () => this.startReveal());
    this.publish();
  }

  private startReveal(): void {
    this.clearTimer();
    const winner = pickWinner(this.finalists, this.finalBallot);
    if (!winner) {
      this.finish();
      return;
    }
    this.currentPhase = "REVEAL";
    this.endsAt = null;
    this.current = winner;
    const authors = [winner.a.authorId, winner.b.authorId]
      .map((id) => (id ? this.players.get(id)?.nickname : undefined))
      .filter((name): name is string => typeof name === "string");
    this.revealed = { collision: { ...winner }, authors };
    this.opts.out.reveal(this.revealed);
    this.saveSession();
    this.publish();
  }

  private finish(): void {
    this.clearTimer();
    this.currentPhase = "DONE";
    this.endsAt = null;
    this.onDeck = null;
    this.saveSession();
    this.publish();
  }

  // ---------- Collisions and votes ----------

  /** Picks the next collision ahead of time and asks for its AI line in the background. */
  private prepareOnDeck(): void {
    if (this.currentPhase !== "COLLIDE" || this.onDeck) return;
    const pair = this.collider.pick({
      ideas: this.ideas,
      playerCount: this.players.size,
      wildcards: this.wildcardIdeas,
      wall: this.wallIdeas,
      wildcardsOn: this.wildcardsOn,
      rng: this.rng,
    });
    if (!pair) return;
    const collision: Collision = { id: shortId(), a: pair.a, b: pair.b, keep: 0, bin: 0, createdAt: Date.now() };
    this.onDeck = collision;

    const pitch = this.opts.pitch;
    if (!pitch) return;
    const session = this.sessionId;
    pitch(this.challenge, pair.a.text, pair.b.text)
      .then((line) => {
        if (line && session === this.sessionId) this.attachLine(collision, line);
      })
      .catch(() => {
        // No line for this collision. Never retried.
      });
  }

  private attachLine(collision: Collision, line: string): void {
    if (collision === this.onDeck) {
      // Not shown yet: the line goes out with the collision itself.
      collision.aiLine = line;
      return;
    }
    if (!this.shown.includes(collision)) return; // dropped before it was shown
    collision.aiLine = line;
    this.opts.out.collisionLine({ collisionId: collision.id, aiLine: line });
    if (collision.kept) {
      this.opts.store.addToWall(this.wallEntry(collision));
      this.saveSession();
    }
    this.publish();
  }

  private endVoteWindow(): void {
    if (!this.current || !this.voteOpen) return;
    this.closeVote();
    const verdict = decide(this.current.keep, this.current.bin);
    // With fewer than 2 votes it stays undecided until the host presses K or X.
    if (verdict !== undefined) this.setKept(this.current, verdict);
    this.publish();
  }

  /** Before moving on: decide the collision on screen from the votes it has. */
  private settleCurrent(): void {
    if (this.currentPhase !== "COLLIDE" || !this.current) return;
    this.closeVote();
    if (this.current.kept === undefined) {
      this.setKept(this.current, decide(this.current.keep, this.current.bin) ?? false);
    }
  }

  private closeVote(): void {
    this.clearTimer();
    this.voteOpen = false;
    this.endsAt = null;
  }

  private setKept(collision: Collision, kept: boolean): void {
    collision.kept = kept;
    const onWall = this.kept.includes(collision);
    if (kept && !onWall) {
      this.kept.push(collision);
      this.opts.store.addToWall(this.wallEntry(collision));
    } else if (!kept && onWall) {
      this.kept = this.kept.filter((c) => c !== collision);
      this.opts.store.removeFromWall(collision.id);
    }
    this.saveSession();
  }

  private wallEntry(collision: Collision): WallEntry {
    return { ...collision, sessionId: this.sessionId, challenge: this.challenge };
  }

  private saveSession(): void {
    this.opts.store.saveSession(this.summary());
  }

  // ---------- Players ----------

  private findReturningPlayer(req: JoinRequest): PlayerRecord | undefined {
    const bySocket = this.socketOwner.get(req.socketId);
    if (bySocket) return this.players.get(bySocket);

    if (req.playerId) {
      const known = this.players.get(req.playerId);
      if (known && !known.fake) return known;
    }

    const wanted = cleanNickname(req.nickname).toLowerCase();
    if (!wanted) return undefined;
    const sameName = [...this.players.values()].find((p) => !p.fake && p.nickname.toLowerCase() === wanted);
    if (!sameName) return undefined;
    // Same name counts as the same phone if the old connection is gone, or if
    // it comes from the same address (a Wi-Fi drop the server hasn't noticed yet).
    const dropped = sameName.sockets.size === 0;
    const sameDevice = req.address !== undefined && sameName.address === req.address;
    return dropped || sameDevice ? sameName : undefined;
  }

  private addPlayer(rawNickname: unknown, fake = false): PlayerRecord {
    let nickname = cleanNickname(rawNickname);
    if (!nickname || this.opts.isProfane(nickname)) nickname = `Player ${this.players.size + 1}`;
    const player: PlayerRecord = {
      id: randomUUID(),
      nickname: this.uniqueNickname(nickname),
      joinedAt: Date.now(),
      sockets: new Set(),
      lastIdeaAt: 0,
      fake,
    };
    this.players.set(player.id, player);
    return player;
  }

  /** "Sam", then "Sam 2", "Sam 3"…, always within the 16-character limit. */
  private uniqueNickname(nickname: string): string {
    const taken = new Set([...this.players.values()].map((p) => p.nickname.toLowerCase()));
    if (!taken.has(nickname.toLowerCase())) return nickname;
    for (let n = 2; ; n++) {
      const suffix = ` ${n}`;
      const candidate = `${nickname.slice(0, NICKNAME_MAX - suffix.length).trimEnd()}${suffix}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  private attach(player: PlayerRecord, socketId: string, address?: string): void {
    const previous = this.socketOwner.get(socketId);
    if (previous && previous !== player.id) this.players.get(previous)?.sockets.delete(socketId);
    player.sockets.add(socketId);
    this.socketOwner.set(socketId, player.id);
    if (address) player.address = address;
  }

  // ---------- Helpers ----------

  private extraIdea(id: string, text: string, source: "wildcard" | "wikipedia" | "wall"): Idea {
    return { id, text, authorId: null, source, createdAt: 0 };
  }

  private visibleCurrent(): Collision | undefined {
    const visible =
      this.currentPhase === "COLLIDE" || this.currentPhase === "REVEAL" || this.currentPhase === "DONE";
    return visible && this.current ? { ...this.current } : undefined;
  }

  private visibleFinal(): Collision[] | undefined {
    const visible = this.currentPhase === "FINAL" || this.currentPhase === "REVEAL" || this.currentPhase === "DONE";
    return visible && this.finalists.length > 0 ? this.finalists.map((c) => ({ ...c })) : undefined;
  }

  private visibleTakeHomeUrl(): string | undefined {
    return this.currentPhase === "DONE" ? this.opts.takeHomeUrl(this.sessionId) : undefined;
  }

  private publishScreen(): void {
    this.opts.out.screenState(this.screenState());
  }

  /** Sends the screen its state and every connected phone its own state. */
  private publish(): void {
    this.publishScreen();
    for (const player of this.players.values()) {
      if (player.sockets.size > 0) this.opts.out.phoneState(player.id, this.phoneState(player.id));
    }
  }

  private schedule(ms: number, fn: () => void): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
