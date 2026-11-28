# Wrap-up: the end of an Idea Space session

**Why:** a brainstorm needs an ending. The group decides which ideas to keep, picks one final idea, and leaves with one master document they can keep working from.

**Approaches considered**
- **A (chosen):** a separate Wrap up page with its own folder, server module and contract file. Shared, live decisions; AI summary and next steps with a template fallback.
- B: an export button on the workspace page only. No keep/drop step and no AI, and it lives in someone else's file.
- C: A plus a group vote on the final idea. Roughly double the work.

**How it works**
- The Idea Space footer has a "Wrap up" link to `/wrapup.html`.
- Everyone votes each idea up or down, one vote per person (their Idea Space user id, or a random id saved in the browser). Net votes above 0 = kept, below 0 = dropped, 0 = tied or unvoted. Keane chose votes over manual Keep/Drop. Votes live only in the wrap-up and don't move ideas in the cube.
- Anyone can pick the Final idea (always counted as kept); a button offers the top-voted idea. Everyone sees the same votes live (Socket.IO namespace `/wrapup`).
- "Write the document" asks Claude (same model and SDK settings as the rest of the app, effort high, 120 s timeout, no retries) for JSON: a summary, 3-5 questions, 3-5 hints and 4-6 tasks fitted to the kind of challenge. The reply is checked for shape, length and profanity.
- With no API key, or on any failure or refusal, a template builds the same sections from the data: scores, strongest and weakest priority, lineage, kept and dropped ideas. Nothing breaks without internet.
- The document: prompt and priorities, summary, final idea in full (details, author, scores, votes, what it grew from, iterations on it), next steps, kept by vote, dropped by vote, not decided, contributors. Download as Markdown (`GET /api/wrapup.md`), copy Markdown, or print to PDF.
- Saved to `data/wrapup.json`. A new project (prompt change or reset) starts a fresh wrap-up; marks for deleted ideas are dropped.

**Where it lives** (so it doesn't clash with other areas)
- New: `shared/summary.ts`, `server/src/summary/`, `client/wrapup.html`, `client/src/wrapup/`.
- One-line hooks: `server/src/app.ts` (namespace + sync on workspace change), `server/src/index.ts` (writer from env, `/wrapup` redirect), `shared/package.json` (export), `client/vite.config.ts` (page input), `client/src/workspace/App.tsx` (footer link).
- No changes to `shared/protocol.ts` or `shared/workspace.ts`.
