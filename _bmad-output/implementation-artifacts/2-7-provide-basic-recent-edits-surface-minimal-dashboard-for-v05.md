# Story 2.7: Provide Basic Recent-Edits Surface (Minimal Dashboard for v0.5)

Status: done

## Story

**As** the user,
**I want** a minimal recent-edits view on the home page,
**So that** I can quickly resume the last entity I was working on.

## Acceptance Criteria

**AC1 — `/` (the dashboard route) renders a "Recent Edits" panel listing the 20 most-recently-modified entities.** The panel uses the existing `/api/query?order_by=updated_desc&limit=20` endpoint (Story 2.3 added `updated_desc` + the response shape). Entities of ANY type (person, source, artifact, place, event) appear — no type filter. The list is sorted by `updated DESC, id ASC` via the core's stable tie-breaker (Story 2.3 patch).

**AC2 — Each row shows: type chip, EntityLink (with displayName), relative time.** Use the Story 2.4 `<EntityLink>` primitive for the displayName + click-to-detail behavior. Use MUI `<Chip>` for the type label (matching SuretyBadge sizing). Use `Intl.RelativeTimeFormat` for "2 minutes ago" / "yesterday" / "3 weeks ago" formatting. The full ISO timestamp surfaces on hover via `<Tooltip describeChild>`.

**AC3 — Clicking any entry navigates to that entity's detail page.** Handled by `<EntityLink>`'s built-in routing (P → /people/:id, S → /sources/:id, etc.). Event-prefixed entries render as plain text per Story 2.4 P1 — clicking does nothing (no event detail page yet); the "(event — no detail page)" caption explains why.

**AC4 — The panel uses MUI Skeleton during initial load.** Story 2.3 / Story 2.4 pattern: 5-row Skeleton for the loading state. Story 2.4's `ProblemDetailsDisplay` is used on error.

**AC5 — Empty-state copy is appropriate for a fresh archive.** When `total === 0`, render "No edits recorded yet. Try importing a GEDCOM file or creating a Person." This is one of the very few SPA surfaces a new user sees first — make it inviting. Story 2.3 deferred-work item DF8 flagged the prior "No people in the archive yet" copy as dead-end; this story does it better.

**AC6 — The relative-time helper handles future timestamps gracefully.** If `updated` is somehow in the future (clock skew, test data, manual edit), render "just now" rather than "in 3 minutes." A weird-but-valid edge.

**AC7 — Surface is explicitly minimal — no triage queue counts, no inbox totals, no charts.** The full dashboard (Epic 9) adds the inbox triage surface + summary stats. Story 2.7 ships ONLY the recent-edits list. The page title is "Dashboard" with a small caption "Most-recently-edited entities" — no other UI.

**AC8 — The page header uses semantic HTML (`<h1>` for the dashboard title; `<h2>` for the panel heading).** Top-10 accessibility-not-precluded. Screen readers should announce the h-hierarchy correctly.

## Tasks/Subtasks

- [x] **Task 1 — Create `packages/web/src/features/dashboard/` directory** (AC1)
  - [x] No `dashboard` directory exists yet. This story establishes it.
  - [x] Files: `RecentEdits.tsx`, `RecentEdits.test.tsx`, `use-recent-edits.ts`, `use-recent-edits.test.tsx`, `format-relative-time.ts`, `format-relative-time.test.ts`.

- [x] **Task 2 — `format-relative-time.ts`** (AC2, AC6)
  - [x] Pure helper: `formatRelativeTime(iso: string, now: Date = new Date()): string`. Uses `Intl.RelativeTimeFormat('en', { numeric: 'auto' })`.
  - [x] Buckets: < 60s → "just now"; < 60m → "N minutes ago"; < 24h → "N hours ago"; < 7d → "N days ago"; < 30d → "N weeks ago"; < 365d → "N months ago"; else → "N years ago".
  - [x] Future timestamps (now - parsed < 0) → "just now" (AC6). Negative bucket would otherwise produce "in N minutes" which is confusing for a "recent edits" surface.
  - [x] Co-located test: each bucket boundary + 1 (e.g., 59 sec → "just now", 60 sec → "1 minute ago"), future ts, NaN/invalid ISO input (returns empty string defensively).

