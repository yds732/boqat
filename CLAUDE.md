# Idea Collider — Handover

> **Direction change (28 Nov 2026): the project is now the Idea Space workspace.**
> Someone sets a prompt and up to 3 priorities, which become the axes of a 3D cube. People add ideas (title + details).
> Once there are 3 ideas, the AI places them, scaled to fill -10..10 on every axis; that scale is then fixed, so later
> ideas and iterations can land beyond the cube. Anyone can iterate on any idea; the AI decides which way the iteration
> pushes. Only an idea's author can edit it. Code: `shared/workspace.ts` (contract), `server/src/workspace/`,
> `client/workspace.html` + `client/src/workspace/`. The app opens on it at `/`. The original Collider game below still
> runs at `/screen.html` and `/phone.html`, but new work goes into the workspace.

Hackathon theme: **"Out of sync: build something around a mismatch, fix it, play with it, or make something that only works when the timing is off."**

Put this file in the root of the new project, ideally saved as `CLAUDE.md` so Claude Code reads it automatically. Everything below is the spec. If something isn't written here, it's out of scope.

This version is software only: a laptop, a big screen and phones. Hardware is parked for later (section 11).

---

## 1. Goal

**One line:** a brainstorming tool that keeps a group deliberately out of sync. Everyone thinks alone, then the machine smashes ideas from different people together.

**The problem:** in group brainstorms the loudest person speaks first and everyone builds on their idea. Groups brainstorming together produce fewer ideas than the same people working alone, an effect called "production blocking" (Diehl & Stroebe, 1987).

**The outcome:** a group leaves with ideas that no single person in it would have come up with.

**The theme rule that must always hold:**
- No one sees anyone else's ideas while writing.
- Two ideas from the same person are never collided.

**The demo succeeds if:**
- 20 phones can join within 60 seconds of the QR code appearing.
- A collision appears on screen within 300 ms of pressing COLLIDE.
- It runs for 30 minutes with no crash.
- It works with no internet connection, only a local network. The AI line is the only part that needs internet.

---

## 2. The pitch (30 seconds)

> "Every group brainstorm goes the same way. Someone speaks first, and everyone follows them. Research shows groups thinking together produce *fewer* ideas than people thinking alone. So we built a brainstorm that keeps everyone out of sync. You think alone, nobody sees anyone else's ideas, and the Collider smashes them together. The best idea in this room will belong to two people who never spoke to each other."

**Demo, 2 minutes:**

| Time | What happens |
|---|---|
| 0:00–0:30 | Give the pitch above while the QR code is on screen. |
| 0:30–1:00 | Judges join and write ideas for 30 seconds (a shortened demo timer) on "Make Week 5 less miserable". |
| 1:00–1:40 | Hit COLLIDE three times, and the room votes to keep or bin each collision. |
| 1:40–2:00 | Reveal the top collision and its two authors. Close on: "Neither of you had this idea. Together you did." |

---

## 3. How a session works

Every session goes through six phases in order:

`LOBBY → WRITE → COLLIDE → FINAL → REVEAL → DONE`

| Phase | Big screen | Phone | Rules |
|---|---|---|---|
| **LOBBY** | Challenge, QR code, joined count | Enter a nickname | Nickname 1–16 characters. No accounts. |
| **WRITE** | Giant idea count, countdown, a "thinking" pulse. **No idea text ever.** | Text box, plus your own ideas only | Default 90 s (host can set 30–180 s). An idea is at most 80 characters. At most 1 idea per 3 s per person. |
| **COLLIDE** | Two cards fly in and smash into a combined card, a live vote bar, and the kept wall growing at the side | Big KEEP and BIN buttons | Triggered by Space or the on-screen COLLIDE button. The vote window is 10 s. |
| **FINAL** | The top 3 kept collisions | Pick one of the three | 15 s vote. The top 3 are ranked by keep share. |
| **REVEAL** | The winning collision and the nicknames of its two authors | "Your idea made the final!" if it's yours | Authors are anonymous until this point. |
| **DONE** | QR code for the take-home page | Link to `/s/<sessionId>` | The page lists every kept collision. |

**Choosing what to collide**

