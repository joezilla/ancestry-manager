# Story 3.3: Attach Transcription, Claim, or Note to a Source Region

Status: done

<!-- Closed 2026-12-31 (gap check): built in 4fba9f6 (May 2026) but the task boxes were never ticked. The components and server op exist and are tested, but the source page does not render them: what is missing moved to Story 32.11. -->

## Story

**As** the user,
**I want** to attach a transcription, a structured claim, or a free-text note to each region I've drawn,
**So that** I can annotate specific parts of a document with specific meanings.

## Acceptance Criteria

**AC1 — Selecting a region in Annotate mode opens an attachment editor side-panel.** Clicking on a region (or selecting via keyboard Tab + Enter) opens a panel on the right side of the SourceView showing the region's current attachment (if any) + a type-picker dropdown ("Transcription" / "Claim" / "Note") + form fields scoped to the chosen type.

**AC2 — Transcription attachment**: a `<TextField multiline>` for the verbatim text + an optional `language` text input (BCP-47 hint like `de`, `la`, `de-1901`). On Save, the region's `attachment` field becomes `{ kind: 'transcription', text, language? }`. The text is plain (no Markdown rendering).

**AC3 — Claim attachment**: opens a more structured form — a `<TextField multiline>` for the Evidence's `statement`, a `<SuretyBadge>`-style picker for `surety`, optional `recorder` + `recording_date` qualifier fields. On Save, the SPA calls the existing `create_evidence` write op (Story 1.9) to mint a new Evidence in this Source's `frontmatter.evidence[]` array, with the region's ID in the Evidence's `region_id` field. THEN the SPA calls `update_source_regions` to set the region's `attachment = { kind: 'claim', evidence_id }`. Two staged writes that should ideally be one transaction (deferred — see Open Questions).

**AC4 — Note attachment**: a `<TextField multiline>` for free-text content. On Save, the region's `attachment` becomes `{ kind: 'note', text }`. Note is similar to transcription but doesn't claim verbatim accuracy.

**AC5 — Each attachment displays its provenance + creation date.** Visible in the side-panel: a `<ProvenanceBadge>` (human or agent) + a relative-time caption (e.g., "added 3 days ago" — reuses Story 2.7's `formatRelativeTime`). The attachment's provenance comes from the staged-write's metadata at save time (human via the SPA's `HUMAN_UI_PROVENANCE_HEADERS` convention from Story 2.6).

**AC6 — Switching attachment types preserves the region but discards the old attachment.** If a region has a transcription and the user switches to "Claim", the transcription text is lost (with a confirm dialog — "Replacing transcription with claim. Continue?"). The schema's `attachment: oneOf` enforces one-of-three; multiple kinds on one region isn't supported. The confirm dialog is the user-visible guardrail.

**AC7 — Deleting an attachment removes only the attachment, not the region.** Clicking a "Remove attachment" button clears `region.attachment` (sets it to undefined). The region's bounding box stays — the user can re-attach later. For claim attachments, the orphaned Evidence is NOT auto-deleted; it stays in `Source.frontmatter.evidence[]` for audit-trail purposes (the user can manually delete via a future Evidence-editing story).

**AC8 — Attachment edits flow through `update_source_regions` (extended from Story 3.2).** No new server operation needed for transcription / note edits — they're part of the regions array. Claim attachments require BOTH `create_evidence` (for the Evidence row) and `update_source_regions` (for the region's `attachment.evidence_id`).

**AC9 — Read-only mode shows attachment indicators on each region overlay.** When Annotate mode is OFF, the read-only region overlays (from Story 3.2 AC8) display a small icon indicating attachment type: 📝 transcription, 🔬 claim, 📌 note. Hovering shows the first 50 chars of the attachment text in a tooltip (or "Claim → EV-xxx…" for claim attachments).

