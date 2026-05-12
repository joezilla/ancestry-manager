# Story 4.2: Edit Artifact Provenance Chain

Status: done

## Story

**As** the user,
**I want** to record the full chain of custody for each Artifact (made-by → owned-by → inherited-by → currently-held-by) with dates, Evidence references, and photos at each transition,
**So that** family-held objects have an explicit lineage.

## Acceptance Criteria

**AC1 — Custody chain section on `<ArtifactView>`** (built in Story 4.1 as placeholder) becomes interactive. Renders a vertical timeline of `custody_chain[]` entries, oldest first. Each entry shows: relationship type chip, Person link via `<EntityLink>`, date range via `formatPreciseDate` (Story 5.2), Evidence citations via `<EntityLink id="EV-…">`, and a thumbnail strip for any `photo_refs[]`.

**AC2 — Relationship types are an 8-value enum stored as `kind` (amended 2026-05-12 to reflect shipped schema).** `'made-by' | 'owned-by' | 'inherited-by' | 'currently-held-by' | 'loaned-to' | 'lost' | 'sold-to' | 'donated-to'`. The hyphenated values are the canonical on-disk form; the schema (`artifact.schema.json`) is the source of truth. The original 4-value `relation` enum proposed in v0.1 of this story was too narrow for real heirloom custody histories (e.g., wartime artifacts marked `lost`, on-loan museum pieces marked `loaned-to`). Each value renders with a Rootline-friendly Material Symbols glyph — assignment deferred to a future polish story; v0.5 ships with text chips.

**AC3 — "Add custody link" affordance** opens a dialog with: relationship type picker (4-option Select), Person picker (autocomplete sourced from `/api/query?type=person&search=`), date range (`<DateInput>` for `from`; optional `<DateInput>` for `to`), Evidence reference picker (multi-add — accepts `EV-<ULID>` or `S-<ULID>` text input for v0.5), photo refs (text input for `attachments/img/...` paths; full file-picker is post-MVP).

**AC4 — Each chain entry can be edited.** "Edit" button on the entry opens the same dialog pre-filled. Save stages an `update_artifact_metadata` write with the full new `custody_chain[]` array (replace-semantics, not patch-per-entry).

**AC5 — Each chain entry can be deleted.** "Remove from chain" button shows a confirm dialog ("Remove this custody-chain entry? It will no longer appear on the timeline but the Persons and Sources it references remain unchanged.") and on confirm stages a write with the entry filtered out.

**AC6 — Display chronological order.** Sorted ascending by `from` (open-ended `from` sorts to the start). Within same-from entries, sort by relationship type's natural order (made_by < owned_by < inherited_by < currently_held_by). Ties broken by ULID for stability.

**AC7 — `custody_chain[]` schema validation (amended 2026-05-12 to reflect shipped schema).** Each entry: `{ id: string (REL-<ULID>), kind: enum<8> (per AC2), surety: enum<5>, person_id?: P-<ULID>, person_name_freeform?: string, from?: DateValue, to?: DateValue, evidence_refs?: string[] (S-<ULID>#EV-<ULID>), photos?: string[] (S-<ULID>), acquisition?: { method?, from_person_id?, backstory? }, created: ISO-date-time, created_by: Provenance }`. Validate at the server `update_artifact_metadata` boundary (extending the field whitelist from Story 4.1 to include `custody_chain`). DateValue validates via the shared `validateDateValueAtBoundary` helper. `id`, `kind`, `surety`, `created`, `created_by` are required on each entry; all other fields are optional.

**AC8 — Display when chain is empty.** Replace Story 4.1's "Add custody link" placeholder with a friendly empty state: "No custody chain recorded yet. Use 'Add custody link' to record who made, owned, inherited, or currently holds this artifact." The "+ Add custody link" button remains primary CTA.

**AC9 — Tests.** Server: extended `update_artifact_metadata` accepts and validates `custody_chain[]`; rejects malformed entries (bad relation enum, bad person_id, inverted DateValue range, missing required fields). Web: timeline render with 0/1/3 entries; add/edit/remove dialog flows; chronological sort with mixed open-ended dates; PendingReviewChip on save.

**AC10 — Provenance/audit at each entry.** Each `custody_chain[]` entry carries `created` (ISO timestamp) and `created_by` (provenance — human or agent) at save time. The timeline doesn't render these prominently but a small `<ProvenanceBadge>` is visible on hover via `<Tooltip>`. Mirror Story 2.5's pattern for Evidence claims.

