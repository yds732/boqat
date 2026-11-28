// Host keys from section 4 of CLAUDE.md.

export type HostAction = "collide" | "next" | "keep" | "bin" | "final" | "reset" | "demo" | "wildcards" | "mute";

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
}

const KEYS: Record<string, HostAction> = {
  " ": "collide",
  n: "next",
  k: "keep",
  x: "bin",
  f: "final",
  r: "reset",
  d: "demo",
  w: "wildcards",
  m: "mute",
};

export function keyToAction(e: KeyPress): HostAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  return KEYS[e.key.toLowerCase()] ?? null;
}
