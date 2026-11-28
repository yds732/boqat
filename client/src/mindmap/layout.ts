// Lays out the map on the client, so layout never fights over the network.
// The centre sits at the origin; first-level branches alternate right and
// left (labels read outward, like the mock-up); each sub-tree gets vertical
// room in proportion to its number of leaves. Pinned cards stay where they
// were dragged.

import { childrenOf, type MapCard } from "@idea-collider/shared/mindmap";

export interface Placed {
  x: number;
  y: number;
  /** 1 right of the centre, -1 left, 0 the centre. */
  side: -1 | 0 | 1;
  depth: number;
}

/** Horizontal distance from the centre to the first level, then between levels. */
export const FIRST_GAP = 240;
export const LEVEL_GAP = 200;
/** Vertical room per leaf, and the extra gap between first-level branches. */
export const ROW = 58;
const BRANCH_GAP = 0.6;

export function layoutTree(cards: MapCard[], centreId: string | null): Map<string, Placed> {
  const out = new Map<string, Placed>();
  if (!centreId || !cards.some((c) => c.id === centreId)) return out;
  const leaves = new Map<string, number>();
  const countLeaves = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 1;
    seen.add(id);
    const kids = childrenOf(cards, id);
    const n = kids.length ? kids.reduce((sum, k) => sum + countLeaves(k.id, seen), 0) : 1;
    leaves.set(id, n);
    return n;
  };
  countLeaves(centreId, new Set());

  out.set(centreId, { x: 0, y: 0, side: 0, depth: 0 });
  const branches = childrenOf(cards, centreId);
  for (const side of [1, -1] as const) {
    const mine = branches.filter((_, n) => (n % 2 === 0 ? 1 : -1) === side);
    const rows = mine.reduce((sum, b) => sum + (leaves.get(b.id) ?? 1), 0) + BRANCH_GAP * Math.max(0, mine.length - 1);
    let row = -(rows - 1) / 2;
    const place = (card: MapCard, depth: number, seen: Set<string>): number => {
      const kids = seen.has(card.id) ? [] : childrenOf(cards, card.id);
      seen.add(card.id);
      let y: number;
      if (kids.length) {
        const ys = kids.map((k) => place(k, depth + 1, seen));
        y = (ys[0] + ys[ys.length - 1]) / 2;
      } else {
        y = row * ROW;
        row += 1;
      }
      out.set(card.id, { x: side * (FIRST_GAP + (depth - 1) * LEVEL_GAP), y, side, depth });
      return y;
    };
    mine.forEach((b, n) => {
      if (n > 0) row += BRANCH_GAP;
      place(b, 1, new Set([centreId]));
    });
  }
  for (const c of cards) {
    const p = out.get(c.id);
    if (p && c.pinned) out.set(c.id, { ...p, x: c.pinned[0], y: c.pinned[1] });
  }
  return out;
}

/** The smallest box holding every placed card, padded. */
export function bounds(placed: Map<string, Placed>, pad = 110): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs = [...placed.values()].map((p) => p.x);
  const ys = [...placed.values()].map((p) => p.y);
  if (!xs.length) return { minX: -pad, minY: -pad, maxX: pad, maxY: pad };
  return { minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad / 2, maxX: Math.max(...xs) + pad, maxY: Math.max(...ys) + pad / 2 };
}
