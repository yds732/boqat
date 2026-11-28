// The big screen's view of the session, built from server events.
// Pure, so it can be tested without a socket or a browser.

import type { Collision, RevealPayload, ScreenState } from "@idea-collider/shared/protocol";

export interface ScreenModel {
  connected: boolean;
  server: ScreenState | null;
  /** The collision on screen, with the latest votes and AI line. */
  current: Collision | null;
  reveal: RevealPayload | null;
  /** AI lines by collision id, in case a line arrives before its collision or a snapshot lacks it. */
  lines: Record<string, string>;
}

export type ScreenAction =
  | { type: "connected" }
  | { type: "disconnected" }
  | { type: "state"; state: ScreenState }
  | { type: "collision"; collision: Collision }
  | { type: "line"; collisionId: string; aiLine: string }
  | { type: "vote"; collisionId: string; keep: number; bin: number }
  | { type: "reveal"; reveal: RevealPayload };

export const initialModel: ScreenModel = {
  connected: false,
  server: null,
  current: null,
  reveal: null,
  lines: {},
};

function withLine(c: Collision, lines: Record<string, string>): Collision {
  const aiLine = c.aiLine ?? lines[c.id];
  return aiLine === undefined ? c : { ...c, aiLine };
}

export function reduce(model: ScreenModel, action: ScreenAction): ScreenModel {
  switch (action.type) {
    case "connected":
      return { ...model, connected: true };
    case "disconnected":
      return { ...model, connected: false };
    case "state": {
      const { state } = action;
      if (state.phase === "LOBBY") {
        return { ...model, server: state, current: null, reveal: null, lines: {} };
      }
      return {
        ...model,
        server: state,
        current: state.current ? withLine(state.current, model.lines) : null,
      };
    }
    case "collision":
      return { ...model, current: withLine(action.collision, model.lines) };
    case "line": {
      const lines = { ...model.lines, [action.collisionId]: action.aiLine };
      const current =
        model.current?.id === action.collisionId ? { ...model.current, aiLine: action.aiLine } : model.current;
      return { ...model, lines, current };
    }
    case "vote":
      if (model.current?.id !== action.collisionId) return model;
      return { ...model, current: { ...model.current, keep: action.keep, bin: action.bin } };
    case "reveal":
      return { ...model, reveal: action.reveal };
  }
}
