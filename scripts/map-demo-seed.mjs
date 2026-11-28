// Demo for the Map stage: 6 people add ideas and iterations to the Idea Space and vote
// on the Organise page. Then open /map.html and press Build map.
// Run from the repo folder: node map-demo-seed.mjs http://localhost:3001
import { io } from "socket.io-client";

const base = process.argv[2] ?? "http://localhost:3001";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const latest = {};
const connect = async (nsp) => {
  const s = io(base + nsp, { transports: ["websocket"] });
  s.on("ws:state", (st) => (latest[nsp] = st));
  await new Promise((r, j) => { s.once("connect", r); s.once("connect_error", j); });
  return s;
};
const call = (s, ev, p) => new Promise((r) => (p === undefined ? s.emit(ev, r) : s.emit(ev, p, r)));

const people = {};
for (const name of ["Priya", "Tom", "Aisha", "Ben", "Mei", "Jonah"]) {
  const s = await connect("/workspace");
  const { userId } = await call(s, "ws:join", { name });
  people[name] = { s, userId };
}
await wait(500);
const first = latest["/workspace"];
if (first.prompt || first.ideas.length) {
  console.log("STOP: the workspace already has a prompt or ideas; not overwriting.", first.prompt, first.ideas.length);
  process.exit(2);
}
await call(people.Priya.s, "ws:setup", { prompt: "Make Week 5 less miserable", axes: ["Fun", "Cheap", "Easy to organise"] });

const ids = {};
const add = async (who, title, details) => {
  const res = await call(people[who].s, "ws:add", { title, details });
  if (!res.ok) throw new Error(`${title}: ${res.error}`);
  ids[title] = res.id;
};
const iterate = async (who, parent, title, details) => {
  const res = await call(people[who].s, "ws:iterate", { parentIds: [ids[parent]], title, details });
  if (!res.ok) throw new Error(`${title}: ${res.error}`);
  ids[title] = res.id;
};

await add("Priya", "Laundry rave", "Book a 40-minute wash slot and dance with headphones while it spins.");
await add("Tom", "Week 5 bingo", "A bingo card of small wins: cooked a real meal, went outside, replied to an email. Prize for a full line.");
await add("Aisha", "Corridor bake-off", "Each floor bakes one thing on Sunday; the next floor judges. Winner gets the good saucepan.");
await add("Ben", "Silent library hour", "One hour, phones in a box, free tea at the end for everyone who lasted.");
await add("Mei", "Punt picnic", "Hire two punts, bring leftovers, and eat lunch on the river.");
await add("Jonah", "Compliment post box", "Anonymous nice notes dropped in pigeonholes all week.");
await add("Tom", "Nap pods in the JCR", "Borrow camping mats and blackout eye masks for 20-minute naps between lectures.");
await add("Aisha", "Sunrise walk to Grantchester", "Meet at 6:30, walk to the orchard, breakfast at the tea room.");
await wait(1500);
await iterate("Ben", "Laundry rave", "Laundry rave + bake-off", "Same wash-slot rave, but each floor brings a bake to share while it spins.");
await iterate("Mei", "Week 5 bingo", "Week 5 bingo app", "Shared bingo card on everyone's phone; full lines unlock a group pizza night.");
await iterate("Jonah", "Compliment post box", "Compliments at formal", "Read the best anonymous compliments out at Friday formal.");
await iterate("Priya", "Laundry rave + bake-off", "Laundry Rave League", "Weekly rave-and-bake in the laundry room; floors earn points, the bingo card tracks attendance.");
await wait(2000);

// Everyone votes on the Organise page: +1 up, -1 down, 0 no vote. Columns: Priya Tom Aisha Ben Mei Jonah
const plan = {
  "Laundry rave": [1, 1, 0, 1, 0, 1],
  "Week 5 bingo": [1, 0, 1, -1, 1, 0],
  "Corridor bake-off": [1, 1, 1, 0, -1, 1],
  "Silent library hour": [-1, -1, 0, 1, -1, -1],
  "Punt picnic": [0, 1, -1, -1, 1, -1],
  "Compliment post box": [1, 0, 1, 0, 1, 1],
  "Nap pods in the JCR": [-1, -1, -1, 1, 0, -1],
  "Sunrise walk to Grantchester": [-1, 0, 1, -1, -1, 0],
  "Laundry rave + bake-off": [1, 1, 1, 1, 0, 1],
  "Week 5 bingo app": [0, 1, 1, -1, 1, 0],
  "Compliments at formal": [1, -1, 1, 0, 1, 1],
  "Laundry Rave League": [1, 1, 1, 1, 1, 1],
};
const names = Object.keys(people);
const voters = [];
for (const name of names) {
  const s = io(base + "/mindmap", { transports: ["websocket"] });
  await new Promise((r) => s.once("connect", r));
  s.emit("mm:hello", { userId: people[name].userId, name });
  voters.push(s);
}
await wait(300);
for (const [title, row] of Object.entries(plan)) {
  for (let i = 0; i < row.length; i++) if (row[i]) await call(voters[i], "mm:vote", { ideaId: ids[title], vote: row[i] });
}
console.log("Seeded. Open " + base + "/map.html and press Build map.");
process.exit(0);
