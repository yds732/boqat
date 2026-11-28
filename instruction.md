# Idea Collider: who does what

Repo: https://github.com/yds732/boqat (the full spec is in `CLAUDE.md`)

* [Name]: Agent A, server and game logic (`server/src/`). Push LOBBY and WRITE early so the rest of us can build on them.
* [Name]: Agent B, phone interface (`client/src/phone/`)
* [Name]: Agent C, big screen (`client/src/screen/`, `client/public/sounds/`)
* [Name]: Agent D, content (`content/`), then `scripts/fake-phones.ts` and Agent E's testing

To start: clone the repo, run `npm install`, copy `.env.example` to `.env`, then `npm run dev`. Open Claude in that folder and paste in your agent's prompt from section 9 of `CLAUDE.md`, plus the Rules block.

Rules: only touch your own folders. Don't edit `shared/protocol.ts` or `package.json`; ask in the chat first. Run `git pull --rebase` before every push.
