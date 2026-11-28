// The /mindmap connection, who this person is, and a promise-shaped emit.

import { io, type Socket } from "socket.io-client";
import type { MmAck, MmClientEvents, MmServerEvents } from "@idea-collider/shared/mindmap";

// Connects only once the page is listening, so the first state isn't missed.
export const socket: Socket<MmServerEvents, MmClientEvents> = io("/mindmap", { autoConnect: false });

export interface User {
  userId: string;
  name: string;
}

const USER_KEY = "idea-space-user";

/** The person's Idea Space identity, shared with the 3D page. */
export function loadUser(): User | null {
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY) ?? "null") as User | null;
    return user?.userId && user.name ? user : null;
  } catch {
    return null;
  }
}

export function saveUser(name: string): User {
  const user = { userId: crypto.randomUUID(), name: name.trim().slice(0, 16) || "Guest" };
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Storage blocked: this person rejoins next time.
  }
  return user;
}

/** One change to send to the server: the event name and its payload (none for build and clear). */
export type MmCall =
  | { event: "mm:build" | "mm:clear" }
  | { [E in Exclude<keyof MmClientEvents, "mm:build" | "mm:clear" | "mm:hello" | "mm:select">]: { event: E; payload: Parameters<MmClientEvents[E]>[0] } }[Exclude<
      keyof MmClientEvents,
      "mm:build" | "mm:clear" | "mm:hello" | "mm:select"
    >];

export function send(call: MmCall): Promise<MmAck> {
  return new Promise((resolve) => {
    const raw = socket as unknown as { emit: (...args: unknown[]) => void };
    const emit = (...args: unknown[]) => raw.emit(...args);
    const done = (res: MmAck) => resolve(res ?? { ok: false, error: "No answer from the server." });
    if ("payload" in call) emit(call.event, call.payload, done);
    else emit(call.event, done);
  });
}