1. Pick two ideas from **different authors**. Never pair the same two ideas twice, and prefer ideas that have appeared least.
2. In 20% of collisions, one side is a **wildcard**, from the deck or a cached random Wikipedia title.
3. Use a wildcard whenever there are fewer than 3 players or fewer than 6 ideas.
4. In 15% of collisions, one side is an ingredient from the **wall**, a collision kept by an earlier group.

**Voting:** a collision is kept if keeps make up at least 50% of the votes and there are at least 2 votes. With fewer than 2 voters, the host decides with K (keep) or X (bin).

**Moderation:** a profanity filter runs on every submitted idea. The host can bin any collision on screen instantly with X.

---

## 4. Features

**Must-have** (the demo dies without these)

1. Phones join by QR code and submit ideas that stay hidden during WRITE.
2. A collision engine following the rules above, triggered by Space or the COLLIDE button, with crash animation and sound on the big screen.
3. Live KEEP/BIN voting, the kept wall, and the final vote with the author reveal.

**Nice-to-have** (only once the must-haves have worked for an hour)

1. **AI pitch line:** a one-line pitch under each collision, written by Claude Opus 5.5 and prepared before COLLIDE is pressed. The full spec is in section 7.
2. **The wall carries over** between sessions: kept collisions are saved to disk and fed in as ingredients for later groups. Between sessions, the big screen cycles through them.

**Cut** (do not build): hardware of any kind, accounts or logins, a database server, editing ideas after submitting, chat, analytics, an admin web panel (use keyboard keys instead), and a native app.

**Host keys** (on the big-screen page)

| Key | Action |
|---|---|
| Space | Collide (same as the COLLIDE button) |
| N | Next phase |
| K / X | Keep / bin the current collision |
| F | Jump to FINAL |
| R | Reset the session |
| D | Demo mode: load 40 seeded ideas from 8 fake players |
| W | Wildcards on or off |
| M | Mute |

The screen has a single `triggerCollide()` function that both Space and the button call. A physical lever can call the same function later without anything else changing.

---

## 5. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One shared protocol file, fewer bugs at the joins between parts |
| Runtime | Node.js 20+ | |
| Server | Express (serves static files) + Socket.IO | Socket.IO reconnects phones automatically when their connection drops |
| Client | Vite + React, with two pages: `phone.html` and `screen.html` | One build, two separate interfaces |
| State | In memory on the server, which is the single source of truth. Timers run server-side using an `endsAt` timestamp. | No database to set up |
| Saved data | JSON files in `data/` (git-ignored): `wall.json`, `sessions/<id>.json` | Survives a restart |
| QR code | `qrcode` npm package, encoding the laptop's LAN address | |
| Sound | Howler.js | |
| Effects | CSS animations + `canvas-confetti` | |
| Profanity filter | `bad-words` npm package, plus a custom list | |
| Wildcards | A local `content/wildcards.json`, plus a startup script that caches 50 random Wikipedia titles into `data/wiki-cache.json` | No internet needed on the day |
| AI pitch line | `@anthropic-ai/sdk` on the server only, model **`claude-opus-5-5`** at effort `high` (section 7) | Prepared ahead of time, so the screen never waits for it. Never put the key in client code or git. |
| Tests | Vitest | |
| Network | Laptop and phones on a **phone hotspot or travel router** | Venue Wi-Fi often blocks phones from reaching each other |

**Folder structure** (each folder has one owner, shown in brackets)

```
idea-collider/
  CLAUDE.md               # this file
  package.json            # npm workspaces; scripts: dev, build, start, typecheck, test, fake-phones
  shared/protocol.ts      # [Agent 0] types + event names, the contract
  server/src/             # [Agent A] index.ts, session.ts, collider.ts, votes.ts, store.ts, wildcards.ts, ai.ts
  client/phone.html       # [Agent B]
  client/src/phone/       # [Agent B]
  client/screen.html      # [Agent C]
  client/src/screen/      # [Agent C]
  client/public/sounds/   # [Agent C]
  content/                # [Agent D] wildcards.json, challenges.json, seed-ideas.json
  scripts/                # [Agent D] fetch-wikipedia.ts  [Agent E] fake-phones.ts
  data/                   # created at runtime, git-ignored
```

