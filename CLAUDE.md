# boqat

Camhack 2026 team project: **The Stall**, a stalling machine for students that turns into a
three-second rule for supervisors. The plan lives in the team handover doc:
https://claude.ai/artifact/9TiEaB9PF3egMNtGvYJchA. See README.md for the folder layout.
GitHub: https://github.com/yds732/boqat (public).

- Must run with no internet: no Google fonts, CDNs or remote assets.
- Tunable numbers live in `src/game/config.ts`; script text lives in `src/content/script.json`.

@AGENTS.md

## Stack
- Next.js 16 (App Router) + React 19, TypeScript, Tailwind CSS 4
- Source lives in `src/` (`src/app/` for routes); `@/*` imports map to `src/*`
- Node.js and npm are installed per-user in `~/.local/bin`

## Commands
- Install: `npm install`
- Dev server: `npm run dev` (http://localhost:3000)
- Build: `npm run build`
- Lint: `npm run lint`
- Test: none yet

## Conventions
- Keep changes small and focused; commit often.
- Ask before adding new dependencies.
- Run `npm run build` and `npm run lint` before committing.
- Never commit `.env*` files; keep secrets in `.env.local`.
