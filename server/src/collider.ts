// Collision engine: picks which two ideas to collide (CLAUDE.md section 3).
//
// Rules:
// 1. Two ideas from different authors. Never the same pair twice. Prefer the
//    ideas that have appeared least.
// 2. In 20% of collisions one side is a wildcard (deck or Wikipedia title).
// 3. Always use a wildcard with fewer than 3 players or fewer than 6 ideas.
// 4. In 15% of collisions one side is an idea from the wall.

import type { Idea } from "@idea-collider/shared/protocol";

export const WILDCARD_RATE = 0.2;
export const WALL_RATE = 0.15;
export const MIN_PLAYERS_WITHOUT_WILDCARD = 3;
export const MIN_IDEAS_WITHOUT_WILDCARD = 6;

export interface PickInput {
  /** Every player idea in the session. */
  ideas: Idea[];
  playerCount: number;
  /** Wildcard deck and cached Wikipedia titles, as ideas with no author. */
  wildcards: Idea[];
  /** Collisions kept by earlier groups, as ideas with no author. */
  wall: Idea[];
  /** The host's W key. Off stops the 20% wildcards, but not rule 3. */
  wildcardsOn: boolean;
  rng?: () => number;
}

export interface Pair {
  a: Idea;
  b: Idea;
}

type Kind = "players" | "wildcard" | "wall";

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

export class Collider {
  private shownPairs = new Set<string>();
  private appearances = new Map<string, number>();
  private retired = new Set<string>();

  /** Chooses the next pair without recording it. Returns null when nothing is left. */
  pick(input: PickInput): Pair | null {
    const rng = input.rng ?? Math.random;
    const players = this.ordered(
      input.ideas.filter((i) => i.source === "player" && i.authorId !== null),
      rng,
    );
    const wildcards = this.ordered(input.wildcards, rng);
    const wall = this.ordered(input.wall, rng);

    const mustUseWildcard =
      input.playerCount < MIN_PLAYERS_WITHOUT_WILDCARD || players.length < MIN_IDEAS_WITHOUT_WILDCARD;
    const roll = rng();

    let order: Kind[];
    if (mustUseWildcard || (input.wildcardsOn && roll < WILDCARD_RATE)) {
      order = ["wildcard", "players", "wall"];
    } else if (roll >= WILDCARD_RATE && roll < WILDCARD_RATE + WALL_RATE) {
      order = ["wall", "players", "wildcard"];
    } else {
      order = ["players", "wildcard", "wall"];
    }

    for (const kind of order) {
      const pair =
        kind === "players"
          ? this.pickTwoPlayers(players)
          : this.pickWithExtra(players, kind === "wildcard" ? wildcards : wall);
      if (pair) return rng() < 0.5 ? pair : { a: pair.b, b: pair.a };
    }
    return null;
  }

  /** Records that a pair has been shown, so it never comes up again. */
  markShown(a: Idea, b: Idea): void {
    this.shownPairs.add(pairKey(a.id, b.id));
    for (const idea of [a, b]) {
      this.appearances.set(idea.id, (this.appearances.get(idea.id) ?? 0) + 1);
    }
  }

  /** Removes an idea from every future collision. */
  retire(ideaId: string): void {
    this.retired.add(ideaId);
  }

  isRetired(ideaId: string): boolean {
    return this.retired.has(ideaId);
  }

  /** Drops retired ideas, shuffles, then sorts least-appeared first (ties stay shuffled). */
  private ordered(ideas: Idea[], rng: () => number): Idea[] {
    const list = ideas.filter((i) => !this.retired.has(i.id));
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const seen = (idea: Idea) => this.appearances.get(idea.id) ?? 0;
    return list.sort((x, y) => seen(x) - seen(y));
  }

  private pickTwoPlayers(players: Idea[]): Pair | null {
    for (const a of players) {
      const b = players.find(
        (c) => c.id !== a.id && c.authorId !== a.authorId && !this.shownPairs.has(pairKey(a.id, c.id)),
      );
      if (b) return { a, b };
    }
    return null;
  }

  private pickWithExtra(players: Idea[], extras: Idea[]): Pair | null {
    for (const extra of extras) {
      const player = players.find((p) => !this.shownPairs.has(pairKey(p.id, extra.id)));
      if (player) return { a: player, b: extra };
    }
    return null;
  }
}
