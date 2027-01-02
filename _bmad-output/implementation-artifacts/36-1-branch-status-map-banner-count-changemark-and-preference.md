# Story 36.1: Branch status map, banner count, `ChangeMark` and the preference

Status: done

## Story

As the owner viewing a branch,
I want the banner to tell me how many records this branch added, changed and deleted, and a marker component and
preference the other screens can use,
so that I know at once what the branch did, and can turn the markers off when nearly everything is new.

## Acceptance Criteria

1. **Status map.** The first page of `GET /api/branches/changes?name=` and MCP `get_branch_changes` carries
   `summary.status: Record<id, 'added' | 'modified' | 'deleted'>`, built in core `diffCommits` from the same raw entries as
   `counts` (so `diffBranch`, `diffDiscarded` and `diffRefs` all carry it), `moved` entries left out. `total`, `counts` and
   `ids` are unchanged; no route or tool is added (the MCP tool pin and `local-mode-routes.txt` stay for this part); later
   pages (with `cursor`) carry no summary. Core and route tests cover each kind, a moved-only file, a change to `updated`
   only (modified), a `types=` filter (summary covers those types only) and a `discarded/…` name over HTTP.
2. **`kinds` filter.** The route and the tool take an optional `kinds` (`added`, `modified`, `deleted`; comma list over HTTP,
   array over MCP) applied like `types` (core `DiffRefsOptions.kinds`, part of the cursor's filter key). A bad value is a
   400 naming the allowed values; the tool description says so.
3. **`useBranchStatus()`.** Off main (branch, hypothesis, workspace) the web fetches the first page once with `limit=1` and
   no filter, keyed by the viewed branch, and passes the map down by context (`BranchStatusProvider`). It refetches on the
   live `changed` event of the viewed branch and after Update from main (the viewed branch's cache refresh). On main or a
   snapshot no request is made and the map is empty.
4. **Banner count.** Off main (not on a snapshot), `BranchBanner` shows a second line "12 records changed here: **3 new**,
   **8 changed**, **1 deleted**." counted from the map, or "No records changed yet." when empty. Each count is a text link
   at least 40 px tall to `/history?branch_name=<branch>&kind=<kind>` (push). History reads `?kind=` through `useUrlState`
   and filters "What this branch changed" by it; changing the filter on History replaces. At 360/390 px the line wraps
   without sideways overflow; Back from History returns to the page.
5. **`ChangeMark`** (in `ui/`): the kind's Material Symbol (`add_circle`, `edit`, `remove_circle`, filled, 14 px) and word
   (New / Changed / Deleted) in `--success-container`/`--accent`, `--info-container`/`--info`,
   `--error-container`/`--error`; 20 px tall, fully rounded, 11 px / 600, 4 / 7 px padding; 4.5:1 in light and dark (unit
   test over the token values, translucent dark grounds composited over `--surface` and `--bg`). An icon-only variant has
   `role="img"`, the full phrase for the branch kind ("New on this hypothesis") as `aria-label` and tooltip. It renders
   nothing for an id not in the map, on main or a snapshot, or while the preference is off.
6. **Preference.** "Show branch markers", on by default, a switch under Dark mode in the avatar menu and in the phone menu
   drawer (owner decision: both places). Saved on the server per person: a `user_preferences` table in `auth.db`
   (migration 4, one row per user, a JSON object of known keys validated on write); `GET /api/me/preferences` and
   `PATCH /api/me/preferences` (session and the person's own tokens; listed in `permissions.ts`, `local-mode-routes.txt`;
   no MCP tool). In local mode the same routes keep one shared record in the state folder. Not URL state.
7. **Dark mode moves to the same store** (`color_mode`). `localStorage` stays only as the first-paint cache; on first load,
   when the server has no `color_mode` and the browser has one, it is sent once. The web reads preferences once after the
   session is known (again when the user changes), saves optimistically, and rolls back with a toast on failure.
8. When the preference is off, `ChangeMark` renders nothing (36.2's outlines and badges read the same flag); the banner
   count line stays (and 36.3's Changed views).
9. Cross-cutting: ui-rules (360 px, `useUrlState`, tokens and Material Symbols only, names first / `IdCopy`), lint clean,
   Playwright for the preference (both places, persists across reload, i.e. server) and the banner count including
   phone-360 and a Back case. No real family data anywhere.

## Tasks / Subtasks

- [x] Core diff (AC 1, 2)
  - [x] `DiffSummary.status`, `ChangeStatus` type; build in `diffCommits`; `DiffRefsOptions.kinds`; `DIFF_STATUS_KINDS`; filter key includes kinds
  - [x] Tests in `packages/core/src/git/diff.test.ts` (or the existing branch-diff test file)
- [x] Server diff (AC 1, 2)
  - [x] `parsePageArgs` parses `kinds`; branch changes allows it (snapshot changes does not); MCP schema + description
  - [x] Route tests in `routes/diff.test.ts`
- [x] Preferences store (AC 6, 7)
  - [x] Core `auth/preferences.ts`: `PREFERENCE_KEYS`, `validatePreferencesPatch`, `LocalPreferencesFile` (state dir, atomic, 0600)
  - [x] `AuthStore` migration 4 + `getPreferences` / `patchPreferences`
  - [x] Server `routes/preferences.ts` (both modes), MAIN_ONLY gains `me`, `permissions.ts` (`read`), `local-mode-routes.txt`
  - [x] Tests: store, local file, routes in local and auth mode (session, token, share refused, CSRF), unknown key / bad value 400
- [x] Web preferences (AC 6, 7, 8)
  - [x] `preferences/preferences-store.ts` (zustand): load, optimistic patch + rollback toast, migration of the colour mode
  - [x] `theme/color-mode.ts` saves through it; local cache kept
  - [x] Avatar menu and drawer switches
- [x] Web branch status (AC 3, 4, 5)
  - [x] `api/diff.ts` types + `kinds`; `branch/branch-status.tsx` (provider, hook); mounted in `main.tsx`
  - [x] `ui/ChangeMark.tsx` + contrast test; `branch-words.ts` phrase by kind
  - [x] Banner count line; History `?kind=` filter
- [x] Tests (vitest + Playwright `e2e/branch-markers.spec.ts`), screenshots at 1280 / 360 light and dark

## Dev Notes

### Current state (read before changing)

- **`packages/core/src/git/diff.ts`**: `rawChanges` gives `RawEntry { id, type, change }` per record (one `git diff --raw`);
  `diffCommits` filters by `types`, `ids`, slices a page, and on the first page builds `summary { total, counts, ids }`
  from the *filtered* entries. `filterKey(scope, types, ids)` ties a cursor to its filters: add `kinds`. A change to only
  `updated`/`updated_by` is a different blob, so it is `modified` in the raw entry (keep: accepted caveat in the UX doc).
- **`packages/server/src/routes/diff.ts`**: `parsePageArgs` (shared by branch and snapshot changes);
  `executeGetBranchChanges` rejects unknown args (allowed list must gain `kinds`), takes `discarded/…` over HTTP only.
  MCP schema in `mcp-tools/branch-tools.ts` (`get_branch_changes`, `additionalProperties: false`).
- **`packages/core/src/auth/store.ts`**: numbered `MIGRATIONS`, never edit shipped ones; add `/* 4 */` with
  `CREATE TABLE IF NOT EXISTS user_preferences (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, prefs TEXT NOT NULL, updated_at TEXT NOT NULL)`.
- **Auth routes** exist only in auth mode (`auth/routes.ts`); `self` capability excludes tokens and the local principal,
  so the preference routes use **`read`** (every role, a read-scoped token, local; a share link is refused). They change
  nothing in the archive. Written reason for the capability choice: the epic asks for session + own tokens + local mode.
- **`app.ts` MAIN_ONLY** regex: routes about the app run in main and never open a worktree; add `me`. Main-only routes
  with a non-read capability need a `HTTP_WRITE_POLICY` entry; with `read` they don't.
- **Local mode**: `request.principal` is `LOCAL_PRINCIPAL`; state folder from `stateDir(ctx.dataRepoRoot)`; e2e runs local mode
  with `OTLET_STATE_DIR` in a temp folder.
- **Web colour mode** (`theme/color-mode.ts`): zustand, `otlet.colorMode` in localStorage, applied as `html.dark`,
  read before first render (`storage-rename.ts` then `color-mode.ts`). Keep that first-paint path.
- **Avatar menu** (`shell/OtletShell.tsx`): `MenuSwitchItem` Dark mode row. **Drawer** (`shell/NavDrawer.tsx`) has no
  settings; add a small list with the two switches (role `switch` rows, 40 px+ targets).
- **Banner** (`features/settings/BranchBanner.tsx`): branch kinds (`isHypothesis`, `isWorkspace`, yours) already computed;
  the count line goes inside the Alert message, under the text, only for a live (listed or loading) branch, not on
  snapshots, not when the branch is gone.
- **History** (`features/history/HistoryPage.tsx`): `BranchDetail` → `ChangeList` with
  `queryKey ['branch-changes', name, ahead]`; add the `kind` filter (chips, replace) and `kinds` in `load`.
- **Query cache per branch** (`main.tsx` `BranchScopedApp`): the status query key `['branch-changes', branch, 'status']`
  so History's `['branch-changes', name]` invalidations and `refreshQueryClient(branch)` after Update from main reach it.
  Live events: `useLiveUpdates().subscribe`, only the viewed branch's events reach listeners.
- **Tokens**: light `--success-container #cce6da`/`--accent #1f6b4a`, `--info-container #dfeaf3`/`--info #3d6691`,
  `--error-container #f9dedc`/`--error #b3261e` (design/colors_and_type.css); dark in `packages/web/src/theme/dark.css`
  (translucent containers). No new tokens needed for 36.1 (the tree outline tokens are 36.2's).

### API shape

```
GET /api/branches/changes?name=&types=&kinds=&cursor=&limit=
  → { branch, from_sha, to_sha, summary?: { total, counts, ids, status: { [id]: 'added'|'modified'|'deleted' } }, changes, names, next_cursor }
GET   /api/me/preferences                 → { preferences: { color_mode?: 'light'|'dark'|'system', show_branch_markers?: boolean } }
PATCH /api/me/preferences  { color_mode?, show_branch_markers? }  (null clears a key; unknown keys 400) → same shape
```

Only stored values are returned (the web needs "no value yet" for the one-time migration); defaults live in the web.

### Words

- Banner: "12 records changed here: 3 new, 8 changed, 1 deleted." (zero kinds left out; "1 record"), "No records changed yet."
- Phrase: "on this branch" (plain, `ai/`), "on this hypothesis", "in your workspace" / "in this workspace".
- Switch: "Show branch markers"; failure toast: "Couldn’t save your preference. Try again."

### ui-rules notes (written reasons)

- §1.2/1.3: the switch is a setting, not a destination; it sits in the avatar menu beside Dark mode and in the drawer by owner
  decision (2027-01-01, mockups approved).

### Testing

- Vitest co-located; core diff tests use a temp git repo like the existing diff tests. Server route tests with the
  existing harnesses (`routes/diff.test.ts`, `auth/auth.integration.test.ts`).
- Playwright `E2E_PORT=3994`, scratch archive, invented names; `@narrow` tag for the 360 px checks.

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 36, Story 36.1
- `_bmad-output/planning-artifacts/ux-branch-record-markers.md` (The marker, Per surface, Data, Owner decisions, Mockups approved)
- `docs/ui/ui-rules.md`; `_bmad-output/implementation-artifacts/35-13-shared-web-building-blocks.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `DELETE` over Playwright's request context needs no `content-type` (Fastify refuses an empty JSON body); the e2e seed drops it.
- `tools-list.json` file snapshot updated for the `kinds` argument and the new description (no tool added; the pinned tool list is unchanged).

### Implementation Plan / decisions

- **Status map**: `DiffSummary.status` built in `diffCommits` from the filtered raw entries (moved left out), so `diffRefs`, `diffBranch` and `diffDiscarded` all carry it. `kinds` is applied after `types`/`ids`; the cursor's filter key includes kinds only when given (existing cursors keep their key).
- **Preference routes** use capability `read` (not `self`): `self` excludes tokens and the local principal, and the epic asks for session + own tokens + local mode. Share links stay refused. Main-only (`me` added to `MAIN_ONLY`), so no worktree is opened and no write-policy entry is needed.
- **Storage**: auth mode `user_preferences` (auth.db migration 4, `CREATE TABLE IF NOT EXISTS`, JSON of known keys, cascade on user delete); local mode `preferences.json` in the state folder (atomic, 0600, opened lazily). Only stored values are returned; defaults (markers on, colour mode system) live in the web. `null` clears a key.
- **Web**: `preferences/preferences-store.ts` (zustand) loads once per person when the session is known (`local`, or the signed-in user not held on the password screen), reloads on a user change; optimistic saves roll back with the toast "Couldn’t save your preference. Try again." (later saves win). Colour mode keeps `otlet.colorMode` as the first-paint cache (read before first render as before); the server value wins on load; when the server has none and the browser has one, it is PATCHed once. `otlet.showBranchMarkers` caches the marker switch.
- **Branch status**: `BranchStatusProvider` (mounted per branch cache in `main.tsx`), query key `['branch-changes', branch, 'status']` so History's invalidations and `refreshQueryClient` (Update from main) reach it; live `changed` events of the viewed branch refresh it (at most every 500 ms). `useBranchStatus`, `useChangeStatus`, and `BranchStatusValue` (fixed map) for 36.2/36.3.
- **ChangeMark** (`ui/ChangeMark.tsx`): chip and `iconOnly` (role img), `kind` override for 36.3's deleted list; `CHANGE_MARK_STYLES` is the single source for icon/word/tokens (the contrast test reads it). No new tokens needed.
- **Banner**: second line inside the Alert, only for a live branch (not snapshot, not gone); zero kinds left out, "1 record"; links are 40 px tall (inline-flex) and push `/history?branch_name=…&kind=…` (the viewed branch kept).
- **History**: `kind` read in `BranchDetail`, chip-style toggle buttons (All / New / Changed / Deleted, 40 px) change it with replace; switching views clears it.
- **ui-rules**: §1.3 updated to name the two display switches and their place in the drawer (owner decision); written reason: settings, not destinations.

### Completion Notes List

- All ACs built. Not built (36.2/36.3): markers on rows/tree/photo wall/record pages/search, Changed views, deleted record page.
- ChangeMark is not yet placed on any screen (36.2 does that); it is covered by unit tests (rendering, words by branch kind, preference off, provider map) and a contrast test (6 pairs × light/dark × over `--surface`/`--bg`).
- Verification: build, typecheck (exit 0), lint 0 errors (4 pre-existing warnings in scripts), full vitest and full Playwright (see the caller's report for numbers); screenshots at 1280 and 360, light and dark, checked (banner, History filter, avatar menu, drawer).
- After the code review: `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); `CI=1 npx vitest --run --maxWorkers=3`: 514 files passed, 3 skipped; 4879 tests passed, 1 expected fail, 43 skipped; Playwright (`E2E_PORT=3994`, all projects): 357 passed, 3 skipped, 0 failed (4.7 min). Screenshots checked: tree strip at 360 light/dark and 1280, People banner at 360, drawer switches at 360 dark.

### File List

- `_bmad-output/implementation-artifacts/36-1-branch-status-map-banner-count-changemark-and-preference.md` (new)
- `docs/ui/ui-rules.md`, `docs/ui/patterns.md`
- `packages/core/src/git/diff.ts`, `packages/core/src/git/diff.test.ts`, `packages/core/src/git/index.ts`
- `packages/core/src/auth/preferences.ts` (new), `packages/core/src/auth/preferences.test.ts` (new), `packages/core/src/auth/store.ts`, `packages/core/src/auth/auth.test.ts`, `packages/core/src/auth/index.ts`
- `packages/server/src/routes/diff.ts`, `packages/server/src/routes/diff.test.ts`, `packages/server/src/mcp-tools/branch-tools.ts`, `packages/server/src/mcp-tools/__snapshots__/tools-list.json`
- `packages/server/src/routes/preferences.ts` (new), `packages/server/src/app.ts`, `packages/server/src/auth/permissions.ts`, `packages/server/src/auth/local-mode-routes.txt`, `packages/server/src/auth/auth.integration.test.ts`
- `packages/web/src/api/diff.ts`, `packages/web/src/api/preferences.ts` (new)
- `packages/web/src/preferences/preferences-store.ts` (new), `packages/web/src/preferences/preferences-store.test.ts` (new), `packages/web/src/theme/color-mode.ts`
- `packages/web/src/branch/branch-status.tsx` (new), `packages/web/src/branch/branch-status.test.tsx` (new), `packages/web/src/branch/branch-words.ts`, `packages/web/src/main.tsx`
- `packages/web/src/ui/ChangeMark.tsx` (new), `packages/web/src/ui/ChangeMark.test.tsx` (new)
- `packages/web/src/features/settings/BranchBanner.tsx`, `packages/web/src/features/history/HistoryPage.tsx`
- `packages/web/src/shell/OtletShell.tsx`, `packages/web/src/shell/NavDrawer.tsx`, `packages/web/src/shell/shell-app.css`
- `packages/web/e2e/branch-markers.spec.ts` (new)
- Review: `packages/web/src/features/review-queue/BranchReviewView.tsx`, `packages/web/src/features/history/history-fixes.test.tsx`, `_bmad-output/implementation-artifacts/deferred-work.md`

### Change Log

- 2027-01-02: Story 36.1 built (status map + `kinds`, preferences API and storage, dark mode moved to the server, banner count, History kind filter, ChangeMark, switches in avatar menu and drawer).
- 2027-01-02: Code review (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 15 patches applied, 8 deferred, 4 dismissed (see Review Findings).

### Review Findings

Code review 2027-01-02 of commit 7c3e46e (Blind Hunter, Edge Case Hunter, Acceptance Auditor; 46 raw findings, 27 after dedupe). The owner pre-approved applying all patches. 15 patch, 8 defer, 4 dismiss.

- [x] [Review][Patch] Colour-mode migration sent the previous user's choice as the next user's (blind 1, edge 3, audit 5) [preferences-store.ts] — `otlet.preferencesFromServer` marks the browser once any load succeeds; only a colour choice from before that is sent, once per browser. A person with no stored value gets the default. Sign-out clears the adopted values (both caches, in-memory defaults).
- [x] [Review][Patch] One global save counter across keys skipped needed rollbacks; a toast showed even when a later save won (blind 2, edge 2, audit 7b) [preferences-store.ts] — one save lane per setting: a single PATCH in flight, the latest choice queued behind it (sent in order), a failure rolls back to the last value the server holds unless a newer choice is queued; the toast only with a rollback.
- [x] [Review][Patch] The first load's answer overwrote a change made while the GET was in flight (blind 3, edge 1, audit 7a) [preferences-store.ts] — settings changed since the read was sent keep their value; a change made before the session is known is saved once it names a person.
- [x] [Review][Patch] Saves went out with nobody signed in (login, password to change, unreachable) and rolled back with a toast; a save in flight on a user change could roll back or toast for the next person (blind 4, edge 4) [preferences-store.ts] — no owner: the change stays in this browser, nothing sent, no toast; a user change aborts running requests and ignores their answers.
- [x] [Review][Patch] Sign-out kept the last person's marker and theme values (blind 5) [preferences-store.ts] — `reset()` clears them (folded into the migration fix).
- [x] [Review][Patch] Weak snapshot `kinds` test (`slug=x`) (blind 6, audit 11) [routes/diff.test.ts] — a real snapshot tag answers 200, the same request with `kinds` is 400 naming `kinds`.
- [x] [Review][Patch] `PATCH /api/me/preferences` needs only `read` (blind 7, edge 11, audit 1) [permissions.ts] — accepted deviation kept; a comment says why (own preference row only, `self` shuts out tokens and local mode, share links refused, CSRF for sessions).
- [x] [Review][Patch] Drawer switch nested an MUI `Switch` input inside `<button role="switch">` (blind 10, edge 15, audit 3) [NavDrawer.tsx, shell-app.css] — the button is the only control; the track is a visual `span` (tokens only), checked by screenshot at 360 dark.
- [x] [Review][Patch] A live-event storm cancelled the status read in flight on every throttle tick (edge 5) [branch-status.tsx] — `cancelRefetch: false`, and while a read runs the refresh waits and reads once more after it (trailing).
- [x] [Review][Patch] Status map stale after a merge that keeps the branch (edge 6) [branch-status.tsx, HistoryPage.tsx, BranchReviewView.tsx] — `invalidateBranchChanges(branch)` refreshes the branch's changes in its own cache and main's after a merge from History or the Review queue, and after a discard.
- [x] [Review][Patch] An invalid or inapplicable `?kind=` stayed in the URL (edge 12) [HistoryPage.tsx] — removed with replace (unknown value, main's page, snapshot / abandoned / all views), ui-rules §2.4.
- [x] [Review][Patch] The compact (tree) banner grew by a 40 px count row on phones (edge 16, audit 6) [BranchBanner.tsx] — compact shows one "n changed" link (40 px, accessible name with the full breakdown) among the banner's actions, nothing when zero; on phones the strip's Compare button reads "Compare" (accessible name unchanged) so the row fits at 360 with no sideways scroll. Screenshots at 360 light/dark and 1280 checked: the strip keeps its height.
- [x] [Review][Patch] Task claimed a "share refused" test that did not exist (audit 2) [auth.integration.test.ts] — a share principal is refused on GET and PATCH (share links are not issued over HTTP yet, so at the permission layer).
- [x] [Review][Patch] No test that Update from main refreshes the status map (audit 4) [branch-status.test.tsx] — `refreshQueryClient` and `invalidateBranchChanges` on the viewed branch's real client re-read the map.
- [x] [Review][Patch] Verification numbers not recorded in the story (audit 8) — recorded in Completion Notes.
- [x] [Review][Defer] Local-mode `preferences.json` read-modify-write has no cross-process lock (blind 8) — deferred: single-process writes are synchronous; two servers on one state folder is not a supported setup.
- [x] [Review][Defer] auth.db schema v4 stops an older image from starting on the same volume (blind 9) — deferred: operational; belongs in the release notes of the version that ships 36.1.
- [x] [Review][Defer] Status map sent in full on every first page and every refresh; no cap or ETag (blind 11, edge 9) — deferred: payload caps / conditional requests are a larger API change; the banner's per-render count is now memoised.
- [x] [Review][Defer] A failed status read hides the count and markers silently with no retry (edge 8) — deferred: needs an error wording/design decision; live events and Update from main still refresh it.
- [x] [Review][Defer] Local mode captures the preferences file path on first use (edge 10) — deferred: same lifetime as the other per-process state; only matters if the data repo changes at run time without a restart.
- [x] [Review][Defer] Icon-only `ChangeMark` tooltip unreachable by keyboard and barely by touch (edge 14) — deferred to 36.2, where icon-only marks are first placed on screens.
- [x] [Review][Defer] Preferences changed on another device appear only after the next load (edge 17) — deferred: cross-device live sync needs a live event or refetch policy.
- [x] [Review][Defer] An empty `kinds` list means "everything" (edge 18) — deferred: the same as `types` today; changing both is an API decision.
- Dismissed (4): banner total leaves out moved records (edge 7; AC 1 leaves moves out by design: file-layout moves, not record changes); kind chips use replace (edge 13; AC 4 and ui-rules §2.3 refinement, pinned by e2e); padding reading (audit 9; matches the approved mockup); scope additions for 36.2/36.3 (audit 10; documented).

