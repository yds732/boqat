# Idea Collider

**A brainstorming tool that keeps a group deliberately out of sync.** Everyone thinks alone on their phone, nobody sees anyone else's ideas, and the Collider smashes ideas from different people together on the big screen.

Our Camhack 2026 project for the theme "Out of sync". In group brainstorms the loudest person speaks first and everyone follows them; groups thinking together produce fewer ideas than the same people thinking alone ("production blocking", Diehl & Stroebe, 1987). The Collider fixes that by keeping everyone apart until the ideas collide.

> **Status:** the project is now **Idea Space**: a prompt, up to three priorities as the axes of a 3D cube, and ideas the AI places in it. Open http://localhost:3000 after `npm run dev`. The original Collider game still runs at `/screen.html` and `/phone.html`. See the note at the top of [CLAUDE.md](CLAUDE.md).

The full spec is in **[CLAUDE.md](CLAUDE.md)** (the team handover). If it isn't written there, it's out of scope.

## Getting started

Needs Node.js 20 or newer.

```bash
npm install
cp .env.example .env
npm run dev
```

The server prints two addresses:

- **Big screen:** http://localhost:3000/screen.html, opened on the laptop and shown on the projector
- **Phones:** `http://<laptop LAN address>:3000/phone.html`. Phones must be on the same network as the laptop; use a phone hotspot or travel router, because venue Wi-Fi often blocks phones from reaching each other.

`ANTHROPIC_API_KEY` in `.env` is only needed for the AI pitch line. Everything else runs with no internet.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Server with Vite built in: one port serves both pages, with hot reload |
| `npm run build` | Builds the client into `client/dist` |
| `npm start` | Runs the server in production mode, serving `client/dist` |
| `npm run typecheck` | Type-checks every workspace |
| `npm test` | Runs the Vitest tests |
| `npm run fake-phones -- 30` | Simulates 30 phones (once Agent E has written it) |

Run `npm run typecheck`, `npm run build` and `npm test` before pushing.

## How a session works

`LOBBY → WRITE → COLLIDE → FINAL → REVEAL → DONE`

Phones join by QR code and write ideas alone. The host hits COLLIDE (Space) and two ideas from different people crash together on the big screen. The room votes KEEP or BIN, picks a final winner, and the two authors are revealed. Section 3 of [CLAUDE.md](CLAUDE.md) has the exact rules.

## Project structure

Each folder has one owner. The agent prompts for each owner are in section 9 of [CLAUDE.md](CLAUDE.md).

| Path | What goes there | Owner |
| --- | --- | --- |
| `shared/protocol.ts` | **The contract:** types and event names shared by the server, phones and screen. Don't change it without telling the team. | Agent 0 |
| `server/src/` | Express + Socket.IO server: session state machine, collision engine, votes, saving, wildcards, AI line | Agent A |
| `client/phone.html`, `client/src/phone/` | The phone interface | Agent B |
| `client/screen.html`, `client/src/screen/` | The big-screen interface | Agent C |
| `client/public/sounds/` | Sound effects for the big screen | Agent C |
| `content/` | `wildcards.json`, `challenges.json`, `seed-ideas.json` | Agent D |
| `scripts/` | `fetch-wikipedia.ts` (Agent D), `fake-phones.ts` (Agent E) | Agents D and E |
| `data/` | Created at runtime: the wall, saved sessions, the Wikipedia cache. Not in git. | — |

## Host keys (big screen)

| Key | Action |
| --- | --- |
| Space | Collide (same as the COLLIDE button) |
| N | Next phase |
| K / X | Keep / bin the current collision |
| F | Jump to FINAL |
| R | Reset the session |
| D | Demo mode: 40 seeded ideas from 8 fake players |
| W | Wildcards on or off |
| M | Mute |

## Team rules

- Pull before you start, then commit small and often, straight to `main`.
- Stay inside the folders you own.
- Never commit `.env` or anything in `data/`.

## Claude on GitHub

Mention `@claude` in an issue or pull request comment and Claude will respond (see `.github/workflows/claude.yml`).
