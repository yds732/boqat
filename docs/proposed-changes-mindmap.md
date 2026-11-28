# Proposed changes: the Map stage (3D → Map → Wrap up)

_Status: proposal for review. Docs only, nothing built yet. Written 28 Nov 2026 from Keane's brief and mock-up._

## 1. Why

The 3D Idea Space is good at getting lots of ideas out and seeing how they relate to the priorities. It is not good at
turning them into one plan. Today the wrap-up jumps straight from a cloud of ideas to a document. We want a middle
stage where the group settles on one main idea and builds it out together, branch by branch, picking up the bits of
earlier ideas they liked, the questions they still have, and new ideas that only show up once the shape is clear. The
wrap-up document is then written from that map, not from the raw ideas.

**Success looks like:** a group goes 3D → Map → Wrap up in one session without being told how, and the final document
reads like their map: the main idea, its branches, the open questions, and where each piece came from.

**Goals**
- Three stages that feel like one product, each with a clear job: **Explore** (3D), **Organise** (Map), **Communicate** (Wrap up).
- A quick, readable 2D mind map with one main idea at the centre and branches and sub-branches around it.
- Provenance: every map card that came from a 3D idea can be traced back to it.
- The map is the source of truth for the wrap-up document.
- Works without AI (template fallbacks), like the rest of the app.

**Non-goals (for now)**
- Cross-links between branches (the map is a strict tree in v1).
- Writing map edits back into the 3D ideas.
- Elaborate styling, document templates, accounts.

**Anti-goals (a failure even if it technically works)**
- The AI's starter map feels final, so the group stops building. It is a draft to reshape.
- Every imported idea is forced into a branch. People decide the structure.
- Colour is the only signal for status.
- It breaks Lev's or Yiwen's in-progress work on the 3D space.

## 2. The workflow

```
 1. 3D — Explore                2. Map — Organise                3. Wrap up — Communicate
 ─────────────────              ─────────────────                ────────────────────────
 add ideas + details    ──▶     flatten animation        ──▶     document built from the map
 iterate, link ideas            AI starter map (or template)     review + edit sections
 vote ▲▼ on ideas               reshape: add, edit, move,        export Markdown / copy / PDF
 mark Keep / Maybe / Dim          merge, delete cards
 (votes suggest the mark)       "Map is ready"
```