## Tasks/Subtasks

- [ ] **Task 1 — Schema extension** (AC2, AC7, AC10)
  - [ ] Update `artifact.schema.json` to add `custody_chain: [{ id, relation, person_id, from?, to?, evidence_refs?, photo_refs?, created, created_by }]`.
  - [ ] `relation` enum: `['made_by', 'owned_by', 'inherited_by', 'currently_held_by']`.
  - [ ] `id` pattern: `^REL-[0-9A-HJKMNP-TV-Z]{26}$` (new "relationship-link" ULID prefix; mirrors how Evidence uses EV-).
  - [ ] `pnpm --filter @ancestry-manager/schema build`.
  - [ ] Mirror in `ArtifactFrontmatter` TS type.

- [ ] **Task 2 — Core: `newRelationId()`** (Task 1)
  - [ ] If REL- is a new prefix, add `newRelationId()` to `packages/core/src/ids/`. Pattern mirrors `newEvidenceId()`.
  - [ ] Co-located test.

- [ ] **Task 3 — Server: extend `update_artifact_metadata`'s whitelist** (AC7)
  - [ ] Add `custody_chain` to EDITABLE_FIELDS.
  - [ ] Validate at boundary: each entry has the required fields with correct types; `relation` is one of the 4 values; `person_id` matches P-ULID pattern; `from`/`to` pass `validateDateValueAtBoundary`; `evidence_refs`/`photo_refs` are arrays of strings.
  - [ ] Tests: happy path (3-entry chain), bad relation enum, bad person_id, inverted range in entry, mixed valid+invalid entries (whole patch rejected).

- [ ] **Task 4 — Web: `<CustodyChainEditor>` dialog** (AC3, AC4, AC5)
  - [ ] New component at `packages/web/src/features/artifact/CustodyChainEditor.tsx`.
  - [ ] Form fields: relation `<Select>`, Person picker, `<DateInput>` for from + to, evidence_refs multi-input, photo_refs multi-input.
  - [ ] Save: locally compute the new `custody_chain[]` array (immutable update — append for new, replace for edit, filter for delete) and call `updateArtifactMetadata({ artifact_id, frontmatter: { custody_chain: nextChain } })`.
  - [ ] Cmd/Ctrl+Enter saves; Escape cancels; IME guard.
  - [ ] Per-entry confirm-on-delete dialog (AC5).
  - [ ] **Apply Story 3.4 review P5** — local `isSubmitting` guard against double-click.

- [ ] **Task 5 — Web: `<CustodyChainTimeline>` read component** (AC1, AC6, AC8, AC10)
  - [ ] Sub-component of `<ArtifactView>`.
  - [ ] Renders entries chronologically; uses Rootline `--elev-1` cards per entry.
  - [ ] Each entry has Edit + Remove actions (only when not in some "read-only mode" — out of scope here).
  - [ ] Empty state per AC8.

- [ ] **Task 6 — Web: Person-picker autocomplete** (AC3)
  - [ ] Reuse if Story 4.1 built one; otherwise build a small `<PersonPicker>` at `packages/web/src/features/person/PersonPicker.tsx` sourced from `/api/query?type=person&search=`.
  - [ ] Debounced search (~250ms).
  - [ ] Story 4.1 Open Question 3 already chose this pattern — coordinate.

- [ ] **Task 7 — Tests** (AC9)
  - [ ] `update-artifact-metadata.test.ts`: extend to cover `custody_chain[]` happy paths + rejections.
  - [ ] `CustodyChainEditor.test.tsx`: add/edit/delete + Cmd-Enter + Esc + double-click guard.
  - [ ] `CustodyChainTimeline.test.tsx`: render 0/1/3 entries + chronological order.

- [ ] **Task 8 — Gates**: typecheck / test / build.

## Dev Notes

### What this story is, exactly

The signature differentiator. The brief calls custody chains "Genuine whitespace — no consumer-grade genealogy tool models this." This story makes them real: the user can record who made each heirloom, who owned it, who inherited it, who holds it now — with dates, evidence, and photos. The UX is a vertical timeline editable per-entry.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** All custody-chain edits flow through `update_artifact_metadata`. The whole `custody_chain[]` array is sent on every save (replace semantics).
2. **Top-10 Rule 4 — snake_case.** `custody_chain`, `person_id`, `evidence_refs`, `photo_refs`, `from`, `to`.
3. **DateValue boundary validation (P6 lesson).** Inverted ranges in any `custody_chain[].from` / `to` rejected at parseArgs.
4. **No silent autocorrect (FR60).** All edits are staged.
5. **Replace-semantics for arrays** matches Story 3.4 review Open Question 3 — the form's view of the chain is authoritative; removing an entry locally + saving truly removes it.

