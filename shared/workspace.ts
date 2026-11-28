// The contract for the idea workspace: a prompt, up to three priorities that
// act as the axes of a cube, and ideas the AI places inside it.
// Socket.IO namespace: /workspace

export type Vec3 = [number, number, number];

export const MAX_AXES = 3;
export const MIN_IDEAS_TO_PLOT = 3;
/** Every position is within -AXIS_RANGE..AXIS_RANGE on every axis. */
export const AXIS_RANGE = 10;
/**
 * The first round of ideas is spread over -FIRST_ROUND_SPREAD..FIRST_ROUND_SPREAD, so only
 * ideas that go clearly further than anything in it reach the edge of the cube.
 */
export const FIRST_ROUND_SPREAD = 6;
/** Details, pros and cons keep their line breaks and are written in Markdown. */
export const LIMITS = { prompt: 160, axis: 24, title: 60, details: 2000, notes: 6000, name: 16 } as const;
/** A blend combines this many ideas. Each weight is a whole number in WEIGHT_RANGE. */
export const BLEND = { min: 2, max: 4 } as const;
export const WEIGHT_RANGE = { min: 1, max: 100 } as const;

export interface BlendSource {
  ideaId: string;
  /** Share of the blend, 0..1. The shares of one blend add up to 1. */
  weight: number;
  /** What the blend takes from this idea, written with the blend. Empty until then. */
  takes: string;
}

export interface Blend {
  sources: BlendSource[];
  /** "writing" while the AI writes the blended idea. */
  status: "writing" | "ready";
}

export interface Readme {
  status: "writing" | "ready";
  /** The README in Markdown, ready to download. Empty while writing. */
  markdown: string;
}

export interface WsIdea {
  id: string;
  title: string;
  details: string;
  /** Points in the idea's favour, in Markdown, from the idea page. Missing in older saves. */
  pros?: string;
  /** Points against it, in Markdown. */
  cons?: string;
  authorId: string;
  authorName: string;
  /**
   * The ideas that inspired this one: each is a link that points from that idea to
   * this one. Empty for an original idea.
   */
  parentIds: string[];
  /** Where it sits in the cube. Null until the first round is plotted. */
  position: Vec3 | null;
  /**
   * "ai" = placed by the AI; "estimate" = the AI was unavailable, so this is a rough spot;
   * "manual" = its author set the position by hand.
   */
  placement: "waiting" | "placing" | "ai" | "estimate" | "manual" | "blend";
  /**
   * Set when this idea blends others. It sits at the weighted average of its
   * sources' positions, so it follows them when they move.
   */
  blend?: Blend;
  /** A final idea is finished: it can't be blended any more, and it gets a README. */
  final?: boolean;
  /** The README for a final idea: the chain of ideas that went into it, and a wrap-up. */
  readme?: Readme;
  createdAt: number;
}

export interface WorkspaceState {
  prompt: string;
  /** One to three priority names, in axis order: x, y, z. */
  axes: string[];
  ideas: WsIdea[];
  userCount: number;
  /** True once the first round has been plotted and the scale is fixed. */
  calibrated: boolean;
  /** True when an AI key is configured. */
  aiAvailable: boolean;
}

export type WsAck = { ok: true; id?: string } | { ok: false; error: string };

export interface WsClientEvents {
  "ws:join": (payload: { name: string; userId?: string }, ack: (res: { userId: string; name: string }) => void) => void;
  /** Sets the prompt and the priorities. Changing the priorities re-plots every idea. */
  "ws:setup": (payload: { prompt: string; axes: string[] }, ack: (res: WsAck) => void) => void;
  "ws:add": (payload: { title: string; details: string }, ack: (res: WsAck) => void) => void;
  /** Anyone can edit any idea. */
  "ws:edit": (payload: { ideaId: string; title: string; details: string }, ack: (res: WsAck) => void) => void;
  /** Sets an idea's pros and cons (Markdown). Anyone can. They don't move the idea. */
  "ws:notes": (payload: { ideaId: string; pros: string; cons: string }, ack: (res: WsAck) => void) => void;
  /**
   * Sets an idea's position by hand, one value per priority, each clamped to
   * -AXIS_RANGE..AXIS_RANGE. Null puts it back where the AI placed it. Anyone can move any idea.
   */
  "ws:move": (payload: { ideaId: string; position: number[] | null }, ack: (res: WsAck) => void) => void;
  /** Builds a new idea on one or more existing ones: it is linked from each of them. */
  "ws:iterate": (payload: { parentIds: string[]; title: string; details: string }, ack: (res: WsAck) => void) => void;
  /**
   * Replaces every link of one idea. `inspiredBy` point into it (they become its parentIds);
   * `inspires` point out of it (it is added to their parentIds, and removed from every other
   * idea's). An id can't be in both lists. Links don't move any idea.
   */
  "ws:connect": (payload: { ideaId: string; inspiredBy: string[]; inspires: string[] }, ack: (res: WsAck) => void) => void;
  /**
   * Combines 2 to 4 placed ideas into a new one. Weights are whole numbers from 1 to 100
   * (how much people want each idea); the server turns them into shares.
   */
  "ws:blend": (payload: { sources: Array<{ ideaId: string; weight: number }> }, ack: (res: WsAck) => void) => void;
  /** Marks an idea final (it gets a README and can't be blended) or takes the mark off. Anyone can. */
  "ws:final": (payload: { ideaId: string; final: boolean }, ack: (res: WsAck) => void) => void;
  /** Clears the prompt, priorities and ideas to start a new project. */
  "ws:reset": () => void;
}

export interface WsServerEvents {
  "ws:state": (state: WorkspaceState) => void;
}