1. Brainstorm in 3D: ideas, descriptions, iterations, arrow links (all already on main).
2. Vote ideas up or down. **Votes stay** (Keane's call) and **suggest** a mark: net above 0 → Keep, net 0 or no votes → Maybe,
   net below 0 → Dim. Anyone can override the suggestion with the Keep / Maybe / Dim buttons. An override sticks until
   someone clears it ("Use vote").
3. Press **Build map**. The Map page opens with the flatten animation (section 3.4).
4. The map starts from a suggested main idea and starter branches (section 6). The group reshapes it live.
5. Press **Map is ready** (anyone can, and can undo it). This only unlocks the "Write the document" button; editing stays open.
6. The wrap-up writes the document from the map. The group reviews and edits it, then exports.

Going back is always allowed. If someone adds a 3D idea after the map exists, it shows up in the Map's **Tray**
(section 3.2) as new, and is never inserted into the tree automatically.

## 3. UI

### 3.0 Mock-ups

Keane's mock-ups set the direction. They are references for layout and feel, not pixel specs.

**First pass: the three stages, dark.**

![Three stages: 3D Explore, 2D Organise, Wrap-up Communicate, dark theme](mockups/mindmap-stages-dark.png)

**Second pass: light and dark side by side.** This is the one to build from where the two differ.

![The 3D space, the map and the wrap-up, each in light and dark](mockups/mindmap-stages-light-dark.png)

What we take from them:
- **Stage navigation:** Explore, Organise and Wrap-up as the three items of a left rail (3D space, map) and a tab strip
  above the map canvas ("Explore · 3D", "Organise · 2D", "Wrap-up"). Section 3.1 follows this.
- **One accent:** green/mint for selected, Keep and the main idea. Other states are grey with labels. (The 3D page's
  current blue accent moves to green as part of the theme tokens.)
- **3D page:** a floating "Idea status" legend (Keep, Maybe, Dimmed), and a right inspector with description,
  connections, **Actions: Keep / Maybe / Dim**, and notes.
- **Map:** left panel with the project, idea status counts (Kept 12, Maybe 8, Dimmed 24), view switch (3D Space,
  2D Map), actions (Add idea, Import ideas, New project) and a dismissable tip ("Drag to rearrange ideas, or double-click
  to edit"). Centre card with a bulb icon; first-level branches as icon chips (Key Benefits, Target Audience,
  Implementation, Next Steps); leaves as plain pills. Bottom bar: zoom, fit, Auto-layout. Minimap bottom right.
- **Wrap-up:** a document page (Main Idea, Key Branches as bullets, then decisions and next steps) with an Export button.
- **Themes:** light is warm off-white with soft grey edges; dark is near-black slate with a faint green tint. Same layout in both.

### 3.1 Shared stage bar (all three pages)

Following the mock-ups: a left rail on every page with the logo, the three stages, the project, and the user and
settings at the bottom, plus a slim top bar with the project picker, search, a 3D/2D switch and Share.

```
 ┌───────────────┐
 │ ▲ Idea Space  │   [Week 5 ideas ▾]   [ Search ideas… ]          ( 3D | 2D )  [Share]
 │               │
 │ ⬡ Explore     │   ← current stage filled in green
 │ ⧉ Organise    │
 │ ▤ Wrap-up     │
 │               │
 │ Projects      │
 │  Week 5 ideas │
 │               │
 │ (KW)  ⚙  ☀/☾  │
 └───────────────┘
```

- The current stage is filled; the others are links. Organise is greyed (but clickable, with a hint) until there's at least one Keep.
- Icons plus labels, not colour alone.
- Search filters the current stage (ideas in 3D, cards on the map). "Share" copies the page's LAN link. Both are
  nice-to-haves after the core flow.
- The 3D/2D switch in the top bar means Explore/Organise, which is clearer than the 3D page's existing "2D" camera
  view; that camera view moves to the canvas controls.

### 3.2 Map page layout (`/map.html`)

Modelled on Keane's mock-ups (section 3.0): calm, restrained, in light or dark. The sketch below is the
first-pass layout; the second-pass mock-up moves the tray contents into the left panel's status counts and
"Import ideas" action, which is the version to build.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ stage bar                                                                                    │
├──────────┬──────────────────────────────────────────────────────────────┬────────────────────┤
│ TRAY     │                                                              │ INSPECTOR          │
│ ☑ Maybe  │        ┌ Adaptive paths                                      │ Modular Learning   │
│          │ ●──────┼ Interest-based          ┌ Group projects            │ Platform           │
│ ● Keep   │ Person-└ Learning styles  Collab-┼ Peer feedback             │ [title]            │
│  Laundry │ alisation ╲            ╱  oration└ Shared spaces             │ [description]      │
│  Rave    │            ╲ ┏━━━━━━━━━┓╱                                    │ [notes]            │
│ ◐ Maybe  │             ┃ MODULAR ┃                                     │ Type: Feature ▾    │
│  Book    │            ╱┃LEARNING ┃╲                                    │ Source ideas:      │
│  dating  │ Content  ╱  ┗━━━━━━━━━┛ ╲ Engagement ┬ Gamification         │  ↗ Laundry Rave    │
│ ○ Dim(3) │ Types ┬ Lessons            (?) How do we... └ Badges         │ Children (3)       │
│  hidden  │       └ Videos                                             │ [+ child] [merge]  │
│          │                                                            │ [delete]           │
│ + new    │  [−][+][fit][auto-layout][undo][redo]          ┌minimap┐   │                    │
│          │                                                └───────┘   │ [Map is ready]     │
└──────────┴──────────────────────────────────────────────────────────────┴────────────────────┘
```

- **Canvas:** dark charcoal/slate with a faint dot grid (the "plane" the cube flattens onto). Pan by dragging the
  background, zoom with the wheel or pinch, zoom-to-fit, minimap bottom right.
- **Centre card:** the main idea, larger and brighter, a thin accent outline, no heavy glow.
- **Main branches:** each gets one muted accent colour (from a fixed palette of about 6), used for its edge and a
  small icon chip. Sub-branch cards stay neutral; only their edge carries the branch colour.
- **Card type icons** (so meaning doesn't rely on colour): 💡 idea, ✦ feature, ? question, ✎ note. Types are a label,
  not a constraint: any card can be any type.
- **Tray (left):** every 3D idea not yet on the map, grouped by mark: Keep (mint dot + "Keep"), Maybe (subdued blue
  half dot + "Maybe", shown when the "include Maybe" toggle is on, which is the default off), Dim (collapsed count,
  "show" to expand). Drag an idea from the Tray onto any card to add it as a child. A "New" badge marks ideas added
  after the map was built.
- **Inspector (right):** the selected card's title, description, notes, type, source ideas (each a link that opens the
  3D page with that idea selected), children, and actions.
- **Toolbar:** zoom −/+, fit, auto-layout, undo, redo.

### 3.3 Map interactions

| Action | How |
|---|---|
| Add a child | Select a card and press **Tab**, or the **+** that appears on hover at the card's outer edge |
| Add a sibling | **Enter** on a selected card |
| Edit title | Double-click, or start typing on a selected card |
| Edit description, notes, type | Inspector |
| Move (re-parent) | Drag a card onto another card; its whole sub-branch comes with it. Can't drop onto its own descendant |
| Reposition by hand | Drag onto empty canvas: it keeps its parent and gets a pinned position |
| Merge | Select two cards (shift-click) → **Merge**: one card, titles joined, descriptions and notes concatenated, sources and children combined. Undo restores both |
| Delete | **Delete/Backspace** or the inspector. Children move up to the deleted card's parent. Source ideas go back to the Tray |
| Change the centre | Inspector on any first-level card → **Make main idea** (the old centre becomes a branch) |
| Import from 3D | Drag from the Tray, or "Add to map" on a Tray item (adds it under the selected card) |
| New card from scratch | Tab/Enter as above, or "+ new" in the Tray, which adds an unattached card under the centre |
| Auto-layout | Lays out the whole tree radially (below). Pinned cards are unpinned only when auto-layout is pressed |
| Undo / redo | **Cmd/Ctrl-Z**, **Shift-Cmd/Ctrl-Z**. Per person, covering their own last 50 actions |

**Layout:** a radial tree. First-level branches are spread round the centre, split left and right like the mock-up so
labels read outward; each sub-tree gets an angle range in proportion to its number of leaves. New cards are placed by
the layout unless someone has dragged them. Layout is computed on the client from the tree, so it never fights over the
network; only pinned positions are stored.

**Live editing:** every change is broadcast to everyone on the page, like the 3D space. Each person's selection shows
as a small coloured name tag on the card, so two people don't edit the same card by surprise. Last write wins per field.

### 3.4 The 3D → Map animation (3Blue1Brown-inspired)

Keane asked for something in the spirit of 3Blue1Brown's linear-transformation (matrices) videos: the space itself
moves, and you watch the points ride along with it.

About 2.5 seconds, skippable with a click or **Esc**, and reduced to a cross-fade when the browser asks for reduced motion:

1. **Hold (0.3 s):** the 3D cube appears on the Map page at the same angle, drawn the same way as the 3D page (hand-drawn
   canvas, no library), with grid lines on its faces and the kept ideas lit.
2. **Squash (1.0 s):** a smooth matrix interpolation from the cube's view to a top-down flat view: the depth axis
   shrinks to zero, so the cube's grid collapses into one flat grid, like a 3×3 matrix with a zero row being applied.
   The grid lines bend and slide continuously, never jump. Dim ideas fade out on the way.
3. **Travel (0.8 s):** the grid relaxes into the map's dot grid, and each kept idea's point eases along a curved path
   to its spot on the map, growing into its card. The main idea lands last, in the centre, and its edges draw outward
   to the branches.
4. **Settle (0.4 s):** labels fade in; the stage bar switches to "2 Map".

Small visual cues borrowed from the same style: thin bright basis arrows on the cube's axes that fold flat in step 2, a
calm easing (smoothstep), one accent colour for what matters and grey for everything else.

The animation plays the first time each person opens the map for a project, and from a "Replay" link in the toolbar.

### 3.5 Light and dark mode (all three pages)

Keane asked for both. One setting covers the whole product, so switching stage never flips the theme.

- **Mock-up:** the second image in section 3.0 shows every stage in both themes.
- **Default:** follow the system setting (`prefers-color-scheme`). A sun/moon toggle in the stage bar overrides it
  (System → Light → Dark), sitting next to settings at the bottom of the left rail, remembered per browser in `localStorage` and wrapped in try/catch so it never breaks the page.
- **One set of colour tokens** in `client/src/common/theme.css`, defined on `:root` for dark (the current look) and
  redefined under `[data-theme="light"]` and the light system preference. Pages use only the tokens.
- **Dark:** today's charcoal/slate (`--bg #0a0c0f`, panels a step lighter), mint for Keep, subdued blue for Maybe.
- **Light:** warm off-white paper (`#f7f7f4`), slate ink (`#1b1f24`), panels white with a hairline border. Accents are
  the same hues, darkened until text and edges pass WCAG AA contrast (4.5:1 for text, 3:1 for edges and icons).
  Branch colours come in a light and a dark set picked together, so a branch is recognisably "the same green" in both.
- **Canvases** (3D space, map, transition): they can't use CSS directly, so they read the tokens once per theme change
  with `getComputedStyle` and redraw. The 3D page already draws from a small `COLORS` table, so its hook is to fill that
  table from the tokens instead of fixed values.
- **The animation in light mode:** the same motion as dark; the grid becomes slate on paper, like 3Blue1Brown's
  occasional light scenes. No glow in either mode.
- **Exported document:** Markdown has no theme. Print/PDF always uses the light palette.
- **Switching** is instant (no transition), and applies live without a reload.

## 4. Data model

New contract file `shared/mindmap.ts`, Socket.IO namespace `/mindmap`. It reads the workspace but never changes it,
the same rule the wrap-up follows.

```ts
export type Mark = "keep" | "maybe" | "dim";
export type CardKind = "idea" | "feature" | "question" | "note";

/** One idea's mark. The vote suggests it; a person can override it. */
export interface IdeaMark {
  suggested: Mark;          // from net votes: >0 keep, 0 maybe, <0 dim
  override: Mark | null;    // set by the Keep/Maybe/Dim buttons; null = follow the vote
}

export interface MapCard {
  id: string;
  title: string;            // max 60, like a 3D idea
  description: string;      // max 400
  notes: string;            // max 1000
  kind: CardKind;
  parentId: string | null;  // null only for the centre card
  order: number;            // position among its siblings
  /** The 3D ideas this card came from: one when imported, several after a merge, none when made on the map. */
  sourceIds: string[];
  /** Set when someone drags it to a spot by hand; null = placed by the layout. */
  pinned: [number, number] | null;
  createdBy: string;        // user id
  updatedAt: number;
}

export interface MindMapState {
  workspace: WorkspaceState;        // the 3D project, read-only here
  votes: Votes;                     // moved from shared/summary.ts (same shape)
  marks: Record<string, IdeaMark>;  // by 3D idea id
  cards: MapCard[];                 // empty until "Build map"
  centreId: string | null;
  ready: boolean;                   // "Map is ready" pressed
  building: boolean;                // the starter map is being made
  starterBy: "ai" | "template" | null;
}
```

**Client → server events** (all with `{ok} | {ok:false, error}` acks): `mm:vote`, `mm:mark {ideaId, mark | null}`,
`mm:build`, `mm:add {parentId, title, kind, sourceIds?}`, `mm:edit {cardId, title?, description?, notes?, kind?}`,
`mm:move {cardId, parentId, order}`, `mm:pin {cardId, pinned}`, `mm:merge {cardIds}`, `mm:delete {cardId}`,
`mm:centre {cardId}`, `mm:ready {ready}`, `mm:select {cardId | null}` (presence only, not saved).
**Server → client:** `mm:state`, `mm:presence`.

Undo/redo is on the client: each action records its inverse event, and undo sends it.

**Saved to** `data/mindmap.json` (votes, marks, cards, centre, ready). A new project in the 3D space (prompt change or
reset) starts a fresh map, the same rule the wrap-up uses. If a 3D idea is deleted, cards keep their text and drop that
source id.

**Votes move:** `votes` and `tally()` move from the wrap-up into `shared/mindmap.ts`, because voting now happens before
the map. The wrap-up page stops showing votes and reads the map instead (section 7).

## 5. How 3D ideas become map cards

- **What enters:** Keep ideas by default; Maybe when the toggle is on. Dim never, unless dragged in from the Tray.
- **Imported card:** title and details copied from the idea (details → description), `kind: "idea"`, `sourceIds: [ideaId]`.
  Later edits to the 3D idea don't overwrite the card; the inspector shows "Source changed since import" with a
  "Pull changes" button.
- **Arrow links → structure (template starter):** if a kept idea was inspired by another kept idea, it goes under it.
  An idea with several kept parents goes under the one with the most votes (strict tree).
- **Iterations** are just ideas with parents, so they follow the rule above.
- The same 3D idea can be on the map once. Merging two cards keeps both source ids.

## 6. AI's role

Same SDK setup as the rest of the app: server only, `AI_MODEL` from `.env` (`claude-opus-5-5`), `client.beta.messages.create`
with fallbacks, effort high, `maxRetries: 0`, a fixed system prompt, JSON reply checked for shape, length and profanity.
If there's no key, or anything fails or is refused, the template is used and nothing breaks.

| Moment | AI does | Without AI (template) |
|---|---|---|
| **Build map** | Suggests the main idea (one of the kept ideas, or a merged title) and a starter tree of 3 to 6 branches built from the kept ideas, with up to 2 feature cards per branch lifted from details it liked (each with `sourceIds`) and up to 3 question cards overall. Timeout 60 s; a "building the map" state shows meanwhile, under the animation | Centre = the Keep with the most net votes (ties: most links, then oldest). Branches from arrow links (section 5). The rest hang directly off the centre |
| **On demand, per card** | "Suggest children": 3 short candidate cards (features or questions) shown as ghost cards the group accepts or dismisses one by one. Never added automatically | Button hidden |
| **Wrap-up** | Writes the summary, questions, hints and tasks from the map (section 7) | The existing template, walking the map |

The AI never deletes or moves cards, and its suggestions are always things the group accepts.

## 7. What the wrap-up takes from the map

The wrap-up stays on its own page and keeps its export options. Changes:

- **Final idea = the map's centre card.** The final-idea picker goes away.
- **Votes move out** to the 3D/Map stage (section 4). Kept/dropped lists come from the marks.
- **Unlocked by "Map is ready".** Before that, the page shows "Finish the map first" with a link.
- **Document structure follows the map:**
  1. Title (the prompt), date, contributors, priorities.
  2. **Summary** (AI or template).
  3. **Main idea:** centre card's title, description, notes, and source ideas with authors and scores.
  4. **Key branches:** one section per first-level card, in map order; its sub-cards as nested bullets with type
     icons; source ideas credited inline ("from *Laundry Rave*, Sam").
  5. **Open questions:** every question card, grouped by branch, plus AI-suggested ones marked as such.
  6. **Decisions:** what was kept, maybe, and dimmed, with vote tallies and whether a mark was overridden.
  7. **Next steps:** tasks and hints (AI or template), one or more per branch.
- **Review and edit before export:** each section is editable on the page. Edits are saved with the document and kept
  until "Rewrite" is pressed, which warns that edits will be replaced.

## 8. Where the code goes (keeps clear of teammates' areas)

**New, owned by this work**
- `shared/mindmap.ts`: the contract above.
- `server/src/mindmap/`: `mindmap.ts` (state, marks, tree rules), `starter.ts` (AI + template starter), `sockets.ts`, tests.
- `client/map.html`, `client/src/mindmap/`: page, canvas, layout, inspector, tray, transition animation.
- `client/src/common/StageBar.tsx`: the shared left rail and top bar, with the theme toggle.
- `client/src/common/theme.css` and `client/src/common/theme.ts`: colour tokens for light and dark, and the toggle logic.

**Changed on the wrap-up branch (ours)**
- `shared/summary.ts`, `server/src/summary/`, `client/src/wrapup/`: read the map; drop votes and the final-idea picker; editable sections.

**Small hooks in shared files** (one or two lines each, like the wrap-up's)
- `server/src/app.ts` (namespace, sync on workspace change), `server/src/index.ts` (`/map` redirect), `client/vite.config.ts` (page input), `shared/package.json` (export).

**Teammates' 3D files** (`client/src/workspace/`, `server/src/workspace/`, `shared/workspace.ts`)
- Only: the stage bar at the top, importing `theme.css` and filling the canvas `COLORS` table from it (the 3D page's own CSS
  variables are renamed to or pointed at the shared tokens), Keep/Maybe/Dim buttons and vote arrows in the idea panel, a status dot on each point, a
  "Build map" button. These read and write through the `/mindmap` namespace, so `shared/workspace.ts` and the workspace
  server don't change. Ship these as one small separate PR and give Lev and Yiwen a heads-up first.

**Before any of this:** the wrap-up branch is behind main. Main changed `parentId` to `parentIds` (several parents)
and added links and hand-placed positions. Rebase or merge main into `wrapup-document` and fix `lineage()` and the
writer to use `parentIds` first.

## 9. Suggested build order (first version)

1. Catch the wrap-up branch up with main.
2. `shared/mindmap.ts` + server module: votes, marks, cards, tree rules, template starter, save/restore. Tests.
3. Map page: canvas, radial layout, cards, inspector, tray, add/edit/move/merge/delete, undo/redo, live updates.
4. 3D hooks PR: stage bar, Keep/Maybe/Dim, votes, Build map.
5. Wrap-up reads the map; editable sections.
6. AI starter map and "Suggest children".
7. Light and dark mode: tokens first (step 3 already uses them), then the light palette and the toggle.
8. The flatten animation and the minimap (polish last, so the workflow works first).

## 10. Approaches considered

- **A. Separate Map page with its own module (chosen).** Matches how the wrap-up was built, and keeps the 3D files to a
  few hooks while Lev and Yiwen are still changing them. The transition is a page change, which the animation covers.
- **B. Map as a mode inside the 3D page** (one toggle, as in the mock-up). Slightly smoother, but means rewriting
  `App.tsx` and `Space.tsx` mid-hackathon while others are in them, so merge conflicts are close to certain.
- **C. An outline/list instead of a canvas map.** Much cheaper, but not what was asked for: the point is seeing the
  shape of the idea at a glance.

## 11. Decisions so far

From Keane:
- Three stages: 3D (explore) → Map (organise) → Wrap up (communicate). The document comes after the map.
- Branch cards can be anything: features lifted from earlier ideas, questions, new ideas.
- The AI may hand over a starter map, which the group reshapes.
- Votes stay, and they suggest Keep / Maybe / Dim, which anyone can override.
- Visual direction from the mock-ups in section 3.0 (images in `docs/mockups/`); transition inspired by 3Blue1Brown's matrix videos.
- Light and dark mode across all three pages.

Proposed by Claude (correct any of these):
- Keep enters by default, Maybe by toggle, Dim never by default.
- Strict tree in v1; cross-links later.
- Map edits don't write back to 3D ideas; cards keep a link to their source.
- Real-time collaboration, last write wins per field, presence tags.
- The new stage is called **Map** in the UI, because the 3D page already has its own "2D" view.
- Final idea = the map's centre. "Map is ready" gates the document but doesn't lock the map.
- Votes move from the wrap-up page to the 3D page.
- Theme follows the system by default, with a toggle in the stage bar; print is always light.

## 12. Open questions

1. **Who presses "Build map" and "Map is ready"?** Proposed: anyone, with undo. Would the team rather have one host?
2. **Rebuild:** if the map exists and someone presses "Build map" again, replace it or only add new Keeps to the Tray? Proposed: Tray only, with a separate "Start the map again" that asks first.
3. **Votes on the Map page too?** Proposed: no, votes belong to the 3D stage; the map is about structure.
4. **Mobile:** the 3D page is laptop-first. Is the map laptop-only for the demo? Proposed: yes, readable but not editable on a phone.
5. **The demo:** which sample brainstorm do we show the flatten animation on? It should have at least 8 Keeps and a few links so the map looks full.
6. **The 3D hooks PR:** who on the team reviews changes to the workspace files (Lev, Yiwen)?
