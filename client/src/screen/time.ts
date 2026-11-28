/** Whole seconds until endsAt, rounded up and never negative. Null when no timer runs. */
export function secondsLeft(endsAt: number | null, now: number): number | null {
  if (endsAt === null) return null;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** Share of votes that are keeps, 0.5 when nobody has voted (an even bar). */
export function keepShare(c: { keep: number; bin: number }): number {
  const total = c.keep + c.bin;
  return total === 0 ? 0.5 : c.keep / total;
}