---

## 6. The contract (`shared/protocol.ts`)

**Types**

```ts
type Phase = 'LOBBY' | 'WRITE' | 'COLLIDE' | 'FINAL' | 'REVEAL' | 'DONE';
type IdeaSource = 'player' | 'wildcard' | 'wikipedia' | 'wall';

interface Player { id: string; nickname: string; joinedAt: number }

interface Idea {
  id: string;
  text: string;
  authorId: string | null;  // null when it isn't a player's idea
  source: IdeaSource;
  createdAt: number;
}

interface Collision {
  id: string;
  a: Idea;
  b: Idea;
  aiLine?: string;
  keep: number;
  bin: number;
  kept?: boolean;
  createdAt: number;
}
```

**Events, phone → server**

- `phone:join {nickname}` → ack `{playerId, sessionId, phase}`
- `phone:idea {text}` → ack `{ok: true, ideaId}` or `{ok: false, error}`
- `phone:vote {collisionId, choice: 'keep' | 'bin'}`
- `phone:final {collisionId}`

**Events, screen → server**

- `screen:hello`
- `host:collide`, `host:next`, `host:keep`, `host:bin`, `host:final`, `host:reset`, `host:demo`, `host:wildcards {on}`
- `host:config {challenge?, writeSeconds?}`

**Events, server → clients**

- `state:screen` — `{phase, challenge, endsAt, playerCount, ideaCount, current?, wall, final?, joinUrl}`
- `state:phone` — `{phase, challenge, endsAt, myIdeas, current?, final?}`
  - **During WRITE, `state:phone` must never contain other players' ideas.**
- `collision {collision}` — triggers the crash animation
- `collision:line {collisionId, aiLine}` — the AI line, if it arrives after the collision
- `vote:update {collisionId, keep, bin}`
- `reveal {collision, authors: string[]}`

---

## 7. AI pitch line

**What it does:** under each collision, one line that turns the two ingredients into a concrete idea for the current challenge.

> Challenge "Make Week 5 less miserable", with "silent disco" + "laundry room" → **Laundry Rave:** book a 40-minute wash slot and dance with headphones while it spins.

**The screen never waits for the model**

- One collision is always "on deck". When WRITE ends, and again each time a collision is shown, the server picks the next pair and requests its line in the background.
- COLLIDE reveals the on-deck collision instantly. Its line is almost always ready, because each vote takes 10 s.
- If the line isn't ready yet, show the collision anyway and send the line with `collision:line` when it arrives.
- After 25 s, or on any error or refusal, the collision has no line. Never retry during a session.
- If an ingredient is binned or the session resets, drop the on-deck pair and pick a new one.

**Request settings** (`server/src/ai.ts`)