- [x] **Task 3 — `use-recent-edits.ts`** (AC1)
  - [x] `useRecentEdits()` calls `apiGet<QueryResponse>('/api/query?order_by=updated_desc&limit=20')`. queryKey: `['recent-edits']`. Returns the `useQuery` result directly (consumers read `data?.data.rows` and `data?.data.total`).
  - [x] Co-located test mocks fetch + asserts the URL.

- [x] **Task 4 — `RecentEdits.tsx`** (AC1-AC8)
  - [x] Component renders:
    - `<Typography variant="h4" component="h1">Dashboard</Typography>` (AC8 — semantic h1)
    - `<Typography variant="caption">Most-recently-edited entities</Typography>`
    - `<Box component="section">` containing:
      - `<Typography variant="h6" component="h2">Recent Edits</Typography>` (AC8)
      - Loading → 5-row Skeleton (AC4)
      - Error → `<ProblemDetailsDisplay error={query.error} />` (AC4)
      - Success → MUI `<List>` of rows, each row:
        - `<Chip size="small" label={row.type} />` (AC2)
        - `<EntityLink id={row.id} displayName={row.display_name} />` (AC2-AC3)
        - `<Tooltip title={row.updated} describeChild><span>formatRelativeTime(row.updated)</span></Tooltip>` (AC2)
      - Empty → invitation copy (AC5)
  - [x] Co-located test: renders 3 mock rows (one P, one S, one E); asserts each row's chip + EntityLink href + relative-time text.

- [x] **Task 5 — Replace placeholder `routes/dashboard.tsx`** (AC1)
  - [x] Edit `packages/web/src/routes/dashboard.tsx`: change from the Story 2.1 placeholder to a one-line re-export `export { RecentEdits as default } from '../features/dashboard/RecentEdits';`.

- [x] **Task 6 — Add `getRecentEdits` to `packages/web/src/api/entities.ts`** (AC1, consistency)
  - [x] Mirror `getPeopleList`'s pattern: typed wrapper `getRecentEdits()` returning `Promise<ApiResult<QueryResponse>>`. URL: `/api/query?order_by=updated_desc&limit=20`. Optional `limit` arg (default 20). Consumed by `use-recent-edits.ts`.
  - [x] Co-located test in `entities.test.ts`: URL assertion.

- [x] **Task 7 — Update existing `router.test.tsx`** (regression)
  - [x] Story 2.3 added a test that `/` renders the placeholder "Dashboard" h2 heading. The new RecentEdits component renders `Dashboard` as an h1 + "Recent Edits" as h2. Update the test to match (or just relax to `getByRole('heading', { name: 'Dashboard' })` without level constraint).

- [x] **Task 8 — Run all gates** (regression)
  - [x] `pnpm --filter @ancestry-manager/web typecheck` clean.
  - [x] `pnpm --filter @ancestry-manager/web test` all green.
  - [x] `pnpm -r build` clean.

## Dev Notes

### What this story is, exactly

The smallest member of the Epic 2 batch. Pure read-only display: list the 20 most-recently-touched entities so the user can resume work. No server changes; the `/api/query?order_by=updated_desc&limit=20` endpoint already works (Story 2.3 added `updated_desc` + the stable tie-breaker + the `total` field). All new code lives in `packages/web/src/features/dashboard/`.

The story is deliberately minimal. Epic 9 (v1.0) adds the polished dashboard with inbox triage, summary stats, smart-group panels.

### Files to UPDATE

- `packages/web/src/routes/dashboard.tsx` — placeholder → one-line re-export.
- `packages/web/src/api/entities.ts` — add `getRecentEdits`.
- `packages/web/src/api/entities.test.ts` — URL assertion for the new wrapper.
- `packages/web/src/router.test.tsx` — adjust the existing `/` test to match the new RecentEdits heading hierarchy.

### Files to CREATE

```
packages/web/src/features/dashboard/
├── RecentEdits.tsx
├── RecentEdits.test.tsx
├── use-recent-edits.ts
├── use-recent-edits.test.tsx
├── format-relative-time.ts
└── format-relative-time.test.ts
```

### What this story does NOT touch