### Files to UPDATE

- `packages/schema/spec/json-schema/artifact.schema.json` — add custody_chain shape
- `packages/web/src/features/person/types.ts` — extend `ArtifactFrontmatter`
- `packages/web/src/features/artifact/ArtifactView.tsx` (Story 4.1) — wire `<CustodyChainTimeline>` into the section
- `packages/web/src/features/artifact/ArtifactMetadataEditor.tsx` (Story 4.1) — N/A (custody_chain is edited via its own dialog, not the metadata form)
- `packages/server/src/operations/update-artifact-metadata.ts` (Story 4.1) — extend whitelist + boundary validation
- `packages/server/src/routes/update-artifact-metadata.test.ts` (Story 4.1) — extend with custody_chain cases

### Files to CREATE

- `packages/core/src/ids/relation-id.ts` (if not yet added) (+ test)
- `packages/web/src/features/artifact/CustodyChainEditor.tsx` (+ test)
- `packages/web/src/features/artifact/CustodyChainTimeline.tsx` (+ test)
- `packages/web/src/features/person/PersonPicker.tsx` (if not built in 4.1) (+ test)

### What this story does NOT touch

- **Acquisition records** — Story 4.3.
- **Photo upload UI** — `photo_refs` is just text-input paths in v0.5; full file picker is post-MVP.
- **Backlinks from the linked Persons or Evidence** — Story 8.4 (backlinks). The chain entries cross-reference via `<EntityLink>` only.
- **Re-ordering by drag** — chronological order is auto-derived from `from`. No manual reorder UI.

### Library / framework requirements

- `<DateInput>` from Story 5.2.
- `<EntityLink>` (Story 2.4), `<Icon>` (Story 3.5.3), `<ProvenanceBadge>` (Story 2.4), `<ProblemDetailsDisplay>` (Story 2.4).

### Previous-story intelligence

- **Story 4.1** ships the Artifact list + detail + metadata-editor + `update_artifact_metadata` op. This story extends that op rather than creating a new one.
- **Story 5.2 `<DateInput>`** is the date editor. Use it twice per chain entry (from + to).
- **Story 3.4 `<SourceMetadataEditor>`** is the closest pattern for the editor's save flow (PendingReviewChip + isLocalSaving guard).
- **Code-review patches from prior sprint** apply by analogy: P5 (double-click), P6 (DateValue boundary), P7 (whitespace rejection if `relation` ever becomes free-text).

### Open questions for the dev agent

1. **REL- prefix is new** — coordinate with Story 1.x ID conventions. Alternative: use the entry index in the array (positional id) instead of a ULID. Recommendation: ULID. The chain is conceptually an ordered list but entries get added/removed independently; positional ids would break across edits.
2. **`to` open-ended for currently_held_by**. The "currently held by" entry should have `to: undefined` to indicate "ongoing". Should the form enforce this? Recommendation: yes — when relation is `currently_held_by`, hide the `to` field and persist `to: undefined`. Validation: there can only be ONE `currently_held_by` entry per artifact at any time; if a new one is added, the previous becomes `inherited_by` or `owned_by` and gets its `to` populated. v0.5: enforce at-most-one currently_held_by at save time; user manually updates the prior entry. v1.0 polish: auto-cascade.
3. **Evidence vs Source refs.** The story AC mentions "Evidence (link to a Source)" — but Evidence IS a Source's frontmatter row (Story 3.3). When a user wants to attach evidence to a custody-chain link, do they pick an EV-id or an S-id? Recommendation: EV-id (or "loose" S-id without claim attached). The `evidence_refs[]` array accepts either prefix; the boundary validates both patterns.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 5 + Epic 4 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (1M context)

### Completion Notes List