**AC10 — Tests cover the three attachment types + switching + deletion + the two-step claim flow.** Component tests for the editor panel; mutation tests for the wire calls; integration test for the two-step claim flow (mock fetch sequence: create_evidence response, then update_source_regions response, then verify the region's attachment references the new evidence_id).

## Tasks/Subtasks

- [ ] **Task 1 — Extend `Region` type to include `attachment` field** (AC1)
  - [ ] In `packages/web/src/features/person/types.ts` (or split into `features/source/types.ts` if that's cleaner — Story 3.1 may have already split): add `Region.attachment?: TranscriptionAttachment | ClaimAttachment | NoteAttachment` union types mirroring `region.schema.json` exactly.
  - [ ] Story 2.5 review patch P3 already taught us the lesson: mirror schema-required fields exactly; don't invent.

- [ ] **Task 2 — `AttachmentEditor.tsx` component** (AC1-AC4, AC6, AC7)
  - [ ] Props: `{ region: Region, sourceId: string, onSave: (updatedRegion: Region) => void, onClose: () => void }`. The `onSave` callback bubbles up to the parent (SourceView) which combines this region's update with the full regions array and calls `update_source_regions`.
  - [ ] Type picker: MUI `<Select>` or `<ToggleButtonGroup>` with three options.
  - [ ] Type-specific form panels: TranscriptionForm, ClaimForm, NoteForm (sub-components). Each owns its own state.
  - [ ] Save button calls `onSave` with the updated region. For claim type, the save flow is two-step (see Task 3).
  - [ ] Switch-type confirmation dialog when current attachment has content + user picks a different type.
  - [ ] Esc to close, Cmd/Ctrl+Enter to save (matches Story 2.6's `ReasoningEditor` patterns including the IME-composition guard from patch P6).

- [ ] **Task 3 — Two-step claim attachment flow** (AC3, AC8)
  - [ ] New mutation hook `use-create-evidence.ts` wrapping the existing `create_evidence` server op (Story 1.9 — already exists; just needs a web wrapper).
  - [ ] When the user saves a claim attachment, the SPA:
    1. Calls `apiPost('/api/create_evidence', { target_source_id, statement, surety, qualifiers?, region_id })` — creates a staged Evidence write.
    2. On success of step 1, captures the Evidence's `id` from the response payload (the staged Evidence file's frontmatter id).
    3. Then calls `update_source_regions` to set the region's `attachment = { kind: 'claim', evidence_id }`.
  - [ ] Both staged writes are independent in v0.5 — the user must approve both. **Open question (see Open Questions section): can/should these batch into one logical commit?** For v0.5, the user approves each via the Story 2.6 `PendingReviewChip` UX.

- [ ] **Task 4 — Web typed wrapper for `create_evidence`** (AC3)
  - [ ] Add `createEvidence(args, requestId?)` to `packages/web/src/api/entities.ts`. Sends `HUMAN_UI_PROVENANCE_HEADERS` (matches Story 2.6 convention).
  - [ ] Args type matches the server's `CreateEvidenceArgs` from `packages/server/src/operations/create-evidence.ts`.
  - [ ] Co-located test.

- [ ] **Task 5 — `use-create-evidence.ts` mutation hook** (AC3)
  - [ ] Pattern follows `useUpdateConclusion`. Invalidates `['source', sourceId]`, `['recent-edits']`, `['people-list']` (Evidence may surface in Person backlinks via subject_refs).
  - [ ] Co-located test.

- [ ] **Task 6 — Wire `AttachmentEditor` into SourceView (Story 3.2's RegionAnnotator)** (AC1, AC9)
  - [ ] Selecting a region in Annotate mode opens the editor panel. The panel is a sibling of the image, not a modal — Annotorious's selection event is the trigger.
  - [ ] Selection state: `selectedRegionId: string | null` in SourceView state. On selection change, the editor renders for that region; on deselect (click outside / Esc), the editor closes.
  - [ ] Pass `onSave` callback that:
    1. Updates the region's `attachment` in the local regions array.
    2. Triggers the debounced `update_source_regions` save (existing flow from Story 3.2).
    3. For claim attachments: also calls `createEvidence` first, awaits its response, then proceeds.

- [ ] **Task 7 — Attachment indicators on read-only region overlays** (AC9)
  - [ ] Update Story 3.2's read-only overlay rendering to show a small icon per region based on `attachment.kind`. Icons: emoji or MUI icons (e.g., `EditNoteIcon` / `ScienceIcon` / `StickyNote2Icon`).
  - [ ] Hover tooltip with first 50 chars of the attachment text (truncated with ellipsis if longer).

- [ ] **Task 8 — Component tests** (AC10)
  - [ ] `AttachmentEditor.test.tsx`: each branch (transcription / claim / note); type-switch confirm dialog; Save → onSave called with right shape; Esc cancels.
  - [ ] `use-create-evidence.test.tsx`: hook invocation + invalidation keys.
  - [ ] Integration test: the two-step claim flow. Mock `fetch` to respond to `create_evidence` first (returns `{ request_id, status: 'staged', evidence_id }` — wait, does the create_evidence response include the new evidence_id?). **Verify the response shape during implementation** — if not in the response, the SPA needs another mechanism to learn the new ID (e.g., reading the staged file).

- [ ] **Task 9 — Schema validation for the region `attachment` field in `update_source_regions` op** (Story 3.2 extension)
  - [ ] Story 3.2's `update-source-regions.ts` should already validate the shape via the schema; verify it includes the `attachment.oneOf` discriminator.
  - [ ] If Story 3.2 deferred attachment validation (focused only on shape coordinates), extend the operation's `parseArgs` now.

- [ ] **Task 10 — Run all gates**
  - [ ] Rebuild core defensively.
  - [ ] All package tests green.
  - [ ] Manual smoke: full flow — draw a region → select it → add a transcription → save → see "pending review" → approve → reload → transcription persists.

## Dev Notes

### What this story is, exactly

The **content-attachment layer** for Sources. Story 3.2 shipped regions as bounding boxes; Story 3.3 fills them with meaning. After 3.3 lands, a user can highlight a specific row in a census scan and write "Otto Reppot, age 43, born Cologne" with a surety badge — that becomes a structured Evidence claim the rest of the system reasons about.

### The two-step claim flow is the interesting part

For transcription + note, the flow is simple — modify the Source's regions array, save via `update_source_regions`. One staged write.

For **claim**, the flow is:
1. Create a new Evidence row in the Source's `frontmatter.evidence[]` array (via existing `create_evidence` op). The Evidence carries the structured `statement`, `surety`, `qualifiers`, and `region_id`.
2. Update the region's `attachment` to `{ kind: 'claim', evidence_id }` (via `update_source_regions`).

Two staged writes. The user approves each separately via the per-item PendingReviewChip. **This is suboptimal UX for v0.5** — ideally the two writes share a `batch_id` so a single Approve approves both atomically. The architecture has the concept of batch IDs (see `_batch_id` in `write-route-helper.ts`); the SPA can mint one shared batch ID for the two writes. **Open question 1 below covers this.**

### Critical patterns to follow (project-context.md)

1. **Top-10 Rule 4 — snake_case at boundaries.** Wire shapes: `target_source_id`, `region_id`, `evidence_id`. JS variables are camelCase.
2. **Top-10 Rule 6 — AI Evidence defaults to surety: medium.** The SPA's claim form defaults the surety picker to "medium" when the human user opens it — matches the project's broader posture that medium is the default-uncertain.
3. **Top-10 Rule 1 — single-write-path.** Both stages of the claim flow go through staged writes; no shortcut.
4. **Same IME-composition guard from Story 2.6 patch P6** applies to the TranscriptionForm / ClaimForm / NoteForm text fields. Use the same `e.nativeEvent.isComposing` pattern.

### Files to UPDATE

- `packages/web/src/features/source/types.ts` (or wherever Region lives) — extend with attachment union
- `packages/web/src/features/source/RegionAnnotator.tsx` — read-only overlays gain attachment icons (Story 3.2's read-only rendering is extended)
- `packages/web/src/features/source/SourceView.tsx` — wire AttachmentEditor next to the image
- `packages/web/src/api/entities.ts` — add `createEvidence` wrapper
- `packages/web/src/api/entities.test.ts` — coverage

### Files to CREATE

```
packages/web/src/features/source/
├── AttachmentEditor.tsx
├── AttachmentEditor.test.tsx
├── TranscriptionForm.tsx                  (sub-component of AttachmentEditor)
├── ClaimForm.tsx                          (sub-component)
├── NoteForm.tsx                           (sub-component)
├── use-create-evidence.ts
└── use-create-evidence.test.tsx
```

### What this story does NOT touch

- **No Evidence detail page or edit page.** Editing existing Evidence outside the region-attachment flow is post-MVP.
- **No multi-attachment per region.** Schema permits exactly one of {transcription, claim, note} per region.
- **No language picker UI for transcription.** The `language` field is a plain text input — no dropdown of BCP-47 codes. Future polish.
- **No OCR or AI suggestions.** That's the MCP write surface (Epic 7).

### Library / framework requirements

- **MUI v9** — Select / ToggleButtonGroup / Dialog (for the confirm) / TextField. All already used.
- **No new icon libs** — use emoji OR existing @mui/icons-material.
- **No new dependencies overall.**

### Previous-story intelligence

- **Story 3.2 ships first.** This story extends 3.2's RegionAnnotator + adds the editor panel.
- **Story 2.6's ReasoningEditor** is the template for AttachmentEditor's form interactions (Esc cancel, Cmd/Ctrl+Enter save, IME guard, ProblemDetailsDisplay on error, debounce).
- **Story 1.9's create_evidence op** already exists server-side. The SPA just needs the wrapper + hook + form.
- **Story 2.4's SuretyBadge / ProvenanceBadge** consumed for the surety picker UI + provenance display.

### Open questions for the dev agent

1. **Batch the two-step claim flow into one logical commit?** The architecture supports `_batch_id` on staged writes. Recommendation: **yes**. Mint one ULID via `newBatchId()` in the SPA, pass `_batch_id` to both `create_evidence` and `update_source_regions`. When the user approves the first staged write, the system can optionally cascade-approve siblings in the same batch — but cascading-approve isn't a v0.5 feature. So in practice the user still clicks Approve twice, but the batch_id makes the audit trail show them as one logical operation. Verify the existing approve op honors batch_id semantics; if not, defer to Epic 7.
2. **Does `create_evidence`'s response payload include the new Evidence's id?** Check `packages/server/src/routes/create-evidence.ts` + `packages/server/src/operations/execute.ts`. If the response is only `{ request_id, status: 'staged' }`, the SPA can't easily learn the new evidence_id without reading the staged file. Workaround: mint the evidence_id CLIENT-SIDE via `newEvidenceId()` from the `@ancestry-manager/core` types and pass it as part of the args; the server uses the client's id rather than minting its own. **Verify this is supported by `create_evidence`'s parseArgs — it may currently mint server-side only.** If not supported, this story needs a server-side change to accept an optional client-supplied evidence_id.
3. **AttachmentEditor positioning** — side panel vs modal vs inline below the image? Recommendation: side panel on desktop (md+ breakpoint), full-screen modal on mobile.
4. **The "Remove attachment" button's confirmation dialog** — AC6 says confirm on type-switch. Should removal also confirm? Recommendation: yes for non-empty attachments. No for empty ones.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of Epic 3 bulk creation. Two-step claim flow flagged as the integration risk. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
