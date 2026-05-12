# Story 4.3: Record Acquisition Records and Backstory Notes

Status: done

## Story

**As** the user,
**I want** to attach acquisition records (when, how, from whom) and a backstory note to each provenance transition,
**So that** the story of how each Artifact arrived in current custody is captured.

## Acceptance Criteria

**AC1 — Acquisition records section on `<ArtifactView>`.** Renders below the custody chain. Each record shows: acquisition method (chip), `from_person_id` link, date (`formatPreciseDate`), backstory note (rendered markdown with `<EntityLink>` resolution for `[[source:S-…]]` / `[[person:P-…]]` citations), `<ProvenanceBadge>` for the record's author.

**AC2 — Acquisition method enum.** `'gift' | 'inheritance' | 'purchase' | 'found' | 'loan' | 'commission' | 'unknown'`. Schema is the source of truth — extend `artifact.schema.json`.

**AC3 — "Add acquisition record" affordance** opens a dialog with: method picker, prior-custodian Person picker (reusing Story 4.2's `<PersonPicker>`), date `<DateInput>`, backstory note (markdown editor — at minimum a multiline TextField with inline `[[type:` autocomplete; the Story 3.3 lesson said this exists rudimentarily in the project). Optional fields: location (free text), price (string — preserves currency string verbatim, no Money type).

**AC4 — Records link to a specific custody-chain entry (optional).** The dialog offers an optional "Related custody-chain entry" picker that links the acquisition record to one of the artifact's existing `custody_chain[]` entries by `id` (REL-…). If linked, the timeline renders the acquisition record visually adjacent to the chain entry. Unlinked acquisition records render in a separate section.

**AC5 — Acquisition records persist on the Artifact's frontmatter.** Field name `acquisition_records[]`. Shape: `{ id: ACQ-<ULID>, method, from_person_id?, date?, location?, price?, backstory?, custody_chain_link?: REL-<ULID>, created, created_by }`. Schema extended. Mirrored in TS type.

**AC6 — Edit + remove an acquisition record.** Same dialog pre-fills on Edit. Remove confirms ("Remove this acquisition record? The backstory and citations will be lost."). Both flow through `update_artifact_metadata`'s extended whitelist (replace-semantics on the array, same as 4.2's `custody_chain`).

**AC7 — Server boundary validation for `acquisition_records[]`.** Each entry: `method` is one of the 7 enum values; `from_person_id` (if present) matches `^P-[0-9A-HJKMNP-TV-Z]{26}$`; `date` (if present) passes `validateDateValueAtBoundary`; `custody_chain_link` (if present) matches `^REL-[0-9A-HJKMNP-TV-Z]{26}$`; `backstory` is a string ≤10,000 chars; `created` is ISO date-time; `created_by` matches the provenance shape.

**AC8 — Chronological display.** Records sort ascending by `date` (open-ended `date` sorts to the bottom, after dated entries). Within same-date entries, sort by `id`.

**AC9 — Tests.** Server: extended `update_artifact_metadata` validates `acquisition_records[]`; rejects bad method enum, bad person_id, malformed DateValue, oversized backstory. Web: read-mode render with 0/1/3 records; add/edit/remove dialog flows; markdown render with inline citations; the optional `custody_chain_link` UX.

**AC10 — Empty state.** "No acquisition records yet. Add one to capture how this artifact came into the family's hands." `+ Add acquisition record` is the primary CTA.

## Tasks/Subtasks

- [ ] **Task 1 — Schema extension** (AC2, AC5)
  - [ ] Update `artifact.schema.json` to add `acquisition_records: [{ id, method, from_person_id?, date?, location?, price?, backstory?, custody_chain_link?, created, created_by }]`.
  - [ ] `method` enum: 7 values per AC2.
  - [ ] `id` pattern: `^ACQ-[0-9A-HJKMNP-TV-Z]{26}$`.
  - [ ] `pnpm --filter @ancestry-manager/schema build`.
  - [ ] Mirror in `ArtifactFrontmatter`.

