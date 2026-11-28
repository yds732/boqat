// KEEP/BIN voting and the final vote (CLAUDE.md section 3).

import type { Collision } from "@idea-collider/shared/protocol";

/** A collision needs at least this many votes for the room to decide it. */
export const MIN_VOTES = 2;
/** Kept when keeps make up at least this share of the votes. */
export const KEEP_SHARE = 0.5;
export const FINALISTS = 3;

/** One vote per voter. Voting again replaces the earlier choice. */
export class Ballot<Choice extends string> {
  private votes = new Map<string, Choice>();

  cast(voterId: string, choice: Choice): void {
    this.votes.set(voterId, choice);
  }

  count(choice: Choice): number {
    let n = 0;
    for (const v of this.votes.values()) if (v === choice) n++;
    return n;
  }

  get total(): number {
    return this.votes.size;
  }
}

/** true = kept, false = binned, undefined = too few votes, so the host decides. */
export function decide(keep: number, bin: number): boolean | undefined {
  const total = keep + bin;
  if (total < MIN_VOTES) return undefined;
  return keep / total >= KEEP_SHARE;
}

export function keepShare(c: Pick<Collision, "keep" | "bin">): number {
  const total = c.keep + c.bin;
  return total === 0 ? 0 : c.keep / total;
}

/** The top three kept collisions: best keep share first, then earliest. */
export function topThree(kept: Collision[]): Collision[] {
  return [...kept]
    .sort((x, y) => keepShare(y) - keepShare(x) || x.createdAt - y.createdAt)
    .slice(0, FINALISTS);
}

/** The finalist with the most final votes. Ties go to the higher-ranked finalist. */
export function pickWinner(finalists: Collision[], ballot: Ballot<string>): Collision | undefined {
  let winner: Collision | undefined;
  let best = -1;
  for (const finalist of finalists) {
    const votes = ballot.count(finalist.id);
    if (votes > best) {
      winner = finalist;
      best = votes;
    }
  }
  return winner;
}
