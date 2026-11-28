// The contract for the idea workspace: a prompt, up to three priorities that
// act as the axes of a cube, and ideas the AI places inside it.
// Socket.IO namespace: /workspace

export type Vec3 = [number, number, number];

export const MAX_AXES = 3;
export const MIN_IDEAS_TO_PLOT = 3;
/** Every position is within -AXIS_RANGE..AXIS_RANGE on every axis. The first round fills it. */
export const AXIS_RANGE = 10;
export const LIMITS = { prompt: 160, axis: 24, title: 60, details: 400, name: 16 } as const;

export interface WsIdea {
  id: string;
  title: string;
  details: string;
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
  placement: "waiting" | "placing" | "ai" | "estimate" | "manual";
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
  /** Clears the prompt, priorities and ideas to start a new project. */
  "ws:reset": () => void;
}

export interface WsServerEvents {
  "ws:state": (state: WorkspaceState) => void;
}