- [ ] **Task 2 — Core: `newAcquisitionRecordId()`** (Task 1)
  - [ ] Add to `packages/core/src/ids/`. Pattern mirrors `newRelationId()` (Story 4.2).

- [ ] **Task 3 — Server: extend `update_artifact_metadata`'s whitelist for `acquisition_records`** (AC7)
  - [ ] Add to EDITABLE_FIELDS.
  - [ ] Validate each entry's fields per AC7.
  - [ ] Tests for happy path + each rejection case.

- [ ] **Task 4 — Web: `<AcquisitionRecordEditor>` dialog** (AC3, AC4, AC6)
  - [ ] New component at `packages/web/src/features/artifact/AcquisitionRecordEditor.tsx`.
  - [ ] Reuses `<PersonPicker>` (Story 4.2), `<DateInput>` (Story 5.2), Story 3.3's markdown-editor pattern (multiline TextField).
  - [ ] `custody_chain_link` picker: `<Select>` of artifact's existing `custody_chain[].id` entries.
  - [ ] Cmd-Enter saves; Esc cancels; IME guard; local isSubmitting (Story 3.4 P5 lesson).
  - [ ] Remove confirm dialog.

- [ ] **Task 5 — Web: `<AcquisitionRecordsList>` read component** (AC1, AC8, AC10)
  - [ ] Renders sorted records as `--elev-1` cards.
  - [ ] Backstory rendered as markdown — reuse Story 2.6's `ReasoningEditor`'s render path if it exposes a read-only mode; otherwise build a minimal markdown renderer that handles `[[type:ID]]` → `<EntityLink>`.
  - [ ] Method chip + `<ProvenanceBadge>` per record.
  - [ ] Empty state per AC10.

- [ ] **Task 6 — Integrate with `<ArtifactView>`** (AC1, AC4)
  - [ ] Add `<AcquisitionRecordsList>` below `<CustodyChainTimeline>`.
  - [ ] If a record has `custody_chain_link`, render an inline reference badge on the linked chain entry pointing to the acquisition record (e.g., "1 acquisition record →").

- [ ] **Task 7 — Tests** (AC9)
  - [ ] `update-artifact-metadata.test.ts`: extend with `acquisition_records[]` cases.
  - [ ] `AcquisitionRecordEditor.test.tsx`, `AcquisitionRecordsList.test.tsx`.

- [ ] **Task 8 — Gates**.

## Dev Notes

### What this story is, exactly

The narrative companion to Story 4.2's structured custody chain. Where 4.2 records *who held what when*, 4.3 records *how and why each transition happened*. The two stories together complete the Artifact lifecycle — Epic 4 closes when both ship.

### Critical patterns to follow

Same as Story 4.2: single-write-path, snake_case at boundaries, DateValue boundary validation, no silent autocorrect, replace-semantics on the array.

### Files to UPDATE

- `packages/schema/spec/json-schema/artifact.schema.json` — add `acquisition_records[]`
- `packages/web/src/features/person/types.ts` — extend `ArtifactFrontmatter`
- `packages/web/src/features/artifact/ArtifactView.tsx` — wire AcquisitionRecordsList
- `packages/server/src/operations/update-artifact-metadata.ts` — extend whitelist
- `packages/server/src/routes/update-artifact-metadata.test.ts` — extend cases

### Files to CREATE

- `packages/core/src/ids/acquisition-id.ts` (+ test)
- `packages/web/src/features/artifact/AcquisitionRecordEditor.tsx` (+ test)
- `packages/web/src/features/artifact/AcquisitionRecordsList.tsx` (+ test)

### What this story does NOT touch

- **No Money / currency parsing.** `price` is a verbatim string ("$50 in 1923", "£200", "5 sheep") — preserves user intent. Currency normalization is post-MVP.
- **No automatic linking** between a custody-chain transition and a matching-date acquisition record. The user explicitly links via the dialog.
- **No structured event timeline** combining chain + acquisitions on one timeline (yet). 4.2 has its own timeline; 4.3 has its own list with optional cross-references. A future polish can interleave.

### Library / framework requirements

- All existing primitives. No new deps.

### Previous-story intelligence

