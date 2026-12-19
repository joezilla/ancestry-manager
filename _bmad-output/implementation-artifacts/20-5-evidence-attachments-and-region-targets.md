# Story 20.5: Evidence Attachments and Region Targets

Status: review

## Story

**As** a researcher, **I want** evidence to cite the scans it was read from, and regions to say which scan and page they mark. From connector feedback 2026-12-19 ("Attaching files to evidence items"; "Image regions that name which attachment and page they mark").

## Tasks / Subtasks

- [x] Schema (additive, no migration): Evidence `attachment_ids[]` (AT-, unique); Region `attachment_id` + `page` (integer ≥ 1, `dependentRequired` on attachment_id)
- [x] `create_evidence` accepts `attachment_ids`; validateAsync: each is in the Source's `attachments[]` or attached to it by an `attach_to_entity` staged in the same batch; apply re-checks
- [x] `update_source_regions` accepts `attachment_id` / `page` with the same check; description explains that a region's `attachment` is its annotation, not a file, and that the full list must be sent
- [x] Core `findStagedAttachToEntityInBatch()` / generic `findStagedPayloadInBatch()`
- [x] **Ordering fix:** bulk approve applied the attachment chain AFTER the rest of its batch (priorities 1/2 vs 0); now −2/−1 so evidence and regions citing a same-batch attachment apply after it (verified failing with the old order)
- [x] Web: Source page scan chooser (legacy image + image attachments, the migrated duplicate collapsed); the annotator shows and edits only the chosen scan's regions; untagged regions belong to the default scan; new regions are stamped with the scan's attachment_id
- [x] **Bug fix:** moving/resizing a region replaced it wholesale, dropping its transcription/claim/note and resetting created/created_by; now only the shape changes (`withUpdatedShape`)
- [x] **Follow-up (user report):** Sources whose scans are attachments (MCP imports; no legacy `image_local_path`) showed "(no image attached)" and their images only as unclickable file rows. Image attachments are now scans in the main viewer, and the right-column rows are thumbnails with captions that open the scan there; the chosen scan is in the URL (`?scan=AT-…`, also `?attachment_id=`)
- [x] SPEC.md: Evidence and Region fields
- [x] Tests: connector-feedback (+3), `source-scans.test.ts` (5), SourceView (+1)

## Dev Notes

- PDF pages: `page` is stored and validated, but regions are drawn only on images; the PDF viewer has no annotator yet.
- Regions drawn before this story have no attachment_id and keep showing on the main image.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Full suite 2616 passed / 3 skipped; typecheck, build clean; lint at baseline (98); audit clean. Browser check not done.

### File List

- packages/schema/spec/json-schema/evidence.schema.json, region.schema.json, SPEC.md
- packages/core/src/staging/find-staged.ts, staging/index.ts
- packages/server/src/operations/create-evidence.ts, update-source-regions.ts, bulk-approve.ts
- packages/server/src/mcp-tools/connector-feedback.test.ts
- packages/web/src/features/source/source-scans.ts (new), source-scans.test.ts (new), SourceView.tsx, SourceView.test.tsx, RegionAnnotator.tsx
- packages/web/src/features/person/types.ts
