// Loads one sample from client/src/workspace/samples.json (the same samples as
// the page's "Sample data" section) into a running Idea Space server, the way
// real people would: each author joins on their own connection, the originals go
// in first, then (once they are placed) the late ideas and iterations, one level
// at a time. At the end it prints where everything landed.
//
// Run from the repo folder (it needs the repo's socket.io-client):
//   npx tsx scripts/idea-space-samples.ts --list
//   npx tsx scripts/idea-space-samples.ts week5 --reset
//
// Options:
//   --url <address>   server to load into (default http://localhost:3000)
//   --reset           clear the workspace first. Without it, the script stops if the workspace already has ideas.
//   --dry-run         check the scenario against the app's limits and stop
//   --pace <ms>       wait this long between ideas, to watch them arrive (default 0)
//   --timeout <s>     how long to wait for each round to be placed (default 240)

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { io, type Socket } from "socket.io-client";

const LIMITS = { prompt: 160, axis: 24, title: 60, details: 400, name: 16 };

interface Idea {
  key: string;
  by: string;
  title: string;
  details: string;
  iterates?: string;
  late?: boolean;
  move?: number[];
  expect?: Array<"high" | "low" | null>;
  tags?: string[];
}
interface Scenario { id: string; prompt: string; axes: string[]; about?: string; ideas: Idea[] }
interface Dataset { authors: Record<string, { name: string; style: string }>; scenarios: Scenario[] }
interface WsIdea { id: string; title: string; authorName: string; parentId: string | null; position: number[] | null; placement: string }
interface State { prompt: string; axes: string[]; ideas: WsIdea[]; calibrated: boolean; aiAvailable: boolean }
type Ack = { ok: true; id?: string } | { ok: false; error: string };

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const optionNames = new Set(["--url", "--pace", "--timeout"]);
const scenarioId = args.find((a, i) => !a.startsWith("--") && !optionNames.has(args[i - 1] ?? ""));
const url = option("--url", "http://localhost:3000").replace(/\/$/, "");
const pace = Number(option("--pace", "0"));
const timeoutMs = Number(option("--timeout", "240")) * 1000;

const here = path.dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(path.join(here, "../client/src/workspace/samples.json"), "utf8")) as Dataset;

if (flag("--list") || !scenarioId) {
  console.log("Scenarios:\n");
  for (const s of data.scenarios) {
    const its = s.ideas.filter((i) => i.iterates).length;
    console.log(`  ${s.id.padEnd(10)} ${s.ideas.length - its} ideas + ${its} iterations  "${s.prompt}"  [${s.axes.join(", ")}]`);
  }
  console.log("\nLoad one with: npx tsx scripts/idea-space-samples.ts <scenario> --reset");
  process.exit(0);
}

const scenario = data.scenarios.find((s) => s.id === scenarioId);
if (!scenario) {
  console.error(`No scenario called "${scenarioId}". Use --list to see them.`);
  process.exit(1);
}

// ---------- Check the scenario against the app's limits ----------

const problems: string[] = [];
if (scenario.prompt.length > LIMITS.prompt) problems.push(`prompt is over ${LIMITS.prompt} characters`);
if (scenario.axes.length < 1 || scenario.axes.length > 3) problems.push("needs 1 to 3 priorities");
for (const a of scenario.axes) if (a.length > LIMITS.axis) problems.push(`priority "${a}" is over ${LIMITS.axis} characters`);
const seen = new Set<string>();
for (const idea of scenario.ideas) {
  if (!data.authors[idea.by]) problems.push(`${idea.key}: unknown author ${idea.by}`);
  if (idea.title.length > LIMITS.title) problems.push(`${idea.key}: title is over ${LIMITS.title} characters`);
  if (idea.details.length > LIMITS.details) problems.push(`${idea.key}: details are over ${LIMITS.details} characters`);
  if (idea.iterates && !seen.has(idea.iterates)) problems.push(`${idea.key}: iterates on ${idea.iterates}, which must come earlier`);
  if (idea.move && idea.move.length !== scenario.axes.length) problems.push(`${idea.key}: move needs ${scenario.axes.length} numbers`);
  seen.add(idea.key);
}
if (problems.length > 0) {
  console.error("Scenario problems:\n  " + problems.join("\n  "));
  process.exit(1);
}
if (flag("--dry-run")) {
  console.log(`"${scenario.id}" fits the app's limits (${scenario.ideas.length} ideas).`);
  process.exit(0);
}

