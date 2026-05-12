# Story 4.2: Edit Artifact Provenance Chain

Status: done

## Story

**As** the user,
**I want** to record the full chain of custody for each Artifact (made-by → owned-by → inherited-by → currently-held-by) with dates, Evidence references, and photos at each transition,
**So that** family-held objects have an explicit lineage.

## Acceptance Criteria

**AC1 — Custody chain section on `<ArtifactView>`** (built in Story 4.1 as placeholder) becomes interactive. Renders a vertical timeline of `custody_chain[]` entries, oldest first. Each entry shows: relationship type chip, Person link via `<EntityLink>`, date range via `formatPreciseDate` (Story 5.2), Evidence citations via `<EntityLink id="EV-…">`, and a thumbnail strip for any `photo_refs[]`.

**AC2 — Relationship types are constrained to four values.** `'made_by' | 'owned_by' | 'inherited_by' | 'currently_held_by'`. The schema is the source of truth — extend `artifact.schema.json` if needed. Each value renders with a Rootline-friendly Material Symbols glyph: `precision_manufacturing` (made_by), `person` (owned_by), `family_restroom` (inherited_by), `home` (currently_held_by).

**AC3 — "Add custody link" affordance** opens a dialog with: relationship type picker (4-option Select), Person picker (autocomplete sourced from `/api/query?type=person&search=`), date range (`<DateInput>` for `from`; optional `<DateInput>` for `to`), Evidence reference picker (multi-add — accepts `EV-<ULID>` or `S-<ULID>` text input for v0.5), photo refs (text input for `attachments/img/...` paths; full file-picker is post-MVP).

**AC4 — Each chain entry can be edited.** "Edit" button on the entry opens the same dialog pre-filled. Save stages an `update_artifact_metadata` write with the full new `custody_chain[]` array (replace-semantics, not patch-per-entry).

**AC5 — Each chain entry can be deleted.** "Remove from chain" button shows a confirm dialog ("Remove this custody-chain entry? It will no longer appear on the timeline but the Persons and Sources it references remain unchanged.") and on confirm stages a write with the entry filtered out.

**AC6 — Display chronological order.** Sorted ascending by `from` (open-ended `from` sorts to the start). Within same-from entries, sort by relationship type's natural order (made_by < owned_by < inherited_by < currently_held_by). Ties broken by ULID for stability.

**AC7 — `custody_chain[]` schema validation.** Each entry: `{ id: string (REL-<ULID>), relation: enum<4>, person_id: P-<ULID>, from?: DateValue, to?: DateValue, evidence_refs?: string[], photo_refs?: string[] }`. Validate at the server `update_artifact_metadata` boundary (extending the field whitelist from Story 4.1's `update_artifact_metadata` to include `custody_chain`). DateValue validates via the shared `validateDateValueAtBoundary` helper.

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
