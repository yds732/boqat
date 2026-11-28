// Sample brainstorms for trying Idea Space without typing every idea by hand.
// Each sample person joins on their own connection, exactly like a real
// participant, so the server needs no special support.

import { io, type Socket } from "socket.io-client";
import type { WorkspaceState, WsAck, WsClientEvents, WsServerEvents } from "@idea-collider/shared/workspace";
import data from "./samples.json";

export interface SampleIdea {
  key: string;
  by: string;
  title: string;
  details: string;
  iterates?: string;
  late?: boolean;
  move?: number[];
  expect?: Array<string | null>;
  tags?: string[];
}
export interface SampleScenario {
  id: string;
  prompt: string;
  axes: string[];
  about?: string;
  ideas: SampleIdea[];
}
export interface SamplePerson {
  name: string;
  style: string;
}

export const PEOPLE = data.authors as Record<string, SamplePerson>;
export const SCENARIOS = data.scenarios as SampleScenario[];

type WsSocket = Socket<WsServerEvents, WsClientEvents>;

export interface LoadOptions {
  scenario: SampleScenario;
  people: string[];
  iterations: boolean;
  onProgress: (text: string) => void;
}

export interface LoadResult {
  /** Sample idea key → idea id on the server. */
  ids: Record<string, string>;
  skipped: string[];
}

/** The ideas that will be loaded: only chosen people, and only iterations whose parent is loaded too. */
export function pickIdeas(scenario: SampleScenario, people: string[], iterations: boolean): SampleIdea[] {
  const chosen = new Set<string>();
  return scenario.ideas.filter((idea) => {
    if (!people.includes(idea.by)) return false;
    if (idea.iterates && (!iterations || !chosen.has(idea.iterates))) return false;
    chosen.add(idea.key);
    return true;
  });
}

/** 0 = original ideas, 1 = late ideas and first iterations, 2 = iterations on those, and so on. */
function rounds(ideas: SampleIdea[]): SampleIdea[][] {
  const depth = new Map<string, number>();
  for (const idea of ideas) depth.set(idea.key, idea.iterates ? depth.get(idea.iterates)! + 1 : idea.late ? 1 : 0);
  const out: SampleIdea[][] = [];
  for (const idea of ideas) (out[depth.get(idea.key)!] ??= []).push(idea);
  return out.filter(Boolean);
}

/** Reuse each sample person's account between loads, so the people count doesn't keep growing. */
const IDS_KEY = "idea-space-sample-people";
function savedIds(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(IDS_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
function saveId(person: string, userId: string) {
  try {
    localStorage.setItem(IDS_KEY, JSON.stringify({ ...savedIds(), [person]: userId }));
  } catch {
    // Private browsing: the person just joins as new next time.
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function connect(onState: (s: WorkspaceState) => void): Promise<WsSocket> {
  return new Promise((resolve, reject) => {
    const socket: WsSocket = io("/workspace", { forceNew: true, reconnection: false });
    socket.on("ws:state", onState);
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

const ackOf = <T,>(fn: (cb: (res: T) => void) => void) => new Promise<T>((resolve) => fn(resolve));

/**
 * Replaces the workspace with a sample: resets it, sets the prompt and priorities, then adds
 * each round of ideas from its own person and waits for the round to be placed.
 */
export async function loadSample({ scenario, people, iterations, onProgress }: LoadOptions): Promise<LoadResult> {
  const ideas = pickIdeas(scenario, people, iterations);
  let state: WorkspaceState | null = null;
  const sockets = new Map<string, WsSocket>();
  const onState = (s: WorkspaceState) => (state = s);

  const socketFor = async (person: string) => {
    let socket = sockets.get(person);
    if (!socket) {
      socket = await connect(onState);
      const s = socket;
      const res = await ackOf<{ userId: string; name: string }>((cb) =>
        s.emit("ws:join", { name: PEOPLE[person].name, userId: savedIds()[person] }, cb),
      );
      saveId(person, res.userId);
      sockets.set(person, socket);
    }
    return socket;
  };

  const ids: Record<string, string> = {};
  const skipped: string[] = [];
  try {
    const host = await socketFor(ideas[0]?.by ?? people[0]);
    host.emit("ws:reset");
    const setup = await ackOf<WsAck>((cb) => host.emit("ws:setup", { prompt: scenario.prompt, axes: scenario.axes }, cb));
    if (!setup.ok) throw new Error(setup.error);

    const all = rounds(ideas);
    for (let r = 0; r < all.length; r++) {
      onProgress(`Adding round ${r + 1} of ${all.length}…`);
      const added: string[] = [];
      for (const idea of all[r]) {
        const socket = await socketFor(idea.by);
        const payload = { title: idea.title, details: idea.details };
        const ack = idea.iterates
          ? await ackOf<WsAck>((cb) => socket.emit("ws:iterate", { parentIds: [ids[idea.iterates!]], ...payload }, cb))
          : await ackOf<WsAck>((cb) => socket.emit("ws:add", payload, cb));
        if (ack.ok && ack.id) {
          ids[idea.key] = ack.id;
          added.push(ack.id);
        } else {
          skipped.push(`${idea.title}: ${ack.ok ? "no id" : ack.error}`);
        }
      }
      // Fewer than 3 ideas never get plotted, so don't wait for them.
      if (Object.keys(ids).length < 3) continue;
      onProgress(`Placing round ${r + 1} of ${all.length}…`);
      const start = Date.now();
      for (;;) {
        const current = (state as WorkspaceState | null)?.ideas ?? [];
        const done = added.every((id) => {
          const i = current.find((x) => x.id === id);
          return i && i.position && i.placement !== "placing" && i.placement !== "waiting";
        });
        if (done) break;
        if (Date.now() - start > 240_000) throw new Error("Placement is taking over 4 minutes. Stopped.");
        await sleep(300);
      }
    }

    for (const idea of ideas) {
      if (!idea.move || !ids[idea.key]) continue;
      const socket = await socketFor(idea.by);
      await ackOf<WsAck>((cb) => socket.emit("ws:move", { ideaId: ids[idea.key], position: idea.move! }, cb));
    }
    onProgress("");
    return { ids, skipped };
  } finally {
    await sleep(200);
    for (const s of sockets.values()) s.disconnect();
  }
}

/** Compares where an idea landed with the human guess: true/false per axis, null where there's no guess. */
export function checkGuess(idea: SampleIdea, position: number[] | null, axisCount: number): Array<boolean | null> {
  return Array.from({ length: axisCount }, (_, axis) => {
    const guess = idea.expect?.[axis];
    if (!guess || !position) return null;
    return guess === "high" ? position[axis] > 3 : position[axis] < -3;
  });
}