// ---------- Talk to the server ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let state: State | null = null;
const sockets = new Map<string, Socket>();

function connect(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(`${url}/workspace`, { reconnection: false, timeout: 10_000 });
    // Every connection gets the same broadcast, so any of them keeps the latest state.
    socket.on("ws:state", (s: State) => (state = s));
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (err) => reject(new Error(`Could not reach ${url}: ${err.message}`)));
  });
}

function emit<T>(socket: Socket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(15_000).emit(event, payload, (err: Error | null, res: T) => (err ? reject(new Error(`${event} timed out`)) : resolve(res)));
  });
}

async function socketFor(authorKey: string): Promise<Socket> {
  let socket = sockets.get(authorKey);
  if (!socket) {
    socket = await connect();
    await emit(socket, "ws:join", { name: data.authors[authorKey].name });
    sockets.set(authorKey, socket);
  }
  return socket;
}

/** Waits until every listed idea has a spot in the cube. */
async function waitForPlacement(ids: string[], label: string): Promise<void> {
  const start = Date.now();
  let lastNote = 0;
  for (;;) {
    const mine = (state?.ideas ?? []).filter((i) => ids.includes(i.id));
    const left = mine.filter((i) => !i.position || i.placement === "waiting" || i.placement === "placing").length;
    if (mine.length === ids.length && left === 0) {
      console.log(`  ${label}: placed after ${((Date.now() - start) / 1000).toFixed(1)} s`);
      return;
    }
    if (Date.now() - start > timeoutMs) throw new Error(`${label}: ${left} ideas still not placed after ${timeoutMs / 1000} s`);
    if (Date.now() - lastNote > 15_000) {
      if (lastNote) console.log(`  ...waiting on ${left} ideas`);
      lastNote = Date.now();
    }
    await sleep(250);
  }
}

