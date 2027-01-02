# Rootline app: shell, tree explorer, sources — implementation plan

> **Historical (marked 2027-01-01, Story 35.18).** This was the implementation plan of 2026-12-18. It was built in
> Epics 18, 31 and 32 (shell, tree explorer v4, sources library, then the Rootline 2.0 consistency pass) and has
> drifted since: some names below no longer exist (for example `GlobalSearchBar`, replaced by the shell's
> `ShellSearch`, and `AppShell`, replaced by `RootlineShell`), and "exists" / "new" describe the code of that day.
> Read it as history. What governs screens now: `docs/ui/ui-rules.md`, `docs/ui/patterns.md` and the code in
> `packages/web/src/shell/`, `features/tree/` and `features/source/`.

Status (original): **draft for review** (2026-12-18). Nothing below is built yet except where marked *exists*.

References in this folder: `APP_SHELL.md` + `AppShell.jsx` + `shell.css`; `TREE_VIEW_V4_SPEC.md` +
`TreeExplorer-v4.jsx` + `tree-v4.css`; `SOURCES_SPEC.md` + `SourceLibrary.jsx` + `sources.css`.
The prototypes are behavior references; where a spec and a prototype disagree, the spec wins. Where your brief
and a spec disagree (routing), the brief wins.

---

## 0. How the app is built today

| Area | Today |
|---|---|
| Web | React 19 + Vite 8, React Router 7 (`createBrowserRouter`, data router), TanStack Query 5 for server state, zustand for a few UI stores, MUI 9 (themed from the Rootline tokens) for most existing pages |
| Design tokens | `design/colors_and_type.css` imported once in `main.tsx` through the `@rootline/css` Vite alias; Material Symbols + fonts from `index.html`. The tree explorer already uses the kit's plain-CSS classes (`tree-v4.css` aliased from `design/`, `.btn`/`.ib`/`.toast` copied scoped in `tree-v4-kit.css`) |
| Server | Fastify 5 + an MCP server sharing `@ancestry-manager/core` |
| Storage | **Canonical store = Markdown files with YAML frontmatter in a git repo**, one file per entity, every write one commit (`withTransaction`). **SQLite is a derived index** (entities, tags, backlinks, FTS5, staged writes), updated incrementally on write. Schema in JSON Schema 2020-12 (`packages/schema`) |
| People / relationships | `person` entities; relationships are person-to-person edges in `relations[]` (parent, child, spouse, partner, sibling, guardian…), each with surety, evidence refs, reasoning and (*exists*, Epic 18) optional `pedigree: birth\\|adoptive\\|candidate` |
| Sources / media | `source` entities (656 in your archive, mostly GEDCOM citations) with embedded `evidence[]` and image `regions[]`; `attachment` entities (AT-) for files; `artifact` entities |
| Layout | `AppShell.tsx`: MUI AppBar (title + `GlobalSearchBar` → `/search`), left Drawer (Dashboard, People, Tree, Sources, Artifacts, Inbox, Review queue + Smart Group and Category sidebars). `/tree` currently sits outside it, full-window |
| Tree explorer | *Exists* (Epic 18, branch `chore/dependency-upgrades`): v4 port, `POST /api/tree_neighborhood` deriving unions/links, saved views as `saved_view` entities in the data repo, pedigree setter in the relationship editor |

---

## 1. Shell → router

One layout route, `RootlineShell`, replaces today's MUI `AppShell`. It renders the 60 px header (logo, tree
switcher stub, five tabs, global search, share/notifications/user) and the body.

```
/                                  → redirect /tree
/tree                              Tree, centered on the home person (or ?view=)
/tree/:personId                    Tree centered on that person
/tree/views/:viewId                Tree with a saved view open
/sources                           Sources: library, first register
/sources/search?q=&variants=0|1    Sources: search results
/sources/questions/:questionId     Sources: research question page
/sources/import                    Sources: register importer
/sources/:collectionId             Sources: a register (first scan)
/sources/:collectionId/scans/:n    Sources: a register at scan n
/sources/records/:sourceId         an existing Source record (today's /sources/:id), inside the Sources tab
/timeline  /places  /collaborators placeholder pages ("not built yet")
/places/:id                        existing place page, under the Places tab
```

