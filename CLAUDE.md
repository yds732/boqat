# boqat

Camhack 2026 team project. The idea isn't decided yet; this is a general Next.js starter.
GitHub: https://github.com/yds732/boqat (public).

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
