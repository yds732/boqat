// Every tunable number lives here, so the whole team builds the same thing.
// These are the starting values from the handover doc ("How it plays").
// If playtesting changes one, change it here AND in the handover doc.

import type { RoundSettings } from "./types";

export const ROUNDS: RoundSettings[] = [
  { round: 1, targetSeconds: 5, patienceSeconds: 1.5 },
  { round: 2, targetSeconds: 8, patienceSeconds: 1.2 },
  { round: 3, targetSeconds: 12, patienceSeconds: 1.0 },
];

/** Suspicion: number of teacups before you're caught. */
export const TEACUPS = 3;

/** A press whose gap is within this of the previous gap counts as "too regular". */
export const RHYTHM_TOLERANCE_MS = 300;

/** Ignore repeat button presses within this window (button bounce). */
export const DEBOUNCE_MS = 50;

/** Below this much patience the ticking speeds up and the supervisor coughs. */
export const LOW_PATIENCE_SECONDS = 0.5;

/** Supervisor mode: how long the Wait Light glows amber. */
export const WAIT_LIGHT_SECONDS = 3;

/** Supervisor mode: loudness must stay above the threshold this long to count as talking. */
export const TALKING_MIN_SECONDS = 0.3;
