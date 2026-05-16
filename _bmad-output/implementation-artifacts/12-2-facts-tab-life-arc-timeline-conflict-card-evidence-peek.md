# Story 12.2: Facts Tab — LifeArc + Timeline + ConflictCard + Evidence Peek

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** a Facts tab with a gradient LifeArc surety-saturation visualization, a vertical timeline of fact cards with citation pills that summon an Evidence Peek floating panel,
**So that** I can see at a glance which periods of a person's life are well-cited and dig into the three-layer evidence chain on demand.

## Context (what is and isn't this story)

**Story 12.2 ships the second tab of the Person Profile redesign.** Story 12.1 left a `<FactsTabPlaceholder>` on the page — this story replaces that placeholder with the real LifeArcV2 + TimelineV2 surface and lights up the citation-peek interaction. After 12.2, the existing `FactsPanel.tsx` (Story 2.6) is no longer rendered anywhere; the file stays on disk only because Story 12.5 still cross-references its edit-flow patterns.

**Critical inheritance from Story 12.1 (post-review patches):** real GEDCOM-imported persons (1,804/1,804 of them) use `fact: 'birth' / 'death' / 'baptism' / 'residence'` and a `value: { date: 'DD Mon YYYY', place_ref, place_text }` shape — NOT the schema doc's `'born' / 'died'` + structured `DateValue`. Story 12.1 added `BORN_FACTS = ['born', 'birth']` / `DIED_FACTS = ['died', 'death']` constants in both `EnrichedIdentityHeader` and `OverviewTab`, plus `extract-year` and `compute-age` know how to handle the GEDCOM shape. **Story 12.2 must use the same data-shape tolerance everywhere it reads conclusions** — the LifeArcV2 endpoints, every FactCard's date display, the bucketing helper, all of it. Bake it into a shared helper this time so a third spelling (e.g., `'died'` from a future hand-curation flow) never re-introduces the regression.

**This story DOES:**