async function main() {
  const host = await socketFor(scenario!.ideas[0].by);
  await sleep(300);
  if (!state) throw new Error("The server didn't send the workspace state. Is it the Idea Space server?");

  if ((state as State).ideas.length > 0) {
    if (!flag("--reset")) {
      console.error(`The workspace at ${url} already has ${(state as State).ideas.length} ideas ("${(state as State).prompt}").`);
      console.error("Run again with --reset to clear it first. That wipes it for everyone on this server.");
      process.exit(1);
    }
    host.emit("ws:reset");
    await sleep(300);
  }

  console.log(`Loading "${scenario!.id}" into ${url}`);
  console.log(`  Prompt: ${scenario!.prompt}`);
  console.log(`  Priorities: ${scenario!.axes.join(", ")}`);
  console.log(`  AI placement: ${(state as State | null)?.aiAvailable ? "on" : "off (ideas get estimated spots)"}`);
  const setup = await emit<Ack>(host, "ws:setup", { prompt: scenario!.prompt, axes: scenario!.axes });
  if (!setup.ok) throw new Error(`Setup refused: ${setup.error}`);

  // Rounds: 0 = originals; then late ideas and first iterations; then iterations on iterations, and so on.
  const depth = new Map<string, number>();
  for (const idea of scenario!.ideas) {
    depth.set(idea.key, idea.iterates ? depth.get(idea.iterates)! + 1 : idea.late ? 1 : 0);
  }
  const ids = new Map<string, string>();
  const refused: string[] = [];
  const rounds = Math.max(...depth.values());

  for (let round = 0; round <= rounds; round++) {
    const batch = scenario!.ideas.filter((i) => depth.get(i.key) === round);
    const added: string[] = [];
    for (const idea of batch) {
      const socket = await socketFor(idea.by);
      const payload = { title: idea.title, details: idea.details };
      const ack = idea.iterates
        ? await emit<Ack>(socket, "ws:iterate", { parentId: ids.get(idea.iterates), ...payload })
        : await emit<Ack>(socket, "ws:add", payload);
      if (ack.ok && ack.id) {
        ids.set(idea.key, ack.id);
        added.push(ack.id);
      } else {
        refused.push(`${idea.key} ("${idea.title}"): ${ack.ok ? "no id" : ack.error}`);
      }
      if (pace > 0) await sleep(pace);
    }
    const label = round === 0 ? `Round 1, ${added.length} original ideas` : `Round ${round + 1}, ${added.length} later ideas and iterations`;
    if (added.length > 0) await waitForPlacement(round === 0 && added.length < 3 ? [] : added, label);
  }

  // Authors who drag their own idea somewhere else.
  for (const idea of scenario!.ideas.filter((i) => i.move && ids.has(i.key))) {
    const ack = await emit<Ack>(await socketFor(idea.by), "ws:move", { ideaId: ids.get(idea.key), position: idea.move });
    if (!ack.ok) refused.push(`move ${idea.key}: ${ack.error}`);
  }
  await sleep(500);

  // ---------- Report ----------

  const final = state as unknown as State;
  const byId = new Map(final.ideas.map((i) => [i.id, i]));
  const axes = scenario!.axes;
  const fmt = (n: number) => (n >= 0 ? " " : "") + n.toFixed(1).padStart(5);
  let checked = 0;
  let agreed = 0;
  const rows = scenario!.ideas.map((idea) => {
    const placed = ids.has(idea.key) ? byId.get(ids.get(idea.key)!) : undefined;
    const pos = placed?.position?.slice(0, axes.length) ?? null;
    const checks = (idea.expect ?? []).map((e, axis) => {
      if (!e || !pos) return null;
      checked++;
      const ok = e === "high" ? pos[axis] > 3 : pos[axis] < -3;
      if (ok) agreed++;
      return ok;
    });
    return { key: idea.key, author: data.authors[idea.by].name, title: idea.title, iterates: idea.iterates ?? null, tags: idea.tags ?? [], placement: placed?.placement ?? "not added", position: pos, expect: idea.expect ?? null, matchesExpect: checks };
  });

  console.log(`\n${"Idea".padEnd(46)} ${"Author".padEnd(7)} ${axes.map((a) => a.slice(0, 8).padStart(8)).join(" ")}  how`);
  for (const r of rows) {
    const name = (r.iterates ? "  ↳ " : "") + r.title;
    const cells = axes.map((_, a) => {
      if (!r.position) return "       -";
      const mark = r.matchesExpect[a] === true ? "✓" : r.matchesExpect[a] === false ? "✗" : " ";
      return (fmt(r.position[a]) + mark).padStart(8);
    });
    console.log(`${name.slice(0, 46).padEnd(46)} ${r.author.padEnd(7)} ${cells.join(" ")}  ${r.placement}`);
  }
  if (checked > 0) console.log(`\nHuman guesses (✓/✗): ${agreed} of ${checked} agree with where the ideas landed.`);
  const atEdge = rows.filter((r) => r.position?.some((v) => Math.abs(v) >= 9.99)).length;
  console.log(`${atEdge} of ${rows.length} ideas sit on the edge of the cube (±10 on some axis).`);
  if (refused.length > 0) console.log(`\nRefused by the server:\n  ${refused.join("\n  ")}`);

  const out = path.join(process.cwd(), `idea-space-results-${scenario!.id}.json`);
  writeFileSync(out, JSON.stringify({ scenario: scenario!.id, url, aiAvailable: final.aiAvailable, axes, ideas: rows }, null, 2));
  console.log(`\nSaved the results to ${out}`);
  console.log(`Open ${url}/workspace.html to look at the cube.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const s of sockets.values()) s.disconnect();
  });