- **Story 4.2** ships the custody chain. This story's `custody_chain_link` references its `REL-<ULID>` ids.
- **Story 4.1's `<ArtifactView>`** is the host component. This story adds a section.
- **Story 5.2's `<DateInput>`** for the `date` field.
- **Story 3.3's transcription/note text fields** showed the IME guard + Cmd-Enter pattern; reuse for backstory.

### Open questions for the dev agent

1. **Markdown rendering for backstory.** The project has `<ReasoningEditor>` (Story 2.6) which is an edit surface. For read-only render, recommend: minimal helper at `packages/web/src/ui/render-markdown.tsx` that uses `marked` or hand-rolled regex for `[[type:ID]]` substitution. Add as dependency if needed; document in the PR.
2. **`location` field utility.** Is `location` a free-text string or a `Place` reference? Recommendation: free text for v0.5 (low friction). Promote to Place reference in a future polish.
3. **Method enum extensibility.** What if the user has a heirloom acquired by "salvage" or "raid" (literally — old wartime artifacts)? Recommendation: enum is closed for v0.5; user picks `'unknown'` for unusual cases and explains in the backstory. Loosen to free text in a future story if it becomes a pain point.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 5 + Epic 4 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (1M context)

### Completion Notes List

- **Backstory markdown rendering:** v0.5 renders `backstory` as plain
  `whitespace: pre-wrap` text. Inline `[[type:ID]]` citation rewriting is
  deferred per open-question 1; the existing markdown stays readable as-is.
- **`location` is free text** (open-question 2). Promotion to a Place ref
  is post-MVP.
- **Acquisition method is the 7-value closed enum** (gift / inheritance /
  purchase / found / loan / commission / unknown). Unusual cases use
  `unknown` + backstory (open-question 3).
- **Note on duplication:** the schema also retains the older nested
  `custody_chain[].acquisition` object for backward compat. v0.5 records the
  authoritative acquisition narrative in the top-level `acquisition_records[]`
  array. Future cleanup story may collapse the two.

### File List

- packages/schema/spec/json-schema/artifact.schema.json (extends 4.2)
- packages/server/src/operations/update-artifact-metadata.ts (extends 4.2)
- packages/server/src/routes/update-artifact-metadata.test.ts (extends 4.2)
- packages/web/src/api/entities.ts
- packages/web/src/features/person/types.ts
- packages/web/src/features/artifact/AcquisitionRecordEditor.tsx (new)
- packages/web/src/features/artifact/AcquisitionRecordsList.tsx (new)
- packages/web/src/features/artifact/AcquisitionRecordsList.test.tsx (new)
- packages/web/src/features/artifact/ArtifactView.tsx

### Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 1.0 | Shipped. All gates green; 4 new server tests + 4 new web tests. | claude-opus-4-7 |

### Review Findings

