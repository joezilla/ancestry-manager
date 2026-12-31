# Story 3.4: Edit Source Metadata and "Retain Source Without Transcription" State

Status: done

<!-- Closed 2026-12-31 (gap check): built in 4fba9f6 (May 2026) but the task boxes were never ticked. The components and server op exist and are tested, but the source page does not render them: what is missing moved to Story 32.11. -->

## Story

**As** the user,
**I want** to edit a Source's metadata (title, author, date, repository, tags, surety, visibility) and explicitly mark a Source as "retained without transcription,"
**So that** I can correct, enrich, and curate my Source library — and acknowledge Sources I want to keep in the archive even though I haven't transcribed them yet.

## Acceptance Criteria

**AC1 — A "Edit metadata" button on Source Detail toggles the metadata view into an edit form.** The button (top-right of the SourceMetadata card from Story 3.1) flips the card between read-only display and a React Hook Form-driven edit form. The form is inline (no modal) and the rest of the page (image, regions, etc.) stays visible.

**AC2 — All editable fields** are surfaced in the form: `title` (text), `author` (text), `date` (DateValue picker — exact/circa/before/after/between, matching the schema), `repository` (text — name of the archive holding the original), `tags` (chip-style multi-add input), `surety` (badge picker — low/medium/high), `visibility` (radio: private / shared / public). Fields are derived from `source.schema.json` — verify the field list against the schema at implementation time.

**AC3 — A new "Retain without transcription" toggle** appears in the edit form. When ON, the Source's `frontmatter.retained_without_transcription = true` is set. Visible effect: the read-only view shows a "Retained" chip near the title, and the SourceList page (Story 3.1) renders a small indicator for retained-without-transcription Sources so the user can find them in a filter. **Schema check**: confirm `source.schema.json` already supports this field; if not, this story is a SCHEMA-change story and the schema must be extended via `pnpm schema:build` regeneration. Treat that as Task 1.

**AC4 — Form validation uses Zod derived from the JSON schema.** Use `json-schema-to-zod` (already in dependencies for the schema package — verify) to convert `source.schema.json`'s frontmatter section into a Zod schema, then wire it to React Hook Form via `@hookform/resolvers/zod`. **If `json-schema-to-zod` is not installed**, this story adds it as a new dependency for the web package (call out in Open Questions). The validation must catch: empty title, invalid surety value, invalid visibility value, mis-shaped DateValue.

**AC5 — Save button calls a new server op `update_source_metadata`**. The op accepts `{ source_id, frontmatter: Partial<SourceFrontmatter> }` and stages a write that, when committed, merges the partial frontmatter into the Source's existing frontmatter. The op preserves the Source's body content (transcription/notes outside frontmatter) and other frontmatter fields not in the partial. Single-write-path discipline: `withTransaction` + `processed_requests` idempotency, RFC 9457 problem-details on validation errors.

**AC6 — Save shows a `PendingReviewChip`** (from Story 2.6) inline with the metadata card, with Approve / Reject actions. Approving commits the change via the existing staged-write commit path. Rejecting discards the staged write. On approval, the metadata card re-fetches and shows the new values.

**AC7 — Cancel button discards the form state and reverts to read-only view.** Confirm dialog only if the form is dirty. Patterns from Story 2.6's ReasoningEditor (IME-composition guard, Esc cancels, Cmd/Ctrl+Enter saves) apply consistently to multi-field forms — Esc cancels with a confirm if dirty.

**AC8 — Display provenance + relative time for the last metadata edit.** Read-only view shows a small caption like "Last edited 3 days ago by you" using Story 2.7's `formatRelativeTime` + the Source's `frontmatter.updated_by` + `frontmatter.updated`.

**AC9 — Source List page shows a "Retained" filter chip** (Story 3.1 extension): a chip in the toolbar that filters the list to Sources with `retained_without_transcription === true`. Clicking the chip toggles the filter. When filter is active, the chip changes color and a count appears.