| Setting | Value | Why |
|---|---|---|
| Model | `claude-opus-5-5`, set as `AI_MODEL` in `.env` | Top quality for this task. Swap to `claude-fable-5-2` (Anthropic's most capable model, slower and pricier) by changing only this value. |
| Call | `client.beta.messages.create(...)` | The beta endpoint is needed for fallbacks. |
| Effort | `output_config: { effort: "high" }` | Opus 5.5 defaults to `medium`. A creative line is worth more thought. |
| Thinking | Leave the parameter out | Always on for this model. Sending `disabled` returns an error. |
| `max_tokens` | 8000 | Room for thinking plus one line |
| Fallbacks | `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"` | If the model declines, the API retries on a suitable model within the same call. |
| Refusal | If `stop_reason === "refusal"`, return null | Show the collision without a line. |
| Timeout | 25 s, `maxRetries: 0` | A late line is useless. |
| Credentials | `ANTHROPIC_API_KEY` in `.env`, or `ant auth login` | If no credential is found at startup, log it once and run without lines. |

**System prompt** (fixed text, so the prompt prefix stays the same on every call)

```
You write the one-line pitch shown under a "collision" on a big screen at a student hackathon.

You get a challenge and two ingredients that came from different people. Invent one concrete idea that genuinely uses both ingredients to answer the challenge, then pitch it.

Format: a name of one to three words, a colon, then one sentence. At most 18 words in total. Plain text only: no quotation marks, emoji or hashtags.

Make it specific enough that a student could picture doing it this week. Funny is good; nonsense is not. Keep it kind and safe for a public room, and never mock a person or group. If one ingredient can't be used, build the idea from the other ingredient and the challenge.

Examples:

Challenge: Make Week 5 less miserable
Ingredients: "silent disco" + "laundry room"
Laundry Rave: book a 40-minute wash slot and dance with headphones while it spins.

Challenge: Help people actually do the reading
Ingredients: "speed dating" + "the UL"
Book Speed Dating: three minutes per chapter, swap partners, leave knowing the gist of five.
```

**User message:** `Challenge: <challenge>` on the first line, then `Ingredients: "<a>" + "<b>"` on the second.

**Checking the reply:** take the text block, trim it, strip surrounding quotation marks and keep only the first line. Discard it (return null) if it's over 140 characters or fails the profanity filter.

**Cost:** roughly 1–3 cents per line, mostly thinking tokens. This is an estimate, so check real usage in the Console after the first session.

---

## 8. Failsafes

- **No internet needed for the core:** keep all fonts, sounds and the Wikipedia cache on the laptop. Without internet, collisions simply have no AI line.
- **Bring your own network:** a phone hotspot or travel router. The server prints its LAN address at startup, and the QR code uses it.
- **Demo mode (D):** loads seeded ideas if too few phones join.
- **`npm run fake-phones -- 30`:** simulates 30 phones joining, writing and voting, for load testing.
- **Backup video:** record a full session as soon as the must-haves work.

---

## 9. Build order and parallel agents

| Step | Agents | What happens |
|---|---|---|
| 1 | Agent 0, alone | Builds the project skeleton and `shared/protocol.ts`. Everything else depends on it. |
| 2 | Agents A–D, in parallel | Each owns only its folders. None edits `shared/protocol.ts`: if the contract needs to change, the agent stops and reports what's needed. |
| 3 | Agent E | Runs integration and testing, then fixes what fails. |

Paste each prompt below into its own Claude Code session in the project folder. Run every session on the strongest model you have (Claude Fable 5.2 or Claude Opus 5.5) at high effort.

**Paste these rules at the end of every agent prompt**, so each one gets it right first time:

```
Rules:
- Read CLAUDE.md fully and write a short plan before any code.
- Follow the spec exactly. Where it's silent, choose the simplest option and list it under "Decisions" in your report.
- No TODOs, placeholders or fake data outside demo mode. Finish every part you own.
- Before you finish, `npm run typecheck`, `npm run build` and `npm test` must pass, and you must check every "Done when" in your prompt yourself.
- End with a report: what you built, how you checked it, your decisions, and anything left unfinished.
```

### Agent 0 — Skeleton and contract

```
You set up the Idea Collider project. Create the folder structure in section 5 of
CLAUDE.md as an npm workspaces project in TypeScript (strict mode). Write
shared/protocol.ts exactly as section 6 specifies: types, event-name constants and
payload types for every event. Set up Vite + React with two pages, client/phone.html
and client/screen.html, and an Express + Socket.IO server that serves the built
client, answers GET /health, and prints its LAN address at startup. Add scripts: dev
(server and Vite together), build, start, typecheck, and test (Vitest, passing when
there are no tests yet). Add .gitignore (node_modules, data/, .env) and .env.example
with ANTHROPIC_API_KEY= and AI_MODEL=claude-opus-5-5. Don't build any features.
Done when: `npm run dev` serves both pages; a phone on the same network opens the
phone page and connects to the socket; typecheck, build and test all pass.
```

### Agent A — Server and game logic

```
You own server/src/ only. Implement the session state machine in section 3 of
CLAUDE.md with server-side timers using endsAt; join, idea and vote handling with the
limits in section 3; the collision engine with the exact selection rules; voting and
the final; the reveal; the profanity filter; and persistence to data/wall.json and
data/sessions/<id>.json. Build state:phone separately for each player and never
include other players' ideas during WRITE. Load wildcards from content/wildcards.json
and data/wiki-cache.json; either may be missing, so fall back to an empty list.
Implement ai.ts exactly as section 7 specifies, including the on-deck collision,
collision:line, the request settings, the system prompt and the reply checks. Write
Vitest tests for collider.ts (never the same author, never a repeated pair, the
wildcard and wall percentages), for the WRITE privacy rule, and for ai.ts reply
checking with the Anthropic client mocked.
Done when: all tests pass, and a full session runs from LOBBY to DONE driven only by
socket events.
```

### Agent B — Phone interface

```
You own client/phone.html and client/src/phone/ only. Build the phone screens for
every phase in section 3 of CLAUDE.md: nickname join; the write screen with text box,
character counter (80 max), your own ideas list and the countdown; KEEP/BIN voting
with large thumb-sized buttons; the final pick; the reveal message; and the take-home
page at /s/<sessionId>. Mobile-first, readable in bright light, no pinch-zooming
needed. Reconnect silently and restore state after a dropped connection. Use only the
events in shared/protocol.ts.
Done when: every phase looks right at 375 px wide on a real phone, and turning
Wi-Fi off and on mid-session puts you back where you were.
```

### Agent C — Big screen

```
You own client/screen.html, client/src/screen/ and client/public/sounds/ only. Build
the projector screen for every phase in section 3 of CLAUDE.md, designed to read from
5 metres away: huge type, high contrast, one thing at a time. LOBBY shows the
challenge, a large QR code of joinUrl and the joined count. WRITE shows only a giant
idea count, the countdown and a pulse. COLLIDE has two cards fly in from the sides
and crash with screen shake, a sound and confetti, then shows the combined card, the
AI line when present (fading in if it arrives later via collision:line), a live vote
bar, and the kept wall in a side column. Also build FINAL, REVEAL and DONE, and a
large on-screen COLLIDE button. Space and the button both call one triggerCollide()
function. Implement every host key in section 4. Use only the events in
shared/protocol.ts.
Done when: a full demo-mode session (press D) runs start to finish, and every state
is readable from across a room at 1920 × 1080.
```

### Agent D — Content and data

```
You own content/ and scripts/fetch-wikipedia.ts only. Write content/wildcards.json:
80 short, funny, concrete ingredients across objects, places, people, times and
Cambridge student life (for example "a punt", "your gran", "3am", "the UL"), each
under 30 characters. Write content/challenges.json: 10 relatable student challenges
(for example "Make Week 5 less miserable"). Write content/seed-ideas.json: 40 plausible
ideas from 8 fake players with nicknames, for demo mode. Write
scripts/fetch-wikipedia.ts to cache 50 random article titles from
https://en.wikipedia.org/api/rest_v1/page/random/summary into data/wiki-cache.json,
skipping titles over 40 characters or anything unsuitable for a public event. Keep
all content inclusive and safe.
Done when: all three JSON files parse and match the counts above, and the script
writes 50 titles.
```

### Agent E — Integration and testing (after A–D)

```
Write scripts/fake-phones.ts using socket.io-client: it simulates N players who join,
submit ideas at random during WRITE and vote during COLLIDE. Then test the success
criteria in section 1 of CLAUDE.md: 30 fake phones, a 30-minute soak test, collision
latency under 300 ms, and no idea text reaching other phones during WRITE. Also run a
full session in demo mode, a session where one phone drops off Wi-Fi, a session with
no internet (no AI lines, nothing breaks), and a server restart that keeps the wall.
Fix only what fails, keep changes small, and report anything that needs a contract
change instead of making it.
Done when: every check above passes, with the results in your report.
```

---

## 10. Open decisions

- How many people are on the team, how many hours are left, and who runs which agent session?
- Is judging on a stage or at walk-up tables? This decides how long WRITE lasts in the demo.
- Which challenge do we use for the live demo?
- For the AI line, Opus 5.5 (the default) or Fable 5.2? Generate lines for 10 collisions with each and compare them side by side.

---

## 11. Parked for later

These are not part of this build. If they come back, each one calls existing code and needs no other changes.

- **Physical lever:** an Arduino Uno with an arcade button, read through Chrome's Web Serial, calling `triggerCollide()`.
- **LED strip:** an ESP32 driving WS2812B LEDs, reacting to each phase.
