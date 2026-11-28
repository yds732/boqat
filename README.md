# The Stall

**A stalling machine for students that turns into a three-second rule for supervisors.**

Our Camhack 2026 project, built for the "Out of Sync" theme.

Priya knows the answer in supervisions, but she needs about four seconds to find it in English, and she only ever gets one. The Stall is a button hidden in a hardback book: you press it to play a stall line ("That's a really good question…") and buy thinking time. You have to stall off the beat, though, because the supervisor catches a steady rhythm.

Then the machine flips into **Supervisor mode**. A light on the table glows for three seconds after every question, and the screen shows how long the supervisor actually waited. Research on classroom "wait time" found that teachers usually wait about one second for an answer, and that waiting three gets better answers.

The full plan (rules, script, roles, timeline and demo) is in the **[team handover doc](https://claude.ai/artifact/9TiEaB9PF3egMNtGvYJchA)**. If a number or rule changes, update the doc as well as the code.

> **Status:** skeleton only. The folders and placeholder files are in place, and nothing is built yet.

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:3000 in **Chrome**, which is the browser that supports Web Serial, the feature that talks to the Arduino. Before committing, run:

```bash
npm run build
npm run lint
```

The demo has to run with **no internet**, so keep every font, sound and image in the repo and never load anything from the web.

## How it fits together

```
Arcade button ──► Arduino Uno ──USB (Web Serial)──► Chrome page on the laptop ──► speaker in the cardboard supervisor
                      ▲                                   │
Wait Light (LED) ◄────┘◄──────────────────────────────────┘
                                                          ▲
                                     laptop microphone ───┘  (Supervisor mode: loudness only)
```

The space bar always does exactly what the button does, so the game still runs if the hardware fails.

## Project structure

| Path | What goes there | Owner |
| --- | --- | --- |
| `src/app/` | The Next.js page that loads the game | Game lead |
| `src/components/` | What's on screen: thinking clock, patience bar, teacups, subtitle, full-screen states, Supervisor mode | Game lead |
| `src/game/config.ts` | **Every tunable number** (round targets, patience, rhythm tolerance and so on), with the doc's starting values | Everyone |
| `src/game/` | Game rules (`engine.ts`) and Supervisor mode timing (`supervisor.ts`), with no drawing or sound | Game lead |
| `src/input/` | Arduino over Web Serial, hidden demo keys, microphone loudness | Game lead |
| `src/audio/` | Playing the recorded lines and sound effects | Game lead |
| `src/content/script.json` | **All questions, stall lines, supervisor lines and question cards.** Edit the words here without touching the code | Writer |
| `public/audio/voice/` | Recorded lines, named to match `script.json` | Writer and voice lead |
| `public/audio/sfx/` | Sound effects: tick, cough, pen click, sip, clink, applause and the rest | Writer and voice lead |
| `public/fonts/` | Local font files, if we use any | Game lead |
| `hardware/` | Arduino sketch, wiring notes, and the serial characters the Uno and laptop send each other | Hardware lead |
| `docs/` | Research source, poster, our demo script, playtest notes | Story and demo lead |

## Hidden demo keys

| Key | Does |
| --- | --- |
| Space | Same as the button |
| R | Reset to round 1 |
| N | Skip to the next round |
| W | Switch to Supervisor mode |
| T | Supervisor mode: mark "judge spoke" by hand |
| M | Mercy: refill all three teacups |

## Team rules

- Commit small and often, straight to `main`, and pull before you start working.
- Ask the team before adding a new dependency.
- Never commit `.env*` files or the backup video.
- Don't change code in the last 15% of the time unless something crashes.

## Claude on GitHub

Mention `@claude` in an issue or pull request comment and Claude will respond (see `.github/workflows/claude.yml`).