**AC10 — Tests cover validation, save flow, and the retained toggle.** Component tests for the edit form (each field's validation, dirty/cancel behavior, save flow). Server tests for the `update_source_metadata` op (partial merge, idempotency, validation errors). Integration test: edit → save → approve → re-fetch → values reflect.

## Tasks/Subtasks

- [ ] **Task 1 — Schema check + extend if necessary** (AC3)
  - [ ] Read `packages/schema/source.schema.json` (or wherever the source schema lives — Story 1.1 set this up).
  - [ ] Verify `retained_without_transcription: boolean` field exists in the Source frontmatter schema.
  - [ ] If absent: add it as a non-required optional boolean. Run `pnpm schema:build`.
  - [ ] Regenerate any TypeScript types derived from the schema (e.g., via `json-schema-to-ts` if used).

- [ ] **Task 2 — Server: new operation `update_source_metadata`** (AC5)
  - [ ] Create `packages/server/src/operations/update-source-metadata.ts`. Pattern follows `update-conclusion.ts` and `update-source-regions.ts`.
  - [ ] `parseArgs` validates: `source_id` is a valid `S-...` ULID; `frontmatter` is an object with only known schema keys; rejects extra properties (Story 2.6 review patch P14 lesson).
  - [ ] Operation reads the existing Source markdown, deep-merges the partial frontmatter (NOT shallow — `tags` array should replace, not concat; specific merge rules per field documented in `update-conclusion.ts`'s history), serializes back to markdown.
  - [ ] Updates `frontmatter.updated` to ISO timestamp + `frontmatter.updated_by` to the provenance from the request.
  - [ ] Wraps in `withTransaction` for atomic-commit + idempotency.
  - [ ] Route at `packages/server/src/routes/update-source-metadata.ts` via `registerWriteRoute` helper.

- [ ] **Task 3 — Server tests** (AC10)
  - [ ] `update-source-metadata.test.ts`: happy path (single-field edit), multi-field edit, retained toggle, validation errors (empty title, invalid surety), extra-property rejection, idempotency replay.
  - [ ] Route integration test in `update-source-metadata.test.ts` (route file).

- [ ] **Task 4 — Web: API client wrapper** (AC5)
  - [ ] Add `updateSourceMetadata(args, requestId?)` to `packages/web/src/api/entities.ts`. Sends `HUMAN_UI_PROVENANCE_HEADERS`.
  - [ ] Co-located test.

- [ ] **Task 5 — Web: mutation hook** (AC6)
  - [ ] `packages/web/src/features/source/use-update-source-metadata.ts`. Pattern follows `useUpdateConclusion`. Invalidates `['source', id]`, `['sources-list']`, `['recent-edits']`.
  - [ ] Co-located test.

- [ ] **Task 6 — Web: derive Zod schema from JSON schema** (AC4)
  - [ ] Check `package.json` for `json-schema-to-zod`. If not present, add it to `packages/web` (or `packages/schema` if reused).
  - [ ] Build a small util `packages/web/src/features/source/source-metadata-zod.ts` that imports `source.schema.json` and converts it. Cache the resulting Zod schema at module-load (avoid re-deriving per render).
  - [ ] Open question: do we want the conversion at runtime, or pre-build a `.ts` artifact? For v0.5, runtime is fine; revisit if bundle size or startup time grows.

- [ ] **Task 7 — Web: `SourceMetadataEditor.tsx` component** (AC1, AC2, AC3, AC7)
  - [ ] React Hook Form with `zodResolver(sourceMetadataZodSchema)`.
  - [ ] One field per AC2 entry. Use existing UI primitives where they exist: `SuretyBadge` for the surety picker, MUI `<TextField>` / `<Autocomplete>` / `<Chip>` / `<RadioGroup>`.
  - [ ] DateValue picker: reuse from Story 2.5's display code if a picker exists; otherwise build a minimal one with the same precision selector pattern.
  - [ ] Tag input: MUI `<Autocomplete multiple freeSolo>` is the standard pattern.
  - [ ] Save (Cmd/Ctrl+Enter), Cancel (Esc with confirm-if-dirty), IME-composition guard on all text inputs.

- [ ] **Task 8 — Web: integrate into SourceMetadata card** (AC1, AC6, AC8)
  - [ ] Add "Edit metadata" button to Story 3.1's `SourceMetadata.tsx`. Pencil icon, right-aligned.
  - [ ] Toggle state in `SourceView.tsx` (or in `SourceMetadata` directly): `isEditingMetadata: boolean`.
  - [ ] When editing, render `SourceMetadataEditor` instead of the read-only view.
  - [ ] After save success, show `PendingReviewChip` inline. On `onResolved`, exit edit mode and re-fetch.
  - [ ] Read-only view shows "Retained" chip if `retained_without_transcription === true`.
  - [ ] Read-only view shows "Last edited X ago by Y" caption.

- [ ] **Task 9 — Web: SourceList filter chip** (AC9)
  - [ ] Add a "Retained only" chip to Story 3.1's `SourcesPage.tsx` toolbar (or wherever the list filters live).
  - [ ] State held locally in the page. Filter applied at the query layer if the server supports `retained_without_transcription` as a query param; otherwise client-side filter on the fetched list.
  - [ ] Show a count badge on the chip when active.

- [ ] **Task 10 — Web component tests** (AC10)
  - [ ] `SourceMetadataEditor.test.tsx`: each field renders, validation errors surface, dirty/cancel confirm dialog, save calls mutation with right shape, IME guard on Cmd/Ctrl+Enter.
  - [ ] `SourcesPage.test.tsx` extension: retained filter chip toggles correctly.

- [ ] **Task 11 — Final gates**
  - [ ] Rebuild core defensively.
  - [ ] All package tests green.
  - [ ] Manual smoke: full edit flow — pencil → edit title → save → pending chip appears → approve → title updates in card + appears in SourceList.
  - [ ] Manual smoke: retained toggle on → save → approve → "Retained" chip in detail view + filter chip on list page shows the Source when filter is active.

## Dev Notes

### What this story closes out

After this story, Epic 3 ships a complete Source lifecycle: create (existing — via GEDCOM import or manual `create_source`), list/detail (3.1), annotate regions (3.2), attach content per region (3.3), and curate metadata + mark retained (3.4). The Source becomes a first-class citizen in the app.

### Why "retain without transcription" is its own feature, not implicit

In genealogy archives, many Sources are kept as photographic evidence but never fully transcribed (e.g., a 200-page parish register where only one entry is relevant). Without an explicit "retained" marker, those Sources look "abandoned" — like the user started but didn't finish. The marker says: "this is curated, intentional, complete-for-now." It's a small feature with outsize UX value.

### Critical patterns to follow (project-context.md)

1. **Top-10 Rule 1 — single-write-path.** All edits go through `update_source_metadata` op + staged write + approval. No direct file writes.
2. **Top-10 Rule 4 — snake_case at boundaries.** `source_id`, `retained_without_transcription`, `frontmatter`.
3. **Top-10 Rule 10 — RFC 9457 problem-details on validation errors.** Surface via `ProblemDetailsDisplay` (Story 2.4).
4. **FR60 — no silent autocorrect.** Even tag normalization (e.g., lowercasing) must go through the staged-write flow if it changes user-visible content.
5. **NFR21 — never log canonical-store content.** Validation errors must redact field values from logs.

### Files to UPDATE

- `packages/schema/source.schema.json` — possibly add `retained_without_transcription` (Task 1)
- `packages/web/src/features/source/SourceMetadata.tsx` — add Edit button, edit-mode toggle, "Retained" chip
- `packages/web/src/features/source/SourcesPage.tsx` (or wherever Story 3.1 put the list) — add retained filter chip
- `packages/web/src/api/entities.ts` — add `updateSourceMetadata`
- `packages/web/src/api/entities.test.ts` — coverage
- `packages/server/src/routes/index.ts` (or wherever routes are registered) — wire new route

### Files to CREATE

```
packages/server/src/operations/update-source-metadata.ts
packages/server/src/operations/update-source-metadata.test.ts
packages/server/src/routes/update-source-metadata.ts
packages/server/src/routes/update-source-metadata.test.ts

packages/web/src/features/source/SourceMetadataEditor.tsx
packages/web/src/features/source/SourceMetadataEditor.test.tsx
packages/web/src/features/source/source-metadata-zod.ts
packages/web/src/features/source/use-update-source-metadata.ts
packages/web/src/features/source/use-update-source-metadata.test.tsx
```

### What this story does NOT touch

- **No deletion of Sources.** A "delete Source" story is post-MVP; soft-delete via visibility=private or tag=archive is the v0.5 workaround.
- **No bulk metadata edit.** One Source at a time.
- **No structured repository entity.** `repository` stays a free-text field; promoting it to a first-class Repository entity (with addresses, archive codes, etc.) is post-MVP.
- **No tag taxonomy / autocomplete from existing tags.** Tags are free-text via Autocomplete `freeSolo`; tag suggestions from the index are a future polish.

### Library / framework requirements

- **React Hook Form + Zod** — should be in `packages/web` already per architecture (project-context.md mentions it). If not, add: `react-hook-form`, `@hookform/resolvers`, `zod`, `json-schema-to-zod`.
- **MUI v9** — Autocomplete (multiple, freeSolo), RadioGroup, TextField, Chip, Dialog (for cancel-confirm).
- **No new icon libs.**

### Previous-story intelligence

- **Story 3.1** owns `SourceMetadata.tsx`. Story 3.4 extends it. Read its final shape before editing.
- **Story 2.6's ReasoningEditor** is the smaller cousin of this form — same IME guard, same Esc/Cmd+Enter pattern, same PendingReviewChip integration. The patterns transfer; just multiply over more fields.
- **Story 2.6 review patch P14** (reject extra properties at parseArgs) — apply here too. The server op MUST reject unknown frontmatter keys to keep the schema discipline tight.
- **Story 2.5/2.6 review patch P10** (memoize derived arrays) — applies to any list-rendering inside the editor (e.g., tag chips).

### Open questions for the dev agent

1. **`json-schema-to-zod` installed?** If not, propose adding it to `packages/web/package.json`. Alternative: hand-write a Zod schema mirroring `source.schema.json` and add a test that asserts they agree.
2. **DateValue picker reuse.** Story 2.5 may have a read-only DateValue formatter only, not a picker. If no picker exists, this story builds the minimal one (precision dropdown + text input). Confirm before scope creep.
3. **Merge semantics for tags.** Replace (treat the form's tag array as authoritative) vs union (only add new tags). Recommendation: replace. The form shows all current tags; if the user removes one, that's an explicit deletion.
4. **Server-side filter param for retained.** Adding `?retained_only=true` to the list-sources endpoint is cleaner than client-side filtering for performance on large datasets. Recommendation: server-side. Small server change in `routes/list-sources.ts`.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of Epic 3 bulk creation. RHF + Zod-from-schema pattern introduced here; schema-extension flagged as conditional Task 1. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
