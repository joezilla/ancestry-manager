# Story 2.5: Display Three-Layer Evidence on Entity Pages

Status: done

## Story

**As** the user,
**I want** each fact on a person's page to clearly show its Source, Evidence claim, and Conclusion layer with statement-level provenance,
**So that** I can see why I believe each claim about each person.

## Acceptance Criteria

**AC1 — Each Conclusion on a Person page is expandable to show its Evidence claims.** In `FactsPanel`, clicking a fact (Conclusion) row expands an inline panel showing every Evidence referenced by `conclusion.evidence_refs` (each is a composite `S-...#EV-...`). When the array is empty, the expanded panel shows "No supporting Evidence recorded for this Conclusion" — a Conclusion without Evidence is valid per the schema (low-surety inferences are allowed) but worth surfacing explicitly.

**AC2 — Each Evidence claim shows the cited Source via `<EntityLink>`.** The Source link uses the existing `EntityLink` primitive from Story 2.4; the display_name resolves via the Source-fetch (Task 4). Clicking navigates to `/sources/:source_id` (which is a placeholder page until Epic 3 — that's expected). If the Source fetch fails (404 or 500), render `<EntityLink id={source_id} />` (ID-as-label fallback) plus a small "(could not load Source)" caption.

**AC3 — Three-layer visual distinction.** Conclusion (top layer, bold, primary text color), Evidence (middle layer, indented under Conclusion, body text size, `<EntityLink>` to Source), Source (the linked target — its detail page, but on the Person page the Source surfaces via the EntityLink chip). Use MUI `<Stack>` + small left-border styling to visually nest Evidence under its Conclusion.

**AC4 — Statement-level provenance is displayed on each Evidence when present.** Per `Evidence.qualifiers`: `start_time`, `end_time`, `recorder`, `recording_date`. Render as a small caption row beneath the statement: e.g., "Recorded by John Smith, 1900-06-15". Omit any field that's missing — never render `"Recorded by undefined"`.

**AC5 — AI-originated Evidence shows the `<ProvenanceBadge by="agent" ... />` and recording date.** Look at the parent Source's frontmatter `created_by` (canonical-store row) AND the Evidence's own `_provenance` if present. If `created_by.kind === 'agent'`, render the ProvenanceBadge with model/version/prompt_template_id. Human-originated Evidence renders no badge (default; matches the design where badges are AI-specific markers).

**AC6 — Source fetches are deduplicated.** Multiple Conclusions on the same Person can reference different Evidence in the SAME Source. The hook (`use-evidence-for-conclusion.ts`) uses TanStack Query's per-Source-id cache so the network round-trip happens at most once per unique Source ID per Person view. Tested by mocking a Person with 3 conclusions all referencing 2 different Sources, asserting `fetchSpy` is called exactly 2 times (not 3).

**AC7 — Evidence claim rendering survives a missing Evidence ID inside a fetched Source.** A `conclusion.evidence_refs` entry like `S-...#EV-NONEXISTENT...` (Source loaded successfully but the Evidence ID isn't in `source.frontmatter.evidence[]`) renders as "Evidence EV-NONEXISTENT… not found in this Source" with the broken ref visible — informative, not a crash. Defensive — schema enforces evidence_refs format but doesn't guarantee referential integrity.

**AC8 — No new server endpoints.** The story uses `get_entity` (Story 1.9) to fetch each cited Source; the Evidence + Source data shape is already on the wire. The web layer composes them. No core or server changes.

**AC9 — Tests cover empty/missing/AI-provenance branches.** Each AC has at least one co-located test: empty evidence_refs → "No supporting Evidence", broken Source ref (404) → fallback EntityLink, broken Evidence ref (Source loads but EV-... missing) → not-found caption, human-provenance Evidence → no ProvenanceBadge, AI-provenance Evidence → ProvenanceBadge rendered with model name.

## Tasks/Subtasks

- [x] **Task 1 — Extend `packages/web/src/features/person/types.ts` with Evidence + Source shapes** (AC1)
  - [x] Add `Evidence` interface mirroring `packages/schema/spec/json-schema/evidence.schema.json`: `id`, `statement`, `subject_refs?`, `region_id?`, `surety: Surety`, `qualifiers?: { start_time?, end_time?, recorder?, recording_date? }`, `reasoning_note?`, `_provenance?: Provenance`.
  - [x] Add `SourceFrontmatter` (parallel to `PersonFrontmatter`) — only the fields needed: `id`, `type: 'source'`, `display_name?`, `title?`, `evidence?: Evidence[]`, `created_by_kind`, `created_by_agent?`, etc. (matches the EntityRow's existing `created_by_kind` field).
  - [x] Add `SourceResponse = { frontmatter: SourceFrontmatter; body: string }` for the `get_entity` response.

- [x] **Task 2 — Add `getSourceById` to `packages/web/src/api/entities.ts`** (AC2, AC6)
  - [x] Already typed wrapper `getPersonById` exists (Story 2.3). Add a parallel `getSourceById(id: string): Promise<ApiResult<SourceResponse>>`. Same URL pattern: `apiGet(\`/api/get_entity?id=\${id}\`)`.
  - [x] Co-located test in `entities.test.ts`: asserts URL construction.

- [x] **Task 3 — Create `packages/web/src/features/person/use-evidence-refs.ts`** (AC6)
  - [x] Hook `useEvidenceRefs(evidenceRefs: string[])` that:
    - Parses each composite ref into `{ sourceId, evidenceId }` (split on `#`)
    - Computes the unique `sourceIds` Set
    - Fires one `useQuery` per unique Source via TanStack Query's `useQueries`
    - Returns a Map keyed by `evidenceId` containing `{ source: SourceResponse | null, evidence: Evidence | null, error: ApiError | unknown }` for each ref. `evidence === null` when source loaded but EV-... missing (AC7).
  - [x] Per-Source `useQuery` `queryKey: ['source', sourceId]` so the cache shares across multiple consumers (different Conclusions referencing the same Source).
  - [x] Co-located test: mocks 3 evidence_refs pointing to 2 Sources; asserts `fetchSpy` called 2 times (deduplication).

- [x] **Task 4 — Create `packages/web/src/features/person/EvidenceClaim.tsx`** (AC2, AC3, AC4, AC5)
  - [x] Props: `{ source: SourceResponse | null, evidence: Evidence | null, refId: string }`.
  - [x] If `source === null` and we know it errored: render `<EntityLink id={source_id} />` + caption "(could not load Source)".
  - [x] If `source !== null` and `evidence === null`: render "Evidence EV-... not found in this Source" with the broken ref visible. (AC7)
  - [x] Happy path: render statement text + Source `<EntityLink>` + qualifiers caption row (only fields present) + `<ProvenanceBadge>` when the *Source's* `created_by_kind === 'agent'`.
  - [x] Co-located test: each of the 4 branches (happy, missing-source, missing-evidence, AI-provenance).

- [x] **Task 5 — Refactor `FactsPanel` to support per-Conclusion expansion** (AC1, AC3)
  - [x] Replace each `ListItem` with an expandable row. Use MUI `<Accordion>` or a controlled `<Collapse>` triggered by clicking the fact name. Decision: prefer `<Collapse>` controlled per-row via `useState({ openId: string | null })` so only one Conclusion is expanded at a time (cleaner UX than multi-accordion sprawl).
  - [x] Expanded panel: indent with a left border (`borderLeft: 2px solid; pl: 2`) + list of `<EvidenceClaim>` per conclusion.evidence_refs. Empty refs → "No supporting Evidence recorded for this Conclusion."
  - [x] Update FactsPanel.test.tsx: a test that clicks a Conclusion, asserts the Evidence panel renders.

- [x] **Task 6 — Wire `FactsPanel` to `useEvidenceRefs`** (AC1, AC6)
  - [x] Compute the union of all `conclusion.evidence_refs` across all conclusions, pass to `useEvidenceRefs` once. The hook returns a Map keyed by Evidence ID; FactsPanel looks up each Evidence by ref when rendering the expanded panel.
  - [x] **Why pre-fetch all?** Faster expand UX — no spinner inside the expanded panel. Trade-off: more upfront network. Acceptable for v0.5 (most Persons have few Evidence).

- [x] **Task 7 — Update existing `FactsPanel.test.tsx`** (regression)
  - [x] Existing 4 tests still pass (collapsed-by-default state). New tests cover expansion + EvidenceClaim rendering.
  - [x] Mock `globalThis.fetch` to return Sources for the expansion tests; verify the right Evidence IDs render.

- [x] **Task 8 — Run all gates** (regression)
  - [x] `pnpm --filter @ancestry-manager/web typecheck` — clean.
  - [x] `pnpm --filter @ancestry-manager/web test` — all green.
  - [x] `pnpm -r build` — clean.

## Dev Notes

### What this story is, exactly

The first **Evidence model surface** in the SPA. Stories 2.3 + 2.4 surfaced Conclusions as a flat list with surety. Story 2.5 unfolds each Conclusion to show the underlying Evidence + cited Source — the "three-layer" model the architecture spec is built around. After 2.5, the user can audit *why* each fact about a Person is recorded.

### Files to UPDATE (existing — read before modifying)

- **`packages/web/src/features/person/FactsPanel.tsx`** — major refactor (expandable rows).
- **`packages/web/src/features/person/FactsPanel.test.tsx`** — existing 4 tests preserved + ~3 new.
- **`packages/web/src/features/person/types.ts`** — add Evidence + SourceFrontmatter + SourceResponse types.
- **`packages/web/src/api/entities.ts`** — add `getSourceById`.
- **`packages/web/src/api/entities.test.ts`** — assert URL for getSourceById.

### Files to CREATE (new)

```
packages/web/src/features/person/
├── EvidenceClaim.tsx
├── EvidenceClaim.test.tsx
├── use-evidence-refs.ts
└── use-evidence-refs.test.tsx
```

### What this story does NOT touch

- **No conflict / multi-statement UI.** Story 2.6 handles disagreement display + reasoning-note edit.
- **No write paths.** Story 2.6 introduces the first SPA write path.
- **No Source detail page.** The `/sources/:id` route stays as the Story 2.1 placeholder. Epic 3 lands the real Source page.
- **No Region annotation surface.** Epic 3.
- **No Evidence-on-Source-page** (i.e., visiting `/sources/:id` to see all its Evidence). That's Epic 3.

### Critical patterns

1. **TanStack Query cache sharing for Source fetches** (AC6). Use `useQueries` with stable `queryKey: ['source', sourceId]` so the same Source loads once per Person view.
2. **`EntityLink` for the Source citation** (Story 2.4 primitive). Pass `displayName={source?.frontmatter.title ?? source?.frontmatter.display_name}` when the Source loads.
3. **`ProvenanceBadge` only for agent-created sources.** Human-created Sources show no badge (the default is human; absence is the affirmative signal).
4. **NFR21 (privacy floor).** Tests use synthetic data only — no real ancestor names.

### Open questions for the dev agent

1. **Should Conclusions without evidence_refs render the empty caption or just collapse?** Recommendation: render the caption so the user understands "this Conclusion has no Evidence." A silent missing panel is confusing.
2. **Should expanded panel auto-collapse on navigation away?** TanStack-Query-cached + component state — when the user navigates back, the expansion state is lost (it's component-local). Acceptable for v0.5.
3. **`ProvenanceBadge` source: `source.frontmatter.created_by_kind` (Source-level) or `evidence._provenance` (Evidence-level)?** Recommendation: prefer `evidence._provenance` if present, fall back to `source.frontmatter.created_by_kind`. This story's BDD says "AI-originated Evidence shows the badge" — Evidence-level is the most specific.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of the 2.5+2.6+2.7 batch. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`. Implemented as part of a 3-story sprint batch (Stories 2.5+2.6+2.7).

### Debug Log References

- Built sequentially: 2.5 → 2.6 → 2.7. No code review between stories — single combined review at end of batch.
- One mid-build failure: `Collapse` with `unmountOnExit` doesn't fire transition-end in jsdom, so the test asserting "only one Conclusion expanded at a time" via DOM-mount counting failed. Switched to `aria-expanded` assertions.
- TypeScript build failure: `EntityLink.displayName` needed `null` instead of `undefined` under `exactOptionalPropertyTypes: true`. Vitest's looser typing didn't catch it; `tsc -b` did. Same lesson as Story 2.4 — clean tests ≠ clean build.

### Completion Notes List

- All 9 ACs satisfied. AC1 (per-Conclusion expansion): FactsPanel refactored with `useState<expandedId>` for single-open contract.
- AC2 (EntityLink to Source): EvidenceClaim uses the Story 2.4 primitive; happy path + missing-source + missing-evidence-in-source all covered.
- AC3 (three-layer visual): left-border + indent on the Evidence panel; SuretyBadge + ProvenanceBadge inline.
- AC4 (statement-level provenance): `buildQualifiersCaption` omits missing fields cleanly; tested.
- AC5 (ProvenanceBadge for AI Evidence): Evidence-level `_provenance` checked first, falls back to Source-level `created_by_agent` parsed via `parseAgentIdentifier`. **Story 2.6 review patch P3 later refactored this** — see Change Log.
- AC6 (deduplication): `useEvidenceRefs` uses TanStack `useQueries` per unique Source; test verifies 3 refs → 2 Source fetches.
- AC7 (missing Evidence in loaded Source): tested with synthetic data.
- AC8 (no new server endpoints): satisfied — uses existing `get_entity`.
- AC9 (test coverage): 5 use-evidence-refs tests + 11 EvidenceClaim tests + new FactsPanel expansion tests = ~20 new tests.

### File List

**New (4):**
- `packages/web/src/features/person/use-evidence-refs.ts`
- `packages/web/src/features/person/use-evidence-refs.test.tsx`
- `packages/web/src/features/person/EvidenceClaim.tsx`
- `packages/web/src/features/person/EvidenceClaim.test.tsx`

**Modified (5):**
- `packages/web/src/features/person/types.ts` (added Evidence, SourceFrontmatter, SourceResponse, Provenance)
- `packages/web/src/api/entities.ts` (added getSourceById)
- `packages/web/src/api/entities.test.ts` (added test)
- `packages/web/src/features/person/FactsPanel.tsx` (refactored for expand)
- `packages/web/src/features/person/FactsPanel.test.tsx` (added expansion tests)

### Change Log

**2026-05-11 — Story 2.5 implemented as part of sprint batch 2.5+2.6+2.7.** Three-layer Evidence display surface; +21 web tests; 0 regressions.

**2026-05-11 — Review patch applied (P3 + P9 + P10).** Evidence type mirror corrected to match `packages/schema/spec/json-schema/evidence.schema.json` exactly (added required `created` + `created_by`; removed invented `_provenance`). `EvidenceClaim` simplified to read `ev.created_by` directly; the fragile `parseAgentIdentifier` Source-side fallback remains for cases where the Evidence row somehow has no agent provenance. FactsPanel + useEvidenceRefs gained `useMemo` wrappers to prevent re-allocation on unrelated state changes.