- **Screens keep their state across tabs:** Tree and Sources are not rendered through `<Outlet>`. The shell
  mounts each one the first time its section is visited and then only hides it (`hidden`), exactly like the
  prototype, while the URL stays the source of truth: each screen reads its params from the location and
  pushes its own URL changes (`navigate(…, { replace: true })` for scan stepping, so the back button isn't
  flooded). Every other route renders in the shell's `<Outlet>`.
- **Requests between screens** use URLs, not props: a global-search pick navigates to `/tree/:personId`;
  "Search source readings" navigates to `/sources/search?q=…`. Tree turns a new `:personId` into its existing
  "jump" (center if on screen, otherwise start from them), which is the spec's `jumpRequest` contract.
- **Keyboard:** the tabs are an ARIA tablist with roving tabindex; ← → move and activate; ⌘K / Ctrl+K focuses
  search from anywhere (ignored while a dialog is open).
- **The tab for a route** is derived from the path (`/people/*` → Tree, `/sources/*` and `/artifacts/*` →
  Sources, `/places/*` → Places, other existing pages → no tab selected).

### Existing layout pieces

| Piece | Fate |
|---|---|
| `AppShell.tsx` (MUI AppBar + Drawer) | **Removed**, replaced by `RootlineShell` |
| `GlobalSearchBar` (`/search` FTS page) | **Replaced** by the shell's global search; `/search` stays reachable as the full-results page |
| Drawer nav: Dashboard | **Removed**; `/` redirects to `/tree` |
| Drawer nav: People, Artifacts, Inbox, Review queue | Pages **kept** inside the shell. Reached from: People → person links everywhere and Tree's quick view; Artifacts → Sources library ("Objects" group); Inbox + Review queue → the header's notifications button (badge = items awaiting review) — **see Q2** |
| `SmartGroupSidebar`, `CategorySidebar` | **Removed** from the app frame (spec: no app-wide sidebar). Smart groups and categories stay as pages, linked from the user menu — **see Q2** |
| `/tree` outside the frame, explorer's own brand/search bar | Explorer gets `embedded` mode: no brand or search, 52 px toolbar (`.x4-shell.is-embedded`), fills the shell body |
| MUI theme | Kept for the existing pages; the shell and the two screens use the kit CSS. No new colors or fonts |

---

## 2. Data model

All new records follow the house rules: plain-text entity files in the data repo, ULID ids with a type prefix,
JSON Schema, one git commit per user action, SQLite tables derived from the files.

### 2.1 Tree (mostly *exists*)

