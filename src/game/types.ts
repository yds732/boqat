// Shared types for the game. Owner: Game lead.

/** The five full-screen states from the handover doc. */
export type ScreenState = "thinking" | "caught" | "movedOn" | "excellent" | "supervisor";

/** Settings for one of the three rounds. */
export interface RoundSettings {
  round: 1 | 2 | 3;
  /** Thinking time needed to win, in seconds. */
  targetSeconds: number;
  /** How long patience lasts during silence, in seconds. */
  patienceSeconds: number;
}