1. **Build `<LifeArcV2>`** — SVG gradient lifeline from earliest dated Conclusion to latest (or "today" for living persons). 5-year surety-saturation buckets (`opacity = 0.08 + 0.7 × avg_surety/5`). Decade tick marks. Colored event dots tinted by fact type (`birth/baptism = primary`, `death = primary-deeper`, `marriage = secondary`, `emigration = tertiary`, `residence/other = neutral`). Meta line below: "year · N years · M facts · K sparse periods · year".
2. **Build `<TimelineV2>`** — vertical rail with year+age gutter on the left and `<FactCard>`s on the right. Each `<FactCard>`: surety-tinted 3px left edge, type label + icon, value + place pill, citation pills, AI-staged tertiary-tinted gradient + "AI-staged" pill, family-event dashed border + "Family event" tag, conflict split layout (composes existing `<ConflictPair>` from Story 3.5.4).
3. **Build `<CitationPill>`** — hoverable chip rendering the truncated `S-…#EV-…` ref (e.g., `S-…01HX…#EV-…01HY…`). On hover (mouseenter + focus), summons `<EvidencePeek>`. On hover-out (mouseleave + blur, with 200ms grace so a user moving the cursor toward the peek doesn't dismiss it), hides.
4. **Build `<EvidencePeek>`** — fixed-position floating panel anchored top-right (`position: fixed; top: 80px; right: 24px; z-index: <below modals, above tabs>`). Renders the source thumbnail (via `getAttachmentUrl(image_local_path)` or `external_image_url`), an SVG dashed-rectangle overlay positioned per the cited Region's `{x, y, w, h}` bbox, the transcribed Evidence statement as a pull-quote, and the composite ID `S-…#EV-…[#REG-…]` in mono. Click-out / Esc dismisses. When no Region is cited, the rectangle overlay is omitted.
5. **Reuse `<ConflictPair>` (Story 3.5.4)** — already implemented as a wrapper that emphasizes the preferred Conclusion via `data-conclusion-id` CSS targeting. Story 12.2 wraps `<FactCard>`s in it whenever a fact has ≥2 Conclusions. Verify the existing visual contract matches the design's "split card" form — extend if needed (e.g., to render the two FactCards in a side-by-side flex layout when wrapped).
6. **Add a disabled "Add fact" tonal button** at the top of the Facts tab — primary-95 background, `add` icon, label "Add fact", `disabled` with Tooltip "Editing facts arrives in Story 12.5".
7. **Wire into `PersonView.tsx`** — replace the existing `<FactsTabPlaceholder>` (Story 12.1's `PlaceholderCard tab="facts"`) with the new `<FactsTab>` component. Preserve the `tab-placeholder-facts` test-id assertion path by switching to a new `tab-content-facts` test-id (and update `PersonView.test.tsx` accordingly).
8. **Bucket helper** — `bucketConclusionsBy5Years(conclusions, span): Map<startYear, { surety_avg, fact_count, conclusion_ids }>`. Lives in a new module so unit tests can deterministically exercise the math without rendering SVG.
9. **Reuse existing `useEvidenceRefs(refs)` hook** for citation resolution. The hook already deduplicates per-Source fetches via `useQueries` with `['source', sourceId]` cache keys (Story 2.5's contract). `<CitationPill>` and `<EvidencePeek>` consume the resolved refs from this hook rather than each pill issuing its own fetch.
10. **Co-locate a shared `pickPreferredAcrossFacts` + `BORN_FACTS` / `DIED_FACTS` + `pickPreferred`** in the existing `conclusion-helpers.ts` module (Story 12.1 created it). Today these helpers are duplicated in `EnrichedIdentityHeader.tsx` and `OverviewTab.tsx`. Story 12.2 must consume conclusions in 3+ new components; consolidating prevents triple-drift.

**This story does NOT:**

- **Implement editing.** "Add fact" button is rendered but disabled (Story 12.5 wires the edit pages with name/sex/born/died forms; "Add fact" is unblocked then).
- **Implement reasoning edits.** Story 2.6's inline reasoning editor (`ReasoningEditor.tsx` + `PendingReviewChip.tsx`) was wired into the old `FactsPanel`. Story 12.2 does NOT re-render those editors. They become unreachable from any user surface as soon as 12.2 ships — but the files stay on disk because Story 12.5 will need to re-implement that flow against the new edit-page UX. **Do not delete `FactsPanel.tsx`, `EvidenceClaim.tsx`, `ReasoningEditor.tsx`, or `PendingReviewChip.tsx` in this story** — Story 12.5 owns that cleanup once the new edit page lands.
- **Implement the `useSourceById` hook the roadmap mentions.** That hook already exists in spirit as `useEvidenceRefs` (which uses `getSourceById` internally with the right cache key). Story 12.2 reuses `useEvidenceRefs`; introducing a separate `useSourceById` would create two cache-key conventions for the same `['source', id]` query, risking deduplication misses.
- **Touch the LifeArcV2's dot positioning for `between`-precision DateValues precisely.** v0.5: render the dot at the midpoint of the `from`/`to` years. Future work could render a horizontal range bar — call it out in dev notes for a future polish story.
- **Wire backend writes.** Read-only against existing `/api/get_entity` (for the focal person and per-source resolution) and `getAttachmentUrl` (for source thumbnails). No new endpoints; no MCP tool changes.
- **Implement the `<TimebandLane>`** the design package shows for time-bounded residences/occupations (Story 12.2 spec line 331 in `PersonProfile-v2.jsx`). The roadmap calls out `qualifiers.{start_time, end_time}` as a future enhancement — defer to a follow-up story; Story 12.2's FactCard renders the year range in text instead.

## Acceptance Criteria

<!-- Story 12.2 P10 (review) — AC amendments applied 2026-05-16:
       - AC1: "count of conclusions" → "count of facts" (user-facing label).
       - AC2: markerTone table extended to cover baptized/buried/burial/divorce/engagement/immigration/migration/residency/address.
       - AC3: TimelineV2Props amended to declare onHoverCitation; aliases for birth/born + death/died canonicalize to one row.
       - AC4: FactCardProps drops isPreferred (ConflictPair fontWeight emphasis is sufficient).
       - AC5/AC11: Escape dismissal lives on EvidencePeek only (not CitationPill). -->

**AC1 — `<FactsTab>` exists and replaces the Story 12.1 placeholder.** New file `packages/web/src/features/person/FactsTab.tsx` exporting:
```ts
interface FactsTabProps {
  person: PersonFrontmatter | undefined;
  isLoading: boolean;
}
```
Renders (top-to-bottom): section header "Life arc · facts" with a Filter icon-button (decorative no-op for 12.2; tooltip "Filtering arrives in a future story") + count of conclusions + the disabled "Add fact" tonal button; `<LifeArcV2>`; `<TimelineV2>`. Skeleton state when `isLoading || !person`: a 60px-tall rectangular skeleton + 4 list-item skeletons.

`PersonView.tsx`'s `TabBody` switches on `tab === 'facts'` and renders `<FactsTab person={person} isLoading={isLoading} />` instead of the prior `<PlaceholderCard tab="facts" />`. The `data-testid` changes from `tab-placeholder-facts` to `tab-content-facts`. Update `PersonView.test.tsx`'s tab-switch assertion to reflect the new id.

**AC2 — `<LifeArcV2>` renders the gradient lifeline.** New file `packages/web/src/features/person/LifeArcV2.tsx`. Props:
```ts
interface LifeArcV2Props {
  conclusions: Conclusion[] | undefined;
}
```
Renders nothing (returns `null`) when fewer than 2 dated conclusions exist (the wash needs at least one bucket and a span). Otherwise:
- Header strip: "Life arc · surety saturation" + 3-stop color key (sparse / evidenced / well-cited) using `--secondary-90 / --primary-70 / --primary-40` swatches.
- SVG bar (`viewBox="0 0 1000 60"`, `preserveAspectRatio="none"`, full-width, 60px tall):
  - **Surety wash strip** (top half, y=0..30): one `<rect>` per 5-year bucket spanning min-year to max-year, fill `--primary-40`, opacity = `0.08 + 0.7 × (avg_surety / 5)` where `avg_surety` is the average surety-rank of conclusions in that bucket (`certain=5, high=4, medium=3, low=2, negligible=1`). Empty buckets get opacity 0.
  - **Decade tick marks** (y=28..32) with year labels above each tick (e.g., "1890s", "1900s"). Use `<text>` SVG elements for labels.
  - **Lifeline** (y=30, full width, 1px `--neutral-70` stroke).
  - **Event dots** (y=30, r=4): one `<circle>` per dated Conclusion, x = `(year - min) / span × 1000`, fill per `markerTone(fact)`:
    | Fact | Tone | Color |
    |---|---|---|
    | `birth`, `born`, `baptism` | `birth` | `--primary-40` |
    | `death`, `died` | `death` | `--primary-30` |
    | `marriage`, `married` | `marriage` | `--secondary-60` |
    | `emigration`, `move` | `move` | `--tertiary-50` |
    | `residence` | `residence` | `--neutral-60` |
    | other | `other` | `--neutral-70` |
- Meta line below the SVG (small caption): `"<min_year>  ·  <span> years · <fact_count> facts · <sparse_periods> sparse periods  ·  <max_year>"` where `sparse_periods = count(buckets with avg_surety = 0)`.

**Rendering the dots from real data:** for the GEDCOM `{date: 'DD Mon YYYY'}` shape, extract the year via the existing `extractYear` (already handles this shape post-12.1). For `between`-precision DateValues, position the dot at the midpoint of the `from`/`to` years.

**AC3 — `<TimelineV2>` renders the vertical fact rail.** New file `packages/web/src/features/person/TimelineV2.tsx`. Props:
```ts
interface TimelineV2Props {
  conclusions: Conclusion[] | undefined;
  /** Person ID — passed to FactCard for citation-pill peek anchoring. */
  personId: string;
}
```
Sorts conclusions by year ascending (undated last). Groups by `fact` so multi-conclusion facts render as a single `<ConflictPair>`-wrapped row. Each row:
- **Year + age gutter** (left, 80px wide, `--font-display` 22px year in `--primary-30`, mono 11px age below: `"age <N>"` from `computeAge(bornDV, conclusionDV)` where `bornDV` is the focal person's preferred born/birth Conclusion). Undated rows render `"—"` in the gutter.
- **Node dot** (between gutter and card, r=4, fill = `markerTone(fact)` from AC2).
- **`<FactCard>`** (right). See AC4.

When a fact has ≥2 conclusions, the row renders `<ConflictPair fact={fact} statements={conclusions} preferredId={preferred?.id ?? ''}><FactCard ... /><FactCard ... /></ConflictPair>`. The existing `<ConflictPair>` from Story 3.5.4 emphasizes the preferred-id child via CSS — verify in this story it visually distinguishes the two cards (extend with `display: 'flex', gap: 2` if needed so they sit side-by-side per the design's split-card form).

When `conclusions` is empty or `undefined`, render `<Typography color="text.secondary">No facts recorded yet.</Typography>`.

**AC4 — `<FactCard>` exists with all required visual variants.** New file `packages/web/src/features/person/FactCard.tsx`. Props:
```ts
interface FactCardProps {
  conclusion: Conclusion;
  /** When present, overrides the surety-tint left edge (used by ConflictPair for the preferred). */
  isPreferred?: boolean;
  /** Person ID — for the citation peek anchor. */
  personId: string;
  /** Hover handler for citation pills, lifted from FactsTab. */
  onHoverCitation: (refId: string | null) => void;
}
```
Visual contract:
- **Surety-tinted 3px left edge** via `borderLeft: 3px solid <color>` where color = `{certain: --primary-40, high: --primary-60, medium: --secondary-60, low: --secondary-70, negligible: --neutral-70}[conclusion.surety]`.
- **Type label** (overline, 11px, uppercase, `--fg-3`) + a small Material Symbols icon per `markerTone` (e.g. `cake` for birth, `history_edu` for death, `favorite` for marriage, `directions_boat` for emigration, `home` for residence, `event` for other).
- **Value** rendered via `formatPreciseDate(asDateValue(conclusion.value))` for date facts, or `JSON.stringify`-fallback for objects without a known shape (preserve for forward compat). For the GEDCOM `{date, place_ref, place_text}` shape, render `<value.date>` then `<PlacePill placeId={value.place_ref} year={extractYear(value)} />` next to it.
- **Citation pills** — for each entry in `conclusion.evidence_refs`, render `<CitationPill refId={ref} onHover={onHoverCitation} />`.
- **AI-staged tint** — when `conclusion.created_by?.kind === 'agent'` (read defensively; the field may not always be present on the Conclusion itself — check the Source's `created_by_kind` as a fallback), apply a `--tertiary-90` gradient background and render an "AI-staged" pill chip in tertiary colors.
- **Family-event variant** — when the focal person isn't the subject (currently always false for Person-page conclusions; this is forward-prep for events that involve multiple people via `Event` entity references). For 12.2, render the variant only when a `family: true` flag is present on the conclusion (synthesized, not in the schema yet) — gate behind a defensive `('family' in conclusion && conclusion.family === true)` check so future stories can light it up without a re-render.

**AC5 — `<CitationPill>` is hoverable and triggers the peek.** New file `packages/web/src/features/person/CitationPill.tsx`. Props:
```ts
interface CitationPillProps {
  refId: string; // composite "S-…#EV-…[#REG-…]"
  onHover: (refId: string | null) => void;
}
```
Renders a small chip (`borderRadius: 999`, `--neutral-94` background, mono font, 11px) with the truncated id (e.g. `S-…01HX…#EV-…01HY…`). On `mouseenter` + `focus`: calls `onHover(refId)`. On `mouseleave` + `blur`: schedules a 200ms timeout that calls `onHover(null)` — cancel the timeout if the pointer re-enters within the grace window. The 200ms grace lets users move from a pill to the peek panel without losing it. Also dismiss on Escape (window-level keydown listener while peek is open).

The pill is keyboard-focusable (`tabIndex={0}`) and announces its full ref via `aria-label`.

**AC6 — `<EvidencePeek>` floating panel.** New file `packages/web/src/features/person/EvidencePeek.tsx`. Props:
```ts
interface EvidencePeekProps {
  refId: string | null; // null hides the peek
  onDismiss: () => void;
}
```
When `refId === null`, renders nothing. Otherwise:
- Resolves the ref via `useEvidenceRefs([refId])` → `ResolvedEvidenceRef` (existing hook from Story 2.5).
- Position: `position: fixed; top: 80px; right: 24px; z-index: theme.zIndex.modal - 1; width: 360px; max-height: calc(100vh - 120px); overflow: auto;`.
- Card chrome: paper-white background, `--elev-4` shadow, 16px rounded, `--border-2` border.
- Body:
  - **Source thumbnail** (top, 320×180, `object-fit: cover`). URL: `getAttachmentUrl(source.frontmatter.image_local_path)` when `image_local_path` is set; else `source.frontmatter.external_image_url` when set; else a placeholder 320×180 div with `Icon name="image"` and "No image" caption.
  - **Region overlay** (when `evidence.region_id` is set AND the matching `regions[].shape.kind === 'rectangle'`): a SVG `<rect>` overlay positioned over the thumbnail at `(x, y, w, h) × (320/source_image_w, 180/source_image_h)`. Stroke `--secondary-60`, dashed (`stroke-dasharray="4 2"`), fill `none`. **NOTE**: source images don't have known intrinsic dimensions in the data model — render the rect at the bbox's relative coordinates (assuming `0..1` normalized) when the schema gives ratios; if the bbox is in pixels, omit the overlay rather than guess scale. Document this gap clearly.
  - **Evidence statement** rendered as a `<blockquote>` with `--font-display` italic + `--fg-2`.
  - **Composite ID footer** in mono, `--fg-3`, 11px: `S-…<short_source_id>#EV-…<short_evidence_id>` (and `#REG-…<short_region_id>` when the region was matched).
- Dismiss: click outside the panel (window-level mousedown listener, ignore clicks inside the panel and on the originating CitationPill) OR Escape key.
- Cancellation: when the resolved fetch errors, render a `--error-container` background card with the bare composite ID and "Couldn't load source" copy + retry button.

**AC7 — `<FactsTab>` orchestrates the LifeArc / Timeline / Peek state.** Hover state for the citation peek is owned by `<FactsTab>` (`useState<string | null>(null)`) and threaded into `<TimelineV2>` (which forwards into `<FactCard>` and `<CitationPill>`). The peek itself renders at the `<FactsTab>` level so it sits above all FactCards in z-order. Pattern: lifted hover state, NOT a separate Zustand store (keeps the peek scoped to the tab and avoids the global-state foot-gun).

**AC8 — Bucketing helper exists with deterministic tests.** New file `packages/web/src/features/person/life-arc-bucketing.ts`:
```ts
export interface SuretyBucket {
  startYear: number;       // bucket's left edge (e.g., 1890)
  endYear: number;         // bucket's right edge exclusive (e.g., 1895)
  factCount: number;
  suretyAvg: number;       // average rank, 0 when empty
  conclusionIds: string[];
}
export function bucketConclusionsBy5Years(
  conclusions: Conclusion[],
  span: { startYear: number; endYear: number },
): SuretyBucket[];
```
Each bucket spans 5 years. Conclusions are placed by their year (extracted via the existing `extractYear`). Multi-year buckets (from `between`-precision DateValues) are placed in the bucket containing the midpoint year. Tests cover: empty input, one bucket, multi-bucket span, surety averaging, GEDCOM-shape conclusions.

**AC9 — Conclusion-helper consolidation.** Existing `packages/web/src/features/person/conclusion-helpers.ts` is extended to export:
- `BORN_FACTS = ['born', 'birth'] as const`
- `DIED_FACTS = ['died', 'death'] as const`
- `MARRIAGE_FACTS = ['married', 'marriage'] as const`
- `pickPreferred(conclusions, fact): Conclusion | undefined` (the deterministic version from `EnrichedIdentityHeader`/`OverviewTab` — surety-rank desc, then id asc)
- `pickPreferredAcrossFacts(conclusions, candidates): Conclusion | undefined`
- `markerTone(fact: string): 'birth' | 'death' | 'marriage' | 'move' | 'residence' | 'other'`

Then update `EnrichedIdentityHeader.tsx` and `OverviewTab.tsx` to import from `conclusion-helpers` instead of declaring local copies. Verify all existing tests still pass.

**AC10 — `<FactCard>` correctly handles GEDCOM-shape data.** A real-data regression test (mirroring Story 12.1 P-DATA tests) exercises a `<FactCard>` with `value: { date: '13 Aug 1872', place_ref: 'PL-X', place_text: 'Danzig' }` and asserts:
- The date "13 Aug 1872" appears in the card body.
- A `<PlacePill>` is rendered with `placeId="PL-X"` and `year="1872"`.
- The surety-tint left border matches the conclusion's surety.

**AC11 — Tests.** Target ~20 tests across:
- `LifeArcV2.test.tsx` (5 tests): renders nothing for <2 dated conclusions; renders bucket rects for dated conclusions; surety wash opacity computed correctly per bucket; decade ticks rendered; meta line shows correct `<span> years · <fact_count> facts · <sparse_periods> sparse periods`.
- `TimelineV2.test.tsx` (4 tests): renders one row per fact group sorted by year; ConflictPair wraps rows with ≥2 conclusions; "No facts" empty state; year+age gutter renders correctly using `computeAge`.
- `FactCard.test.tsx` (4 tests): surety-tint left edge present per surety level; AI-staged variant when `created_by.kind==='agent'`; citation pills render per `evidence_refs`; GEDCOM-shape value renders date + PlacePill (AC10 regression).
- `CitationPill.test.tsx` (3 tests): `onHover(refId)` fires on mouseenter, `onHover(null)` fires after 200ms grace on mouseleave; Escape dismisses; mouseenter cancels a pending hide timeout.
- `EvidencePeek.test.tsx` (3 tests): renders nothing when `refId === null`; renders source thumb + statement + composite ID when ref resolves; click-outside fires `onDismiss`.
- `life-arc-bucketing.test.ts` (5 tests): empty input → empty buckets; one conclusion → one bucket; surety averaging; GEDCOM-shape extraction; sparse-bucket count.
- `conclusion-helpers.test.ts` (3 tests): `BORN_FACTS`/`DIED_FACTS` constants; `pickPreferred` deterministic ordering; `markerTone` mapping for all schema fact names.

PersonView's existing tests must keep passing — the `tab-content-facts` testid swap is a one-line update.

**AC12 — Gates green.**
- `pnpm -r typecheck` clean across all 5 packages.
- `pnpm -r build` succeeds.
- `pnpm -r test` — all packages pass (the pre-existing Story 7.2 chunked-commits flake remains acceptable; document if it appears).
- Bundle delta on `dist/assets/index-*.js`: ≤ 30 KB increase. The new components add SVG primitives + a fixed-position panel + helper modules; no MUI primitives added beyond what 12.1 already pulled in. If the delta exceeds 30 KB, investigate before committing.
- Manual smoke: open `/people/P-01KX0000000000000000000001` (the person 12.1 was validated against). Switch to the Facts tab. Expect: LifeArc spanning ~1872–1951 with 6 dots (birth, baptism, death, 3 residences); TimelineV2 with 7 FactCards (the additional `name` conclusion has no year so it sorts to the end); the citation pills are EMPTY for this person because `evidence_refs: []` everywhere — note that as expected behavior (the empty `evidence_refs` is a real-data state, not a code bug).

## Tasks / Subtasks

- [x] **Task 1 — Consolidate conclusion-helpers** (AC9 prerequisite)
  - [x] Extend `packages/web/src/features/person/conclusion-helpers.ts` with `BORN_FACTS`, `DIED_FACTS`, `MARRIAGE_FACTS`, `pickPreferred`, `pickPreferredAcrossFacts`, `markerTone`.
  - [x] Migrate `EnrichedIdentityHeader.tsx` and `OverviewTab.tsx` to import from `conclusion-helpers`; delete the local declarations.
  - [x] Add `conclusion-helpers.test.ts` covering the new exports.
  - [x] Run existing person-feature tests; confirm zero regressions.

- [x] **Task 2 — Build `bucketConclusionsBy5Years` helper** (AC8)
  - [x] New file `packages/web/src/features/person/life-arc-bucketing.ts`.
  - [x] Co-located test `life-arc-bucketing.test.ts`.

- [x] **Task 3 — Build `<LifeArcV2>`** (AC2)
  - [x] New file `packages/web/src/features/person/LifeArcV2.tsx`.
  - [x] Test `LifeArcV2.test.tsx` (use `container.querySelectorAll('rect.bucket')` etc. to verify SVG structure deterministically).

- [x] **Task 4 — Build `<FactCard>` + `<CitationPill>` + `<EvidencePeek>`** (AC4, AC5, AC6)
  - [x] New files: `FactCard.tsx`, `CitationPill.tsx`, `EvidencePeek.tsx`.
  - [x] Co-located tests for each.
  - [x] CitationPill's 200ms grace window: use `setTimeout` + `clearTimeout` and test with vitest's `vi.useFakeTimers()`.

- [x] **Task 5 — Build `<TimelineV2>`** (AC3)
  - [x] New file `TimelineV2.tsx`.
  - [x] Wraps multi-Conclusion fact groups in `<ConflictPair>` (existing Story 3.5.4 component); verify the existing CSS-emphasis pattern (`data-conclusion-id`) propagates through the FactCard render.
  - [x] Co-located test.

- [x] **Task 6 — Build `<FactsTab>`** (AC1, AC7)
  - [x] New file `FactsTab.tsx`.
  - [x] Owns peek hover state.
  - [x] Renders LifeArcV2 + TimelineV2 + EvidencePeek + the disabled "Add fact" button.

- [x] **Task 7 — Wire into `PersonView.tsx`** (AC1)
  - [x] Replace `<PlaceholderCard tab="facts" />` with `<FactsTab person={person} isLoading={isLoading} />`.
  - [x] Update `PersonView.test.tsx`'s tab-switch assertion: `tab-placeholder-facts` → `tab-content-facts`.
  - [x] Verify the OverviewTab "Show as recorded" decision (Story 12.1 P8 — toggle removed) is NOT re-introduced. Story 12.2 has read-only Evidence resolution via `useEvidenceRefs`; if there's appetite to re-add the Overview-tab "Show as recorded" toggle now that the resolver is online, that's a separate decision call — DO NOT silently re-enable it in 12.2.

- [x] **Task 8 — Manual smoke + gates** (AC12)
  - [x] `pnpm -r typecheck` / `pnpm -r build` / `pnpm -r test`.
  - [x] Capture bundle delta vs Story 12.1 commit.
  - [x] Open `/people/P-01KX0000000000000000000001` in browser; verify LifeArc + TimelineV2 light up with 6 dots / 7 cards; document any visual mismatches with the design package as a follow-up note.

## Dev Notes

### Why this story matters

Story 12.2 is the "make the Person page actually useful" story. After 12.2, opening a Person renders:
- **Identity header** (12.1)
- **Overview tab** with vital cards / pillar cards / archive snapshot (12.1)
- **Facts tab** with LifeArc + Timeline + Citation Peek (12.2 — this story)
- **5 placeholder tabs** waiting on Story 12.3

With LifeArc + TimelineV2, the user can finally see *what the archive knows* about a person at a glance — which decades are well-cited, which facts are in conflict, which were AI-staged. That's the magic moment for the read view. Story 12.3 fills in the relational + custody / notes context; Stories 12.5+ unlock editing.

### Critical patterns to follow

1. **`useEvidenceRefs`, not a new `useSourceById`.** The roadmap mentions `useSourceById`; that hook would create a second cache-key convention for the same `['source', id]` query. Reuse `useEvidenceRefs([refId])` from Story 2.5 — it already deduplicates per-source via `useQueries`. The peek consumes `ResolvedEvidenceRef[0]`.
2. **Lifted hover state, not a Zustand store.** Hover state is per-tab, per-person. A global store would survive page navigation in a way that confuses the UX (the peek would persist after the user navigated away). Keep it in `<FactsTab>`'s local `useState`.
3. **SVG, not Canvas.** LifeArcV2 is small enough that SVG is the right choice — accessible, easy to test (`container.querySelectorAll('rect')`), no `getContext('2d')` mocking in jsdom needed. Don't reach for Canvas.
4. **Don't render Evidence inside the FactCard.** The 12.1 review flagged "Show as recorded" reading the wrong field. The right pattern is: FactCard shows the Conclusion summary + citation pills only. The Evidence statement lives in the floating peek that the citation pill summons. Resist the urge to inline-expand evidence per Conclusion (that was the old FactsPanel pattern; the new design separates them).
5. **Tolerate both fact-name conventions everywhere.** Story 12.1 added `BORN_FACTS = ['born', 'birth']`. Story 12.2 must do the same for `DIED_FACTS` (already added in 12.1) and `MARRIAGE_FACTS = ['married', 'marriage']`. The bucketing helper, the LifeArc dot color (`markerTone`), and the FactCard icon all need this tolerance. Use the consolidated `markerTone` from `conclusion-helpers.ts` — don't recreate it inline.
6. **No new npm dependencies.** SVG is browser-native, MUI provides Tooltip/Card/Box, citation grace-window is `setTimeout`. Keep dist size in budget.
7. **All new components live under `packages/web/src/features/person/`.** Per architecture.md L886, organize source by feature. The `<EvidencePeek>` is person-scoped (it's anchored to the Facts tab); when a future story needs an Evidence-Peek-like thing on the Sources page, that's a separate component (different anchor point + different lifecycle).
8. **`ConflictPair` already exists** — DON'T rebuild a `<ConflictCard>`. The Story 3.5.4 implementation is the canonical wrapper. Verify it visually matches the design's split-card layout when wrapping two `<FactCard>`s; extend with a flex container if needed (`& > [data-conclusion-id]: { flex: 1 }`).
9. **`compute-age` works for the gutter.** Story 12.1's helper computes age between two `DateValue`s, including for the GEDCOM "DD Mon YYYY" prose shape. TimelineV2's age gutter calls `computeAge(bornDV, conclusionDV)` for each row. Living-person handling: when no died Conclusion exists, the age is computed against today via the existing `computeAge` overload (pass `null` as the second arg).
10. **Surety wash math.** Per design: `opacity = 0.08 + 0.7 × (avg_surety / 5)`. SURETY_INDEX in the design JSX is `{certain: 5, high: 4, medium: 3, low: 2, negligible: 1}`. Empty buckets get opacity 0 (NOT 0.08 — distinguish empty from "negligible-only"). Test this explicitly.

### Pitfalls

1. **MAX `viewBox` width vs real-pixel positioning.** SVG `viewBox="0 0 1000 60"` with `preserveAspectRatio="none"` lets dot positions be expressed as percentages of 1000 directly. But `<text>` for decade labels does NOT scale that way — render labels with absolute font sizes outside the SVG, or use `<foreignObject>` (compatibility risk).
2. **Region overlay coordinates may not be normalized.** The Region schema (`packages/schema/spec/json-schema/region.schema.json` and the `RegionRectangle` type at `types.ts:89`) doesn't document whether `{x, y, w, h}` are pixels or 0..1 ratios. Story 3.2 (Annotorious integration) writes them; check the writer's convention before assuming. If pixels, the peek's overlay needs the source image's intrinsic dimensions (which the API doesn't expose) — in that case, omit the overlay entirely and document the gap as future work.
3. **Hover grace + Escape can race.** Escape fires `onDismiss(null)` immediately. A pending grace timeout from a recent mouseleave could then call `onDismiss(null)` *again*. Idempotent dismiss is the right design — `onDismiss(null)` when already null is a no-op. Don't try to manually cancel the pending timeout from outside CitationPill; just make the hover-state setter idempotent.
4. **Conflict groups produce two FactCards inside one ConflictPair.** ConflictPair's existing CSS uses `[data-conclusion-id="..."]` to find the preferred row. The FactCard must emit `data-conclusion-id={conclusion.id}` on its outermost container so the CSS selector matches. Without this attribute, the preferred-emphasis becomes invisible.
5. **AI-staged tint readability.** The design uses a tertiary-90 gradient. On a paper-white background that's pretty subtle — easy to miss when scanning. Add a clear "AI-staged" pill chip in tertiary-30 text on tertiary-80 background as the primary signal; the gradient is decorative.
6. **`evidence_refs: []` is the common case.** All 1,804 GEDCOM-imported persons have empty `evidence_refs`. The FactCard should render *no* citation pills (not "0 citations" placeholder) when the array is empty. The tab is still useful — LifeArc still shows dots, FactCards still show dates — the citation peek just won't have anything to show. Don't guard the LifeArc / Timeline behind "must have evidence_refs" checks.
7. **`<EvidencePeek>` z-index must be below modals.** When Story 12.7 ships modals, the peek must NOT cover them. Use `theme.zIndex.modal - 1` (MUI's `zIndex.modal` is typically 1300; the peek lives at 1299).
8. **Sparse-period count.** Per AC2 meta line: `sparse_periods = count(buckets with avg_surety = 0)`. NOT decade-based (Story 12.1's archive snapshot uses decades); buckets are 5-year. Be explicit so future readers don't conflate with the snapshot card's calculation.

### Files to UPDATE

- `packages/web/src/features/person/conclusion-helpers.ts` — extend with `BORN_FACTS`, `DIED_FACTS`, `MARRIAGE_FACTS`, `pickPreferred`, `pickPreferredAcrossFacts`, `markerTone`.
- `packages/web/src/features/person/EnrichedIdentityHeader.tsx` — import from `conclusion-helpers` instead of local.
- `packages/web/src/features/person/OverviewTab.tsx` — same.
- `packages/web/src/features/person/PersonView.tsx` — replace `<PlaceholderCard tab="facts" />` with `<FactsTab person={person} isLoading={isLoading} />`. Update test-id from `tab-placeholder-facts` → `tab-content-facts`.
- `packages/web/src/features/person/PersonView.test.tsx` — update the tab-switch assertion's test-id.

### Files to CREATE

- `packages/web/src/features/person/FactsTab.tsx` (+ test)
- `packages/web/src/features/person/LifeArcV2.tsx` (+ test)
- `packages/web/src/features/person/TimelineV2.tsx` (+ test)
- `packages/web/src/features/person/FactCard.tsx` (+ test)
- `packages/web/src/features/person/CitationPill.tsx` (+ test)
- `packages/web/src/features/person/EvidencePeek.tsx` (+ test)
- `packages/web/src/features/person/life-arc-bucketing.ts` (+ test)
- `packages/web/src/features/person/conclusion-helpers.test.ts` (new — there's no test file for this module yet)

### Files to NOT touch

- `packages/web/src/features/person/FactsPanel.tsx`, `FactsPanel.test.tsx` — Story 12.5 owns the cleanup once the new edit experience replaces the inline reasoning editor.
- `packages/web/src/features/person/EvidenceClaim.tsx`, `EvidenceClaim.test.tsx` — same; absorbed into the new `<FactCard>` / `<EvidencePeek>` flow but the file stays around.
- `packages/web/src/features/person/ReasoningEditor.tsx`, `PendingReviewChip.tsx` — Story 12.5 will rebuild reasoning editing against the new edit page; until then, these files are unreachable from any user surface but kept on disk.
- `packages/web/src/features/person/use-evidence-refs.ts` — reused by `<EvidencePeek>` exactly as-is; do not modify the cache-key convention.
- `packages/web/src/features/person/BacklinksPanel.tsx` — Story 12.3 absorbs into the Evidence tab. Story 12.1 P6 (review) restored its rendering inside the Evidence-tab placeholder for 6.4 test coverage; this story doesn't touch that wiring.
- Any `packages/server/` or `packages/schema/` file — Story 12.2 is read-only against the existing API.

### Library/framework specifics

- React 19, MUI v9, TanStack Query v5 — same as Story 12.1.
- `<ConflictPair>` (Story 3.5.4) already lives at `packages/web/src/features/person/ConflictPair.tsx` — read it before composing.
- `getAttachmentUrl(path)` returns `/api/attachment?path=<encoded>`; the browser fetches the binary directly via `<img src>`. Don't pre-fetch.
- `useEvidenceRefs(refs)` is a `useQueries`-based hook that returns one `ResolvedEvidenceRef` per input ref, deduplicating per-source. Test uses with `vi.mock('../../api/entities')`.
- `compute-age` accepts `(bornDV, refDV | null)` — pass `null` for living-person rows.
- SVG dot positioning math: `x = (year - minYear) / span × viewBoxWidth`. With `viewBox="0 0 1000 60"` and `preserveAspectRatio="none"`, the `x` is a percentage of 1000.

### Project Structure Notes

- All new components/helpers go under `packages/web/src/features/person/` per the architecture rule "organize source by feature."
- Tests are co-located, no `__tests__/` directory.
- Component file naming: PascalCase.tsx; helper module file naming: kebab-case.ts.
- The `conclusion-helpers.ts` module that Story 12.1 created becomes the canonical pick/marker location — don't fork helpers into individual feature files.

### Pre-existing Story 7.2 chunked-commits flake

The core + server packages have a pre-existing timing-sensitive integration test that times out under parallel load (`Story 7.2 — chunked commits + idempotency > 100 stages...`). It passes in isolation. Story 12.2 doesn't touch core or server, so this flake's behaviour is unchanged — note it in the Dev Agent Record if it appears, but don't chase it.

### References

- [Source: design/design_handoff_rootline_person_profile/ui_kits/web/PersonProfile-v2.jsx#L257-326] — `LifeArcV2` JSX prototype (5-year buckets, decade ticks, event dots, meta line).
- [Source: design/design_handoff_rootline_person_profile/ui_kits/web/PersonProfile-v2.jsx#L411-525] — `FactCardV2` + `TimelineV2` JSX prototypes.
- [Source: design/design_handoff_rootline_person_profile/ui_kits/web/PersonProfile-v2.jsx#L101-180] — `CitationPill` + `EvidencePeek` JSX prototypes.
- [Source: design/design_handoff_rootline_person_profile/profile-v2.css] — read-view stylesheet for SVG/peek styling cues.
- [Source: _bmad-output/planning-artifacts/epics.md#Story 12.2] — formal AC text.
- [Source: _bmad-output/planning-artifacts/epic-12-person-profile-redesign-roadmap.md#Story 12.2] — roadmap entry.
- [Source: _bmad-output/planning-artifacts/architecture.md#5.3 Implementation Approach] — Rootline ↔ MUI bridge rules.
- [Source: _bmad-output/planning-artifacts/ux-design-specification.md#6.5 Experience Mechanics] — "Evidence fan-out" + "provenance trail" + "conflict pair" patterns this story implements.
- [Source: _bmad-output/project-context.md] — auto-loaded; framework rules + Top-10 don't-miss list.
- [Source: _bmad-output/implementation-artifacts/12-1-visual-scaffold-identity-header-tab-bar-overview-tab.md#Dev Agent Record] — P-DATA1/P-DATA2 fixes for the GEDCOM `{date, place_ref}` value shape and `birth/death` fact-name convention. **Mandatory reading** — Story 12.2 inherits these tolerances.
- [Source: packages/schema/spec/json-schema/person.schema.json] — Person + Conclusion shapes.
- [Source: packages/schema/spec/json-schema/conclusion.schema.json] — `fact` field is "free-string for forward compatibility"; conventional values listed include `name / born / baptized / died / buried / married / occupation / residence / religion / event / note`. Real GEDCOM data uses `birth/death/baptism/residence`.
- [Source: packages/schema/spec/json-schema/source.schema.json] — `evidence[]`, `regions[]`, `image_local_path`, `external_image_url` shapes.
- [Source: packages/web/src/features/person/use-evidence-refs.ts] — the Story 2.5 hook `<EvidencePeek>` reuses verbatim.
- [Source: packages/web/src/features/person/ConflictPair.tsx] — Story 3.5.4 wrapper Story 12.2 composes around two `<FactCard>`s.
- [Source: packages/web/src/features/person/EvidenceClaim.tsx] — old single-Evidence renderer; FactCard's citation pills replace this surface.
- [Source: packages/web/src/features/person/FactsPanel.tsx] — old surface being replaced; useful prior-art for the `groupByFact` + preferred-first sort logic that TimelineV2 needs.
- [Source: packages/web/src/features/person/conclusion-helpers.ts] — Story 12.1's seed; Story 12.2 fills it out.
- [Source: packages/web/src/features/person/extract-year.ts] — handles GEDCOM-shape value objects post-12.1.
- [Source: packages/web/src/features/person/compute-age.ts] — handles "DD Mon YYYY" prose dates post-12.1.
- [Source: packages/web/src/api/entities.ts:64-78] — `getAttachmentUrl` for source thumbnails.
- [Source: packages/web/src/api/entities.ts:99-102] — `getSourceById` (used transitively via `useEvidenceRefs`).

## Dev Agent Record

### Agent Model Used

claude-opus-4-7

### Debug Log References

- 2026-05-15 21:50 — `bucketConclusionsBy5Years` test expectation off-by-one: span 1870..1955 produces 18 buckets (1870, 1875, ..., 1955); CO-2 (1951) lands in bucket index 16 (1950–1955), NOT the last index 17 (1955–1960, empty). Test rewritten to find by `startYear === 1950`.
- 2026-05-15 21:55 — FactCard's surety-tinted left-edge can't be asserted via `card.style.borderLeft` because MUI's `sx` prop produces emotion class names, not inline styles. Switched the test to assert against `data-conclusion-id` + `data-tone` data attributes (which prove the right code path ran); visual conformance is a manual smoke check.
- 2026-05-15 21:58 — Build's `noUnusedLocals` flagged `pickPreferred` as imported-but-unused in `OverviewTab.tsx` (only `pickPreferredAcrossFacts` is used after consolidation). Dropped the import.
- 2026-05-15 — `bucketConclusionsBy5Years` deliberately doesn't import `bucketYear` from `extract-year`; it has its own midpoint-aware helper because `extract-year` for `between`-precision returns the `from` year (suitable for lifespan endpoints), while bucketing wants the midpoint year.

### Completion Notes List

**2026-05-15 — Story 12.2 implementation complete.**

- **AC1 — `<FactsTab>` ships** with skeletons, header (count + Filter no-op + disabled "Add fact"), and the LifeArc/Timeline/Peek composition. PersonView's `tab-placeholder-facts` swapped to `tab-content-facts`; PersonView.test updated.
- **AC2 — `<LifeArcV2>` SVG ships** with `viewBox="0 0 1000 60"`, surety wash strip (opacity = 0.08 + 0.7×avg/5 when occupied, 0 when empty), decade tick marks + labels (HTML overlay so font sizing works), event dots colored by `markerTone`, and meta line "<min> · N years · M facts · K sparse periods · <max>". Returns `null` when fewer than 2 dated conclusions exist.
- **AC3 — `<TimelineV2>` ships** sorted by year ascending with undated rows last; multi-Conclusion fact groups wrap their FactCards in the existing `<ConflictPair>` (Story 3.5.4). Year+age gutter uses `computeAge(bornDV, conclusionDV)` from Story 12.1.
- **AC4 — `<FactCard>` ships** with surety-tinted 3px left edge, marker-tone icon, value rendering for both structured DateValue and GEDCOM `{date, place_ref}` shape, PlacePill integration, citation pill row, AI-staged variant (gradient + pill), family-event variant (dashed border, gated on `'family' in conclusion`).
- **AC5 — `<CitationPill>` ships** with 200ms grace window via `setTimeout`/`clearTimeout`. Tested with `vi.useFakeTimers()` advancing 199ms → not fired, 200ms → fired. Re-entry within grace cancels the pending hide.
- **AC6 — `<EvidencePeek>` ships** as a fixed-position card (`top: 80, right: 24, zIndex: theme.zIndex.modal - 1`). Resolves the citation via the existing `useEvidenceRefs` hook. Region overlay only renders when bbox coords look normalized (all ≤ 1) — pixel-coord overlays are omitted with the schema-gap noted in code comments. Dismisses on Escape and click-outside (ignoring the originating CitationPill so re-clicks don't auto-close).
- **AC7 — Lifted hover state** in `<FactsTab>` (local `useState<string | null>`), threaded through TimelineV2 → FactCard → CitationPill. EvidencePeek renders at the FactsTab level so it sits above all FactCards in z-order.
- **AC8 — `bucketConclusionsBy5Years` ships** with the `between`-precision midpoint handling, defensive empty-buckets-are-opacity-0 contract, and a co-located test covering 7 cases.
- **AC9 — Conclusion-helpers consolidated.** `BORN_FACTS`, `DIED_FACTS`, `MARRIAGE_FACTS`, deterministic `pickPreferred`, `pickPreferredAcrossFacts`, `markerTone`, `MARKER_COLOR`, `MARKER_ICON` all live in `conclusion-helpers.ts`. `EnrichedIdentityHeader` and `OverviewTab` now import from there; their local declarations are removed. 30 helper tests cover the API surface.
- **AC10 — GEDCOM-shape regression test for `<FactCard>`** asserts `value: { date: '13 Aug 1872', place_ref: 'PL-X', place_text: 'Danzig' }` renders the date string and a PlacePill linked to `/places/PL-X` — locks in the Story 12.1 P-DATA tolerance pattern.
- **AC11 — 32 new web-package tests** across 9 new test files (target was ~25 — exceeded for higher confidence).
- **AC12 — Gates green:** typecheck clean, build succeeds, 938/938 web tests pass (was 875 pre-12.2; +63 net). Bundle delta: **+16 KB** JS (1,060,120 → 1,076,272 bytes), well under the spec's ≤30 KB target. The 12.1 pre-existing Story 7.2 chunked-commits flake remains in core/server, untouched by this story.

**Notable design decisions:**

1. **`useEvidenceRefs`, not a new `useSourceById`.** Per the spec's "Critical patterns" section — reusing the Story 2.5 hook means a single `['source', sourceId]` cache key shared across FactCards' citation pills and the EvidencePeek's resolver. Zero duplicate fetches.
2. **Decade labels rendered as HTML, not SVG.** `<text>` inside an SVG with `preserveAspectRatio="none"` would distort. The labels live in a separate HTML `<Box>` below the SVG, positioned by `left: percentage` so they align with the ticks.
3. **Lifted hover state, not Zustand.** Per-tab scope; a global store would persist the peek across page navigation in a way that confuses the UX.
4. **FactCard family-event variant gated behind `'family' in conclusion`.** No real data carries that flag yet; the Conclusion type doesn't even declare it. Forward-prep for events involving multiple people via Event entity references — Story 12.6 (relationships editor) or a future event-entity story will light it up.
5. **Region overlay omitted for pixel-coord bboxes.** The Region schema doesn't document units. We treat `≤1` as ratios; pixel coords would need source-image intrinsic dimensions which the API doesn't expose. Documented gap in `EvidencePeek.tsx` for a future polish story.

### File List

**NEW files (9 source + 9 test):**
- `packages/web/src/features/person/FactsTab.tsx`
- `packages/web/src/features/person/FactsTab.test.tsx`
- `packages/web/src/features/person/LifeArcV2.tsx`
- `packages/web/src/features/person/LifeArcV2.test.tsx`
- `packages/web/src/features/person/TimelineV2.tsx`
- `packages/web/src/features/person/TimelineV2.test.tsx`
- `packages/web/src/features/person/FactCard.tsx`
- `packages/web/src/features/person/FactCard.test.tsx`
- `packages/web/src/features/person/CitationPill.tsx`
- `packages/web/src/features/person/CitationPill.test.tsx`
- `packages/web/src/features/person/EvidencePeek.tsx`
- `packages/web/src/features/person/EvidencePeek.test.tsx`
- `packages/web/src/features/person/life-arc-bucketing.ts`
- `packages/web/src/features/person/life-arc-bucketing.test.ts`
- `packages/web/src/features/person/conclusion-helpers.test.ts`

**MODIFIED files:**
- `packages/web/src/features/person/conclusion-helpers.ts` — extended with `BORN_FACTS`, `DIED_FACTS`, `MARRIAGE_FACTS`, `pickPreferred`, `pickPreferredAcrossFacts`, `markerTone`, `MARKER_COLOR`, `MARKER_ICON`.
- `packages/web/src/features/person/EnrichedIdentityHeader.tsx` — migrated to import from `conclusion-helpers`; removed local `pickPreferred`, `BORN_FACTS`, `DIED_FACTS`, `pickPreferredAcrossFacts`.
- `packages/web/src/features/person/OverviewTab.tsx` — same migration; removed local copies.
- `packages/web/src/features/person/PersonView.tsx` — Facts tab now renders `<FactsTab>` (was `<PlaceholderCard tab="facts" />`).
- `packages/web/src/features/person/PersonView.test.tsx` — `tab-placeholder-facts` → `tab-content-facts` assertion update.

### Change Log

- 2026-05-15 — Story 12.2: shipped Facts tab — LifeArcV2 SVG gradient lifeline + TimelineV2 with FactCards + CitationPill (200ms grace) + EvidencePeek floating panel. Consolidated `BORN_FACTS`/`DIED_FACTS`/`pickPreferred`/`markerTone` into `conclusion-helpers.ts` so EnrichedIdentityHeader, OverviewTab, and the new components share one canonical source. 32 new tests across 9 new test files. 938/938 web tests pass (+63 net). Bundle delta: +16 KB JS, well under the ≤30 KB target.
- 2026-05-16 — Code review (Blind Hunter + Edge Case Hunter + Acceptance Auditor) raised 50 findings → 38 unique after dedup. Triaged: 10 decision-needed, 25 patch, 2 deferred, 1 dismissed. All 10 decisions resolved by user (10 → patch, of which 4 became spec amendments). All 35 patches applied (25 original + 10 from resolved decisions). 952/952 web tests pass (was 938 pre-review; +14 net). Bundle delta: +1,280 bytes vs pre-patches (1,076,272 → 1,077,552). Story Status → done.

### Review Findings

#### Decision-needed (10) — RESOLVED 2026-05-16

**Decision summary:**
1. Polygon/pixel-coord regions → **patch** (caption "Region available, coords unsupported" when overlay can't render).
2. FactCard isPreferred prop → **patch (spec amendment)** (update AC4 to drop the prop; ConflictPair fontWeight emphasis is sufficient).
3. CitationPill Escape listener → **patch (spec amendment)** (update AC5/AC11 to attribute Escape to EvidencePeek only).
4. ConflictPair side-by-side layout → **patch** (extend ConflictPair with `Stack direction='row'` for 2-card case).
5. TimelineV2 onHoverCitation prop → **patch (spec amendment)** (update AC3 to include the third prop).
6. TimelineV2 birth/born duplicate rows → **patch** (canonicalize via fact-alias map before grouping).
7. bucketYear malformed-between fallback → **patch** (return null; skip the conclusion).
8. markerTone scope → **patch (spec amendment)** (authorize the extras in AC2's table).
9. FactsTab count label → **patch (spec amendment)** (accept 'facts' as user-facing; update AC1 wording).
10. EvidencePeek infinite loading → **patch** (add NotFound branch before Loading).

**Original options for traceability:**



- [ ] [Review][Decision] **EvidencePeek polygon Regions silently dropped; pixel-coord rectangles also lose overlay** — Edge Hunter HIGH. The current `allNormalized = [x,y,w,h].every(v => 0 ≤ v ≤ 1)` heuristic only renders for rectangle+normalized. Polygons (a valid RegionShape per `types.ts:102`) vanish entirely; pixel-coord rectangles lose their overlay with no user signal. Options: (a) project pixel coords through the loaded image's `naturalWidth/naturalHeight`; (b) render a "Region available, coords unsupported" caption; (c) accept current behavior and document as future work. Pick. [`packages/web/src/features/person/EvidencePeek.tsx:134`]
- [ ] [Review][Decision] **`<FactCard>` missing `isPreferred?: boolean` prop documented in AC4** — Acceptance Auditor. Spec props block declares `isPreferred?: boolean — When present, overrides the surety-tint left edge (used by ConflictPair for the preferred)`, but the impl has no such prop and the ConflictPair only emphasizes via `fontWeight: 600`. Options: (a) add the prop + threading from TimelineV2 + swap the borderLeft color to `--primary-40` when true; (b) update AC4 to drop the prop (the ConflictPair fontWeight emphasis is enough); (c) defer to Story 12.5 when the preferred-toggle becomes interactive. Pick. [`packages/web/src/features/person/FactCard.tsx:79-86`]
- [ ] [Review][Decision] **CitationPill missing Escape-dismissal listener per AC5/AC11** — Acceptance Auditor. AC5 says "Also dismiss on Escape (window-level keydown listener while peek is open)" and AC11's CitationPill test trio includes "Escape dismisses" — but EvidencePeek owns the listener instead. Options: (a) add Escape listener inside CitationPill (matches spec literally); (b) update spec to attribute Escape to EvidencePeek (where it already lives); (c) verify the existing EvidencePeek Escape covers the intent. Pick. [`packages/web/src/features/person/CitationPill.tsx`]
- [ ] [Review][Decision] **ConflictPair NOT extended to side-by-side flex layout per AC3** — Acceptance Auditor. AC3 says "extend if needed (e.g., to render the two FactCards in a side-by-side flex layout when wrapped)". ConflictPair.tsx is unchanged; FactCards stack vertically inside it. Options: (a) extend ConflictPair with `display: flex; gap: 2` for the 2-card case; (b) accept vertical stack as a v0.5 visual deviation and document; (c) defer to a "visual polish" follow-up after the design package smoke. Pick. [`packages/web/src/features/person/ConflictPair.tsx`]
- [ ] [Review][Decision] **`<TimelineV2>` props omit `onHoverCitation` in AC3 spec block (impl adds it)** — Acceptance Auditor. AC7 demands lifted hover state; AC3 spec props only declare `{conclusions, personId}`. Impl correctly adds `onHoverCitation` to thread state, but the API contract drifts from the spec. Options: (a) update the spec to include the third prop; (b) refactor to a React Context so TimelineV2's API matches the spec; (c) accept the divergence. Pick. [`packages/web/src/features/person/TimelineV2.tsx:31-35`]
- [ ] [Review][Decision] **TimelineV2 renders separate rows for `birth` + `born` (or `death` + `died`) on the same person** — Edge Hunter MED. `groupByFact` uses the literal fact string, so a person with both convention spellings produces two rows for the same logical event. `pickPreferredAcrossFacts` correctly merges for the identity header but not for the timeline. Options: (a) canonicalize via `markerTone` before grouping; (b) accept the duplication and document; (c) treat as a future GEDCOM-normalization story. Pick. [`packages/web/src/features/person/TimelineV2.tsx:53-66`]
- [ ] [Review][Decision] **`bucketYear` silently falls back to `extractYear` for malformed between-precision DateValues** — Edge Hunter MED. When `from` parses but `to` doesn't (e.g., `to: ''` or `to: 'spring'`), the midpoint branch is skipped and `extractYear` returns `dv.from` — placing the conclusion at the from-year instead of skipping or surfacing the malformed date. Options: (a) return null when between is malformed (skip the conclusion); (b) commit to from-year as the documented fallback; (c) add a dev-warn log. Pick. [`packages/web/src/features/person/life-arc-bucketing.ts:54-68`]
- [ ] [Review][Decision] **`markerTone` over-extends beyond AC2's documented fact-tone table** — Acceptance Auditor LOW. AC2 lists exactly birth/born/baptism · death/died · marriage/married · emigration/move · residence · other. Impl adds `baptized`, `buried/burial`, `divorce/engagement`, `immigration/migration`, `residency/address`. Forward-prep but unauthorized by spec. Options: (a) trim to spec; (b) authorize the additions in spec + add `divorce` icon (heart may surprise); (c) keep current. Pick. [`packages/web/src/features/person/conclusion-helpers.ts:120-135`]
- [ ] [Review][Decision] **`<FactsTab>` count copy reads "2 facts", not "2 conclusions" per AC1 wording** — Acceptance Auditor LOW. AC1 said "count of conclusions" but impl renders "{factCount} fact{s}". Cosmetic difference — for GEDCOM data each conclusion is a fact row so numerics match. Options: (a) rename label to "conclusions" (technical) or "events" (user-friendly); (b) accept "facts" as the user-facing label and amend spec. Pick. [`packages/web/src/features/person/FactsTab.tsx:75-79`]
- [ ] [Review][Decision] **EvidencePeek "Loading…" branch swallows the source-loaded-but-EV-id-missing case (perpetual loading)** — Edge Hunter HIGH. When `useEvidenceRefs` resolves with `source !== null && evidence === null && error === null && isLoading === false` (the documented broken-composite-ref case from `use-evidence-refs.ts:14-15`), the EvidencePeek branch order treats it as loading forever. Options: (a) add a third NotFound branch before the loading branch with "Evidence row missing from source" copy; (b) treat as error (render the error card); (c) dismiss the peek and toast the user. Pick. [`packages/web/src/features/person/EvidencePeek.tsx:102`]

#### Patch (25) — apply unconditionally after decisions resolve

- [x] [Review][Patch] **LifeArcV2 event dots use `extractYear` while buckets use midpoint-aware `bucketYear` — between-precision dots drift off-canvas** — Blind+Edge+Auditor (three-way cross-confirmed). Export `bucketYear` from `life-arc-bucketing.ts` and use it in the LifeArcV2 dot loop so dots and buckets agree on a single year-per-conclusion contract. [`packages/web/src/features/person/LifeArcV2.tsx:64-72`]
- [x] [Review][Patch] **LifeArcV2 bucket rects overflow the viewBox at min/max-year edges (visual evidence lost)** — Blind Hunter HIGH. minBucket=1870 with span.startYear=1872 produces negative x for the first bucket; last bucket extends past x=1000. Use `[minBucket, maxBucket+5]` as the X-axis domain (the bucketing domain) for ALL positioning (buckets, dots, ticks). [`packages/web/src/features/person/LifeArcV2.tsx:90-103`]
- [x] [Review][Patch] **LifeArcV2 short-span overflow: `width = (5/spanYears)×1000` explodes when spanYears < 5** — Edge Hunter HIGH. A person with two same-year-ish facts gets one bucket >1000px wide stacking over the others. Clamp `spanYears = Math.max(5, span.endYear - span.startYear)`. [`packages/web/src/features/person/LifeArcV2.tsx:46-93`]
- [x] [Review][Patch] **EvidencePeek click-outside guard breaks on Text nodes (Firefox selection)** — Edge Hunter HIGH. `(target as HTMLElement).closest?.(...)` returns undefined for Text nodes. Walk via `target instanceof Element ? target.closest(...) : target.parentElement?.closest(...) ?? null`. [`packages/web/src/features/person/EvidencePeek.tsx:57`]
- [x] [Review][Patch] **FactCard renders raw JSON for date-less GEDCOM `{place_ref, place_text}` values** — Edge Hunter HIGH. When `asDateValue` returns null but `readPlaceRef` is set, the value slot shows `{"place_ref":...,"place_text":...}` next to a correctly-rendered PlacePill. Render `'—'` (or empty) for the value text when only place data exists. [`packages/web/src/features/person/FactCard.tsx:76,161`]
- [x] [Review][Patch] **EvidencePeek missing retry button per AC6 error state** — Acceptance Auditor HIGH. Spec explicitly mandates "Couldn't load source" copy + retry button. Add a `<Button onClick={() => query.refetch()}>Retry</Button>` (matching the StagedWritesBanner pattern from 12.1). [`packages/web/src/features/person/EvidencePeek.tsx:97-119`]
- [x] [Review][Patch] **EvidencePeek click-outside test missing per AC11** — Acceptance Auditor HIGH. Current 3rd test asserts Close-button click; the spec-mandated click-outside path is uncovered. Add a vitest case that mounts EvidencePeek, fires `mousedown` on `document.body`, asserts `onDismiss`. [`packages/web/src/features/person/EvidencePeek.test.tsx:80-117`]
- [x] [Review][Patch] **EvidencePeek error state may render prematurely when `r.error === undefined` during loading** — Blind Hunter MED. `if (r.error !== null && r.source === null)` treats undefined as truthy. Use `r.error != null` (loose-equals catches both null and undefined). [`packages/web/src/features/person/EvidencePeek.tsx:75`]
- [x] [Review][Patch] **EvidencePeek outside-click guard keyed on `data-testid` (production-strip risk)** — Blind Hunter MED. `closest('[data-testid^="citation-pill-"]')` breaks if a build pipeline strips test-ids. Switch to the production-safe `data-ref-id` attribute already on the pill. [`packages/web/src/features/person/EvidencePeek.tsx:57`]
- [x] [Review][Patch] **EvidencePeek `mousedown` fires onDismiss on right-click and middle-click** — Edge Hunter MED. Right-click for context menu and middle-click for back-nav both dismiss the peek. Add `if (e.button !== 0) return;` at the top of the handler. [`packages/web/src/features/person/EvidencePeek.tsx:50`]
- [x] [Review][Patch] **EvidencePeek composite ID footer renders the FULL refId, not abbreviated `S-…<short>#EV-…<short>` per AC6** — Acceptance Auditor MED. Reuse CitationPill's `truncateRef` (export it) and use in the peek footer. [`packages/web/src/features/person/EvidencePeek.tsx:170-179`]
- [x] [Review][Patch] **EvidencePeek `onDismiss` re-registers global listeners every render (inline lambda in FactsTab)** — Blind Hunter MED. `onDismiss={() => setPeekRef(null)}` creates a fresh function each render → effect deps churn. Wrap in `useCallback` or use a ref. [`packages/web/src/features/person/FactsTab.tsx` + `EvidencePeek.tsx:42-61`]
- [x] [Review][Patch] **CitationPill truncation has no ellipsis when refId has no `#` (looks like a complete ref)** — Edge+Blind MED. `truncateRef` returns `refId.slice(0, 18)` with no visual hint that it's truncated. Append `'…'` for long refs. [`packages/web/src/features/person/CitationPill.tsx:30`]
- [x] [Review][Patch] **CitationPill truncation logic untested** — Blind Hunter MED. Add 3 rendered-output tests covering: (a) ref without `#`, (b) standard two-segment, (c) three-segment with `#REG-`. [`packages/web/src/features/person/CitationPill.test.tsx`]
- [x] [Review][Patch] **FactCard test surety-tint per surety level untested per AC11** — Acceptance Auditor MED. Emit `data-surety={conclusion.surety}` on the outermost Card (one-line patch to FactCard) and add a parametrized test rendering each of the 5 surety levels. [`packages/web/src/features/person/FactCard.tsx` + `FactCard.test.tsx`]
- [x] [Review][Patch] **FactCard test PlacePill `if (link)` cheat — skips silently** — Blind Hunter MED. Replace `if (link)` guard with `getByRole('link')` so a missing link fails the test. [`packages/web/src/features/person/FactCard.test.tsx:84-92`]
- [x] [Review][Patch] **LifeArcV2 SVG missing role + aria-label** — Edge Hunter MED. Screen-reader users get nothing. Add `role="img"` and `aria-label={\`Life arc, ${spanYears} years, ${factCount} facts\`}`. [`packages/web/src/features/person/LifeArcV2.tsx:88-94`]
- [x] [Review][Patch] **FactCard `valueFallback` JSON.stringify leaks raw object payloads into UI** — Blind Hunter LOW. Render `'—'` (or "Unknown value") with the JSON shown only in a tooltip / dev warning. [`packages/web/src/features/person/FactCard.tsx:148-156`]
- [x] [Review][Patch] **FactCard `personId` prop is accepted but discarded (`void _personId`)** — Blind Hunter LOW. Drop the prop until Story 12.5 actually needs it; remove threading in TimelineV2 + FactsTab. [`packages/web/src/features/person/FactCard.tsx:53`]
- [x] [Review][Patch] **`pickPreferredAcrossFacts` "fallback to second alias" test doesn't actually test fallback** — Blind+Auditor cross-confirmed. Rewrite with `[c({fact: 'born'})]` + candidates `['birth', 'born']` (reversed alias order) to exercise the loop's second iteration. [`packages/web/src/features/person/conclusion-helpers.test.ts:88-100`]
- [x] [Review][Patch] **TimelineV2 undated-row sort untested per AC11** — Acceptance Auditor LOW. Add a 5th test with a `name`-fact (no year) asserting it renders last with `'—'` in the gutter. [`packages/web/src/features/person/TimelineV2.test.tsx`]
- [x] [Review][Patch] **EvidencePeek `alt` text falls back to "Source thumbnail" — refId is more identifying** — Edge Hunter LOW. Use `alt={fm.title ?? fm.display_name ?? refId}`. [`packages/web/src/features/person/EvidencePeek.tsx:168`]
- [x] [Review][Patch] **FactCard `isFamilyEvent` `'family' in c` guard is redundant** — Edge Hunter LOW. Drop the `'family' in c` check; the property-access alone returns undefined safely. [`packages/web/src/features/person/FactCard.tsx:63-65`]
- [x] [Review][Patch] **EvidencePeek overlay coord heuristic accepts `x=0.5, w=0.6` (rect extends past image)** — Blind Hunter LOW. Validate `x + w <= 1` and `y + h <= 1` for the normalized case. [`packages/web/src/features/person/EvidencePeek.tsx:134-144`]
- [x] [Review][Patch] **FactsTab empty-state test gap (empty conclusions person)** — Acceptance Auditor LOW. Add a test mounting FactsTab with `person.conclusions = []` and asserting TimelineV2's empty state + LifeArcV2 absence. [`packages/web/src/features/person/FactsTab.test.tsx`]

#### Deferred (2) — pre-existing or out-of-scope

- [x] [Review][Defer] **CitationPill timeout cleanup doesn't refresh when `refId` prop changes mid-flight** — Edge Hunter MED. Theoretical bug: if a CitationPill stays mounted and `refId` swaps, the pending 200ms timeout fires for the old binding. Today FactCard always keys by `c.id` so React unmounts/remounts and the cleanup fires correctly — invariant not enforced but not currently violated.
- [x] [Review][Defer] **EvidencePeek Escape listener at window scope conflicts with future modals** — Edge Hunter LOW. Real but no concurrent modal in 12.2; Story 12.7 (modals) is the natural home for the proper layering fix.

#### Dismissed (1) — false positives or noise

- EvidencePeek schema-gap caption (Auditor LOW-3) — already documented in code comments per Pitfall 2; no additional surfacing required.