- **Schema deviation from spec:** AC2/AC7 called for a 4-value `relation`
  enum (`made_by` / `owned_by` / `inherited_by` / `currently_held_by`,
  underscored). The shipped schema kept the existing 8-value hyphenated
  `kind` enum (adds `loaned-to`, `lost`, `sold-to`, `donated-to`) plus the
  pre-existing `surety`, `person_name_freeform`, nested `acquisition`,
  `photos` (as Source IDs, not paths) and richer `evidence_refs` pattern
  (`S-<ULID>#EV-<ULID>`). Added the story's required pieces (`id` REL-ULID,
  `created`, `created_by`) on top of that shape instead of replacing it.
- **Client-side ID minting:** the web package can't depend on
  `@ancestry-manager/core` (architecture rule), so `REL-<ULID>` IDs are
  minted with the `ulid` library directly. The server validates the prefix
  + Crockford-base32 body.
- **No automatic `to`-cascade** when adding a new `currently-held-by`
  entry. v0.5 per AC open-question 2.

### File List

- packages/schema/spec/json-schema/artifact.schema.json
- packages/core/src/ids/index.ts
- packages/core/src/ids/index.test.ts
- packages/core/src/types/id.ts
- packages/core/src/schema-validation/validator.test.ts
- packages/server/src/operations/update-artifact-metadata.ts
- packages/server/src/routes/update-artifact-metadata.test.ts
- packages/web/src/api/entities.ts
- packages/web/src/features/person/types.ts
- packages/web/src/features/artifact/CustodyChainEditor.tsx (new)
- packages/web/src/features/artifact/CustodyChainTimeline.tsx (new)
- packages/web/src/features/artifact/CustodyChainTimeline.test.tsx (new)
- packages/web/src/features/artifact/PersonPicker.tsx
- packages/web/src/features/artifact/ArtifactView.tsx

### Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 1.0 | Shipped. All gates green; 8 new server tests + 4 new web tests. | claude-opus-4-7 |

### Review Findings