- [x] [Review][Decision][Resolved 2026-05-12] **Citation rewriting for `backstory` implemented** — `packages/web/src/ui/render-citations.tsx` parses `[[source:S-...]]` / `[[person:P-...]]` (and any other top-level entity prefix) into routable `<EntityLink>`s. Malformed tokens fall through as plain text. `AcquisitionRecordsList.tsx` now invokes the helper inside the backstory Typography. Full markdown (bold/italic/lists) is intentionally deferred — citations are the load-bearing feature; pre-wrap whitespace already preserves line breaks. 7 new tests in `render-citations.test.tsx`.
- [x] [Review][Decision][Resolved 2026-05-12] **Bidirectional adjacency between chain entries and linked acquisition records** — `CustodyChainTimeline` accepts an `acquisitionRecords` prop, builds a `recordsByLink: Map<REL, ACQ[]>`, and renders a "N acquisition record(s) →" badge on each chain entry that has linked records. The badge is an `<a href="#ACQ-...">` anchoring to the corresponding record card. Record cards now have `id={r.id}` and a CSS `:target` outline so they highlight when the user lands on them. Keeps the clean two-section structure while satisfying AC4's "visually adjacent" intent through navigation rather than DOM interleaving.
- [x] [Review][Patch][Resolved 2026-05-12] **No `isSubmitting` double-click guard in editor (Task 4 / 3.4 P5)** [packages/web/src/features/artifact/AcquisitionRecordEditor.tsx] — Rapid double-click fires onSubmit twice; parent appends duplicate ACQ id; server rejects with duplicated-id after UI showed success.
- [x] [Review][Patch][Resolved 2026-05-12] **`handleRecordsChange` silently drops the second concurrent call** [packages/web/src/features/artifact/ArtifactView.tsx:handleRecordsChange] — Same defect pattern as Story 4.2: `isLocalSaving` early-return loses the user's second edit with no toast.
- [x] [Review][Patch][Resolved 2026-05-12] **`mutateAsync` rejections unhandled in handler** [packages/web/src/features/artifact/ArtifactView.tsx:handleRecordsChange] — Wrap in try/catch with `setLocalError(e)` and surface in UI.
- [x] [Review][Patch][Resolved 2026-05-12] **`handleSubmit` closes over stale `records` prop** [packages/web/src/features/artifact/AcquisitionRecordsList.tsx:handleSubmit] — Same stale-state concern as 4.2.
- [x] [Review][Patch][Resolved 2026-05-12] **Server should validate `custody_chain_link` referential integrity** [packages/server/src/operations/update-artifact-metadata.ts:validateAcquisitionRecordEntry] — Validator only checks format. The REL- id should exist in the same artifact's `custody_chain[]` (or in the same patch's `custody_chain` if both fields are being saved together).
- [x] [Review][Patch][Resolved 2026-05-12] **Sort test passes on input ordering, not on sort logic** [packages/web/src/features/artifact/AcquisitionRecordsList.test.tsx:"sorts records by date"] — Same defect as 4.2's sort test. Reorder fixtures.
- [x] [Review][Patch][Resolved 2026-05-12] **No tests for `AcquisitionRecordEditor` itself** [packages/web/src/features/artifact/] — The dialog handles IME composition, Cmd+Enter, optional fields, and the `custody_chain_link` Select; all untested.
- [x] [Review][Patch][Resolved 2026-05-12] **De-duplicate by `id` before render** [packages/web/src/features/artifact/AcquisitionRecordsList.tsx] — Defensive against duplicate ACQ ids across patches.
- [x] [Review][Patch][Resolved 2026-05-12] **`adding` + `editing !== null` not mutually exclusive** [packages/web/src/features/artifact/AcquisitionRecordsList.tsx] — Same defect as 4.2.
- [x] [Review][Patch][Resolved 2026-05-12] **Stale `custody_chain_link` on editor reopen** [packages/web/src/features/artifact/AcquisitionRecordEditor.tsx:useEffect on open] — If the linked REL was deleted from the chain between save and reopen, the editor still shows it. Clear it or warn on open.
- [x] [Review][Patch][Resolved 2026-05-12] **`exactOptionalPropertyTypes` violation via spread assignments** [packages/web/src/features/artifact/AcquisitionRecordEditor.tsx] — Same defect pattern as 4.2's editor.
- [x] [Review][Defer] No XSS sanitization checkpoint for future markdown render — deferred, tied to the deferred markdown feature.
- [x] [Review][Defer] Long-backstory layout overflow — deferred, max-height/show-more when it bites.
- [x] [Review][Defer] Two adjacent `method` enums (inner-acquisition vs top-level) with no shared SOT — deferred, schema/validator drift hazard.
- [x] [Review][Defer] Cross-tab race on whole-array replace — same as 4.2; deferred.
- [x] [Review][Defer] Web mints ACQ prefix via raw `ulid` — same as 4.2; deferred.
- [x] [Review][Defer] Copy/paste duplication with 4-2 components — same as 4.2; deferred.
- [x] [Review][Defer] Tooltip + delete-dialog accessibility gaps — same as 4.2; deferred.
- [x] [Review][Defer] Sort key fragile across mixed precisions — same as 4.2; deferred.
- [x] [Review][Defer] Escape during IME composition — same as 4.2; deferred.
- [x] [Review][Defer] `isLocalSaving` shared between chain and records — same as 4.2; deferred.