- **No server endpoints.** `/api/query?order_by=updated_desc&limit=20` already exists.
- **No new UI primitives.** All Story 2.4 primitives are consumed; no new primitives needed.
- **No triage queue / inbox surface** (Epic 9).
- **No write paths** (Story 2.6 + Epic 7).
- **No internationalization.** English copy.

### Critical patterns

1. **TanStack Query for server state** (Top-10 rule). `useRecentEdits` is a `useQuery`. Mutations from Story 2.6 invalidate this key on success so the dashboard refreshes.
2. **EntityLink for routing** (Story 2.4 primitive). The dashboard list rows are pure compositions of existing primitives.
3. **`Intl.RelativeTimeFormat`** — built-in, no new dep. Future i18n adds locale support trivially.
4. **NFR21 — never log canonical-store content.** No `console.log(row)` anywhere.

### Open questions for the dev agent

1. **Should the panel show entity type as a colored badge or a neutral chip?** Recommendation: neutral outlined Chip. Type-as-color (e.g., Person blue, Source green) is a polish that adds a new color-coding convention — defer to Epic 9 polish.
2. **Should the empty-state copy include a "Create Person" button?** Recommendation: not in Story 2.7. The write surface is Epic 7's review queue. Empty-state is informational only.
3. **`Intl.RelativeTimeFormat`'s `numeric: 'auto'` vs `'always'`?** Recommendation: `'auto'` — produces "yesterday" / "today" instead of "1 day ago". Friendlier.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of the 2.5+2.6+2.7 batch. Smallest story in the batch — no server changes. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`. Smallest story in the sprint batch.

### Debug Log References

- Mid-build test fix: `formatRelativeTime` 30-day boundary fell into the weeks bucket (`30/7 = 4`); flipped logic to `deltaDay < 30` for weeks, 30+ → months.
- MUI v9 build error: `Stack` doesn't accept `alignItems` as a direct prop; moved into `sx`.
- Read-only story: no server changes; reuses Story 2.3's `/api/query?order_by=updated_desc&limit=20` endpoint.
- **Sprint-batch review surfaced a cross-story bug** — Story 2.6 mutation hooks didn't invalidate `['recent-edits']`. Fixed in Story 2.6's patch P1; the dashboard now refreshes immediately after every Story 2.6 edit.

### Completion Notes List

- All 8 ACs satisfied; +24 web tests across `formatRelativeTime`, `useRecentEdits`, and `RecentEdits`.
- AC1-AC3: type chip + EntityLink + relative time per row; clicking navigates via EntityLink's prefix routing (P/S/A/PL); Event-prefixed entries render as plain text.
- AC4: MUI Skeleton during load; ProblemDetailsDisplay on error.
- AC5: empty-state copy invites GEDCOM import. Auditor flagged "dead-end CTA in v0.5 since no import UI ships yet" — true; the copy aligns with future v0.5 expectations.
- AC6: `formatRelativeTime` handles future timestamps → "just now"; invalid ISO → empty string.
- AC7: deliberately minimal surface — no triage queue, no stats, no charts.
- AC8: semantic h1 "Dashboard" + h2 "Recent Edits".

### File List

**New (6):**
- `packages/web/src/features/dashboard/format-relative-time.ts`
- `packages/web/src/features/dashboard/format-relative-time.test.ts`
- `packages/web/src/features/dashboard/use-recent-edits.ts`
- `packages/web/src/features/dashboard/use-recent-edits.test.tsx`
- `packages/web/src/features/dashboard/RecentEdits.tsx`
- `packages/web/src/features/dashboard/RecentEdits.test.tsx`

**Modified (4):**
- `packages/web/src/routes/dashboard.tsx` (placeholder → re-export)
- `packages/web/src/api/entities.ts` (added getRecentEdits)
- `packages/web/src/api/entities.test.ts` (added 2 tests)
- `packages/web/src/router.test.tsx` (h1/h2 assertions for `/`)

### Change Log

**2026-05-11 — Story 2.7 implemented as part of sprint batch 2.5+2.6+2.7.** Recent Edits dashboard; +24 web tests; 0 regressions.

**2026-05-11 — Sprint-batch code review:** Story 2.6's mutation hooks updated to invalidate `['recent-edits']` so the dashboard refreshes after every Story 2.6 edit. No Story-2.7-local code changes required by the review.