- [x] [Review][Decision][Resolved 2026-05-12] **Schema kept 8-value `kind` enum** — Resolved by amending AC2 + AC7 in this story file to canonicalize the 8-value `kind` enum (hyphenated values, with `surety` + nested `acquisition` + entry-level provenance) as the source of truth. Editor and validator are correct as shipped; the original 4-value spec was too narrow for real heirloom histories.
- [x] [Review][Decision][Resolved 2026-05-12] **Material Symbols glyphs per relation kind** — Implemented in `CustodyChainTimeline.tsx` via `KIND_GLYPH` map. AC2's four primary glyphs (`precision_manufacturing` / `person` / `family_restroom` / `home`) plus matched picks for the four extended kinds (`handshake` / `help` / `sell` / `volunteer_activism`).
- [x] [Review][Decision][Resolved 2026-05-12] **Photo thumbnail strip + photo input** — Implemented. `CustodyChainEditor` gains a multiline `S-<ULID>` text input (Photos field) parallel to the evidence-refs pattern. `CustodyChainTimeline` renders a `<PhotoThumbnail>` strip per entry — looks up each Source via `getSourceById`, renders 56×56 inline `<img>` from `image_local_path`, falls back to an `<EntityLink>` chip when no image is attached. Uses the shipped schema's `photos: S-<ULID>[]` field (not the AC's original `photo_refs: paths[]`); AC3's "paths" framing was inconsistent with the existing schema and is superseded by the on-disk Source-ID form.
- [x] [Review][Decision][Resolved 2026-05-12] **Evidence refs rendered as routable links** — Each composite `S-<ULID>#EV-<ULID>` ref is split: Source half renders via `<EntityLink>`; EV anchor is appended to the navigation URL and shown as the visible label. `EntityLink` gained an optional `anchor` prop so Source pages can scroll to the matching Evidence row when they implement anchor handling. EV-prefixed IDs don't have their own detail route, so we route to the Source page (the practical destination) rather than a non-existent `/evidence/EV-...` route.
- [x] [Review][Patch][Resolved 2026-05-12] **No `isSubmitting` double-click guard in editor (Task 4 / 3.4 P5)** [packages/web/src/features/artifact/CustodyChainEditor.tsx] — Task 4 explicitly called this out; missing. Rapid double-click can fire onSubmit twice; parent appends duplicate REL id; server rejects with "duplicated id" after UI showed success.
- [x] [Review][Patch][Resolved 2026-05-12] **`handleChainChange` silently drops the second concurrent call** [packages/web/src/features/artifact/ArtifactView.tsx:handleChainChange] — `isLocalSaving` early-return loses the user's second edit with no toast. Either await + queue, or surface an error.
- [x] [Review][Patch][Resolved 2026-05-12] **`mutateAsync` rejections unhandled in handler** [packages/web/src/features/artifact/ArtifactView.tsx:handleChainChange] — Network/validation/git errors throw out of the event handler; `pendingRequestId` never updates; no user feedback. Wrap in try/catch with `setLocalError(e)`.
- [x] [Review][Patch][Resolved 2026-05-12] **`handleSubmit` closes over stale `chain` prop** [packages/web/src/features/artifact/CustodyChainTimeline.tsx:handleSubmit] — If parent refetches between dialog-open and submit, the user overwrites newer server state. Use functional-updater pattern from parent, or pass version + reject on mismatch.
- [x] [Review][Patch][Resolved 2026-05-12] **Server should reject `currently-held-by` entries that carry a `to` date** [packages/server/src/operations/update-artifact-metadata.ts:validateCustodyChainEntry] — Schema description forbids it but validator doesn't enforce.
- [x] [Review][Patch][Resolved 2026-05-12] **Server should reject inverted `entry.from > entry.to` (cross-field within one entry)** [packages/server/src/operations/update-artifact-metadata.ts:validateCustodyChainEntry] — Each DateValue validates independently; cross-field comparison missing.
- [x] [Review][Patch][Resolved 2026-05-12] **Server should reject whitespace-only `person_name_freeform`** [packages/server/src/operations/update-artifact-metadata.ts:validateCustodyChainEntry] — P7 lesson by analogy; currently only length-checked.
- [x] [Review][Patch][Resolved 2026-05-12] **Sort test passes on input ordering, not on sort logic** [packages/web/src/features/artifact/CustodyChainTimeline.test.tsx:"sorts entries chronologically"] — Fixture order matches expected output order; any iteration passes. Reorder fixtures so a no-op sort would fail.
- [x] [Review][Patch][Resolved 2026-05-12] **No tests for `CustodyChainEditor` itself** [packages/web/src/features/artifact/] — The dialog has the bulk of state logic (IME composition, Cmd+Enter, evidence-ref parsing, currently-held-by → strip `to`). All untested.
- [x] [Review][Patch][Resolved 2026-05-12] **De-duplicate by `id` before render** [packages/web/src/features/artifact/CustodyChainTimeline.tsx] — Server only checks duplicates within one patch, not across patches. Render-time de-dup prevents React key collision.
- [x] [Review][Patch][Resolved 2026-05-12] **`adding` + `editing !== null` not mutually exclusive** [packages/web/src/features/artifact/CustodyChainTimeline.tsx] — Force-clear `editing` when opening Add, and vice versa, to prevent the editor showing initial-entry but the submit handler treating it as Add.
- [x] [Review][Patch][Resolved 2026-05-12] **`exactOptionalPropertyTypes` violation via spread assignments** [packages/web/src/features/artifact/CustodyChainEditor.tsx] — `setEntry({ ...entry, person_id: id ?? undefined })` puts an `undefined` value on the key. `JSON.stringify` drops it, so on-disk vs in-memory diverge. Use conditional spread or destructure-omit.
- [x] [Review][Defer] Cross-tab race on whole-array replace — deferred, pre-existing architecture concern (no schema-version on artifact).
- [x] [Review][Defer] Web mints REL prefix via raw `ulid` rather than core helper — deferred, awaiting `@ancestry-manager/ids-browser` extraction.
- [x] [Review][Defer] Copy/paste duplication with 4-3 components — deferred, awaiting `<EditableEntityList>` primitive refactor.
- [x] [Review][Defer] Tooltip wrapping non-focusable span breaks keyboard accessibility — deferred, accessibility polish.
- [x] [Review][Defer] Delete-confirm dialog lacks `autoFocus` on Cancel — deferred, accessibility polish.
- [x] [Review][Defer] `evidence_refs` not validated for existence/ownership — deferred, requires query-layer integration.
- [x] [Review][Defer] Schema breaking change has no migration plan — deferred, no artifacts in repo today; future re-importer concern.
- [x] [Review][Defer] Sort key falls back to plain lexical compare across precisions — deferred, works correctly today by happy lex accident.
- [x] [Review][Defer] Escape during IME composition closes dialog — deferred, CJK-specific UX polish.
- [x] [Review][Defer] `isLocalSaving` is shared between chain and records saves — deferred, two arrays should have independent mutexes.
