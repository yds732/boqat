// Helpers shared by the tests. Not used by the running server.

import type { Idea } from "@idea-collider/shared/protocol";

/** A repeatable random number generator, so tests give the same result every run. */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let nextId = 0;

export function playerIdea(authorId: string, text?: string): Idea {
  nextId += 1;
  return {
    id: `idea-${nextId}`,
    text: text ?? `idea ${nextId} by ${authorId}`,
    authorId,
    source: "player",
    createdAt: nextId,
  };
}

export function extraIdea(source: "wildcard" | "wikipedia" | "wall", text: string): Idea {
  nextId += 1;
  return { id: `${source}-${nextId}`, text, authorId: null, source, createdAt: nextId };
}