- **Saved views:** `saved_view` entity (`TV-`), *exists*. No change.
- **Unions / links / candidate parents:** *exists* as a derived model. The store keeps person-to-person
  relations; the server derives unions (a child's parents, paired by spouse/partner edges) and links (kind
  from the relation's `pedigree`, note from its `reasoning`). No Union entity.
- **New:** a reading can be attached as evidence **against** a candidate parent set (`SOURCES_SPEC` §2,
  stance `against`). It is stored on the reading's link as `{ person, stance: 'against', parent_link }`, where
  `parent_link` is the derived link id (`<child>><union>`), which is stable while the set's members are the
  same. The tree's quick view lists those readings under the parent set's note.

### 2.2 Sources (new)

| Spec record | Stored as |
|---|---|
| `Archive { name, short, city }` | **new entity `archive`** (`AV-`), `archives/AV-….md`; folder handle is *not* stored (it lives in the browser, see §2.3) |
| `Collection { fonds, unit, title, …, online, viewed, folder, … }` | **new entity `collection`** (`CL-`), `collections/CL-….md`: provenance in frontmatter, plus `storage: local \\| uploaded` and `scans[]` |
| `Scan { n, file, pages[], status, section }` | embedded in `collection.scans[]` (838 scans ≈ 60 KB of YAML; git diffs stay line-level) |
| `IndexBlock { page, dates, raw }` | embedded in `scans[].blocks[]` |
| `Reading { text, uncertain, near }` | embedded in `blocks[].readings[]` with a stable id (`RD-…`); `uncertain` is derived from a `?` in the text, not stored |
| `Edit { reading, text }` | on the reading: `text` (current) + `original_text` (kept; "Restore original" clears it) |
| `Link { reading, person, stance, note }` | on the reading: `links[] { person_id, stance: match\\|mention\\|against, note, parent_link? }`; plus a backlink row so the person page shows "readings linked here" |
| Added reading (scan read but not indexed) | a block with `kind: added` on that scan |
| `Question { label, project, target, variants[], conclusion }` | **new entity `research_question`** (`RQ-`), `research-questions/RQ-….md`; `target` = person id; conclusion in the body |
| `Coverage { question, scan, result, notes[] }` | embedded in the question: `coverage[] { collection, scans: "140,146-154", result: none\\|near\\|withdrawn\\|unavailable\\|blank, notes[] }` (ranges keep it compact). `found` is never stored: it is derived from `match` links |
| `RuledOut { question, scan, text }` | embedded in the question: `ruled_out[] { collection, scan, text, withdrawn: bool }` |

Status rule (spec §3) computed in one shared function: found (match link) > unavailable > blank > unread (no
coverage) > withdrawn > near > none. Coverage is per question, so a scan can be "none" for Rosenmeyer and
"unread" for Haussmann.

### 2.3 Scan images stay local

- `collection.storage = 'local'` (default): images are never uploaded. The viewer asks for the register's
  folder with the **File System Access API** (`showDirectoryPicker`), keeps the handle **per archive in
  IndexedDB** (handles can't leave the browser), and re-asks for permission when needed. Fallback where the API
  is missing (Firefox, Safari): an `<input webkitdirectory>` picker, held in memory for the session.
- Files are matched by name (`scan.file`); a missing file shows where it should be plus the online viewer link.
- `uploaded` mode is modelled (a flag) but not built in this round.

### 2.4 Derived SQLite tables (rebuildable)

- `readings_idx(reading_id, collection_id, scan_n, block_page, block_dates, text, norm_text)` + an FTS5
  **trigram** table over `norm_text` (SQLite 3.54 has the trigram tokenizer) for fast substring matching.
- `person_names_idx(person_id, display_name, norm_name, birth_year, birth_place, norm_place)` for the global
  search.
- `question_variants_idx(question_id, norm_variant)` so a search can surface the matching question card.
- These are new tables, so on startup the server backfills them once when they are empty (it never rebuilds
  the whole index on startup today).

---

## 3. API

All new routes are HTTP-only at first (MCP tools can follow).

| Endpoint | Purpose |
|---|---|
| `GET /api/global_search?q=` | Up to 5 people (name, birth year, birth place) with spelling-variant normalization; also `readings: <count>` for the "Search source readings for …" option |
| `GET /api/archives` | archives with their collections (summary: title, kind, years, reference, scan count, coverage counts for the active question) |
| `GET /api/collections/:id` | full register: provenance, scans, blocks, readings, links |
| `POST /api/collections/:id/scans/:n/readings` | add a reading (an "added" block) |
| `PATCH /api/readings/:id` | edit text (`original_text` kept) or `{ restore: true }` |
| `PUT /api/readings/:id/links` / `DELETE …/links/:personId` | link to a person as match / mention / against (+ `parent_link`) |
| `GET /api/questions`, `GET /api/questions/:id` | question list with totals; question page data (coverage per register, linked readings, ruled-out list, withdrawn first) |
| `PATCH /api/questions/:id` | conclusion, variants, coverage and ruled-out edits |
| `GET /api/readings/search?q=&variants=1` | results grouped by register; matches the index blocks' dates for years; returns the matching question card |
| `POST /api/import/register/preview` | the importer's text files + image filenames (no images) → parsed preview + unparsed lines |
| `POST /api/import/register/commit` | writes archive / collection / question records from an accepted preview |
| *exists* `POST /api/tree_neighborhood`, `/api/saved_views` | unchanged |

"Create person" from the link dialog uses the existing `create_person` route (direct-execute for the human UI).

### Global search runs on the server

- **People:** `person_names_idx` (normalized display name + birth year + place), not the client, because the
  whole tree is never loaded in the browser.
- **Readings:** `readings_idx` + trigram FTS, with the commentary stripping from spec §5 ("(checked: not
  Rosenmeyer)", "- not relevant", "None R.") applied before normalization.
- **One normalizer**, in `@ancestry-manager/core` (`normalizeSpelling()`), implementing spec §5 exactly
  (ß→ss; ä/ö/ü, ae/oe/ue → a/o/u; ey/ei/ej/ay/ai/aj/eij/eu → ei; y→i, ph→f, th→t, dt→t, ck→k, tz→z, c before
  a/o/u → k, w→v; collapse doubles; drop h after a vowel before a consonant). Daitch–Mokotoff is left for later,
  as the spec suggests.

---

## 4. Build order (each step its own commit, tested, with a "what to check" note)

1. **Shell**
   - 1a `RootlineShell` + `shell.css` (tokens only), routes above, persistent Tree/Sources mounting, tab
     keyboard, ⌘K, placeholder pages, MUI `AppShell` removed, existing pages rendered inside the shell,
     `/` → `/tree`.
   - 1b `normalizeSpelling()` in core (+ tests), `person_names_idx` + backfill, `GET /api/global_search`, the
     search box (people → `/tree/:personId`, "Search source readings" → `/sources/search?q=`, which shows a
     placeholder until step 3).
2. **Tree in the shell**: `embedded` mode, `/tree/:personId` and `/tree/views/:viewId`, jump on param change,
   52 px toolbar, saved views stay in the database (*exists*). Layout tests for the spec's couple and overlap
   cases are partly there (28 tests); add the remaining ones: third partner, cousin marriage (one card, extra
   line), expand-without-moving for each reveal direction, no two families on one rail.
3. **Sources**
   - 3a schemas + core types for `archive`, `collection`, `research_question`; derived tables; tests.
   - 3b API (read + edit + link + search) with tests, including variant-spelling search.
   - 3c library + register header + scan strip + coverage bars (`sources.css`, with its two hard-coded
     colors mapped to existing tokens, see §5).
   - 3d scan viewer with the local folder (File System Access + webkitdirectory fallback), zoom/pan, ← →.
   - 3e readings panel: edit/restore, add reading, link dialog with the tree's person search and "create person".
   - 3f research question page and search results (question card on a documented negative).
4. **Importer**: pure parsers for `README.md`, `readlog.txt` (`140`, `146-154`, `443-451 A`), `index_*.txt`
   (`183 p364 Aug 1698: …`, `063 1694 pp122-123: …`, split at `;`) and image filenames → scan numbers, each
   tested on fixtures; preview screen with unparsed lines; commit. Then load St Marien and the Bürgerbuch.

---

## 5. Decisions and open questions for your review

- **Q1. Where are the register folders?** On this machine I found only
  `~/src/pics/orig/Geneology/Danziger Buergerbuch 1732 - 1791/`: 154 images named
  `10_300_0_37.1_300,60_8_<n>_<id>.jpg`, with no README, read log or index files, and no St Marien folder. The
  importer needs the real text files (or copies) to build fixtures, and the filename → scan-number rule for
  this naming scheme (is `<n>` the scan number?).
- **Q2. Pages outside the five tabs.** Proposal above: People pages under Tree; Artifacts under Sources;
  Inbox + Review queue behind the notifications button; Smart groups, Categories, Export, Backup and Settings
  in the user menu; Dashboard removed. OK?
- **Q3. Existing Source records.** Your 656 GEDCOM sources stay as `source` entities (they carry the
  Evidence → Conclusion chain). The library would list them in a "Citations" group below the archives and open
  them at `/sources/records/:id`; old `/sources/:id` URLs with an `S-` id redirect. OK?
- **Q4. "No line crossings when expanding".** The spec keeps every couple over its own child and never lets
  two families share a rail, but says lines *may* cross in cases like cousin marriages. I'll build to the spec
  and test both properties. Tell me if you want stricter.
- **Q5. Hash routes vs real routes.** `APP_SHELL.md` specifies hash routes; I'll follow your brief (real
  routes). Bookmarking and sharing work the same.
- **Q6. Hard-coded colors in `sources.css`.** The tokens have no scrim and no dark "on error" color. Plan:
  `#7a1a14` (text on error pills) → `var(--error)`; the dialog scrim `rgba(14,14,12,.45)` →
  `color-mix(in srgb, var(--neutral-10) 45%, transparent)`, so both come from existing tokens and no new
  color is introduced. Everything else in the three stylesheets already uses existing tokens (76 checked).
- **Q7. Header stubs.** The tree switcher ("Family research"), Share and the user avatar are display-only in
  this round (one tree, one user, no auth).
