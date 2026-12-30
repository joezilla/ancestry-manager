# Story 32.7: Storage maintenance, overview first

Status: review

## Story

As the archive's owner,
I want the Storage maintenance page to tell me at a glance whether my files are fine, name every file and record it lists, and let me fix problems or look at unused files before deleting them,
so that I can keep the file store tidy without guessing what a fingerprint is or losing a scan I still want.

## Acceptance Criteria

1. Attachments are named by `original_filename` (else the file name of `local_path`) in the index, so lists stop showing "Unknown attachment". Indexes built before are re-named once at server start (`index_meta` key `attachment_names_v1`); a rebuild marks it done.
2. The page opens with a status card: "All N files are stored and intact" (green) or "N files need attention" (amber), with figures for records, stored files, space used, uploads waiting and space that can be freed, plus "Checked … ago" and Check again.
3. Each problem is one card: the file name, IdCopy for the attachment, the problem in words, the records that use it by name (links), and fixes: missing → Upload the file again (accepted only if the upload's sha256 matches); size mismatch → Check the stored copy (reads and hashes one file); every card → Open the record.
4. Unused files are listed with a thumbnail, last file name (or the type, "name not known"), the record it was last attached to (link, or "deleted"), size and date. Each has View and Reattach…. Only ticked files can be deleted. Files kept by the grace period or of unknown age are listed with a "Kept until …" / "Unknown age" chip and can't be ticked. Off main, a note explains why nothing can be deleted and no checkbox is offered.
5. View shows the file (image, PDF, text, audio, video; others: download only). Reattach searches people, sources and artifacts, offers roles for the type, then creates a new attachment record for the stored file (`create_attachment`, storage blob, `direct_execute`) and attaches it (`attach_to_entity`). The delete dialog names the files.
6. Files uploaded more than once are summarised with the records involved, by name (no "keep one" action yet).
7. New routes `GET /api/blobs/content/:sha256` (sniffed type; inline only from the serving allow-list; nosniff; no-store) and `GET /api/blobs/verify/:sha256` share the maintenance guards and permission; the audit adds `attachments` (names, users) and the unused list adds `last_known` (from `git log -p` of attachment-records/) and `off_main_branch`.
8. Works from 360 px; tokens and Material Symbols only; dark mode.

## Tasks / Subtasks

- [x] Core: attachment display names; `backfillAttachmentNames`; `describeBlobsFromHistory`; `verifyStoredBlob` (AC 1, 4, 7)
- [x] Server: audit/unreferenced enrichment, content and verify routes, permissions, local-mode route fixture, startup backfill (AC 7)
- [x] Web: StatusCard, NeedsAttention, FreeUpSpace, UnusedFileDialog, DuplicateUploads, MaintenancePage; delete dialog names; `entityHref` (AC 2–6, 8)
- [x] Tests: core naming/backfill, server routes, page tests (AC 1–7)
- [x] Checked against the owner's running app (counts only) at desktop and 390 px

## Dev Agent Record

### Completion Notes

- History lookup is one `git log -p --unified=400` over attachment-records/ (about 0.3 s on the owner's repo) plus a bounded `git grep` per removal (max 200).
- On the owner's install all 434 unused files were stored today and never referenced in this clone's history, and the data repo is on the working branch `test`: the page says so and offers no delete.
- The type of an unused file without history is found by a HEAD request to the content route; files whose type can't be found can't be reattached (download instead).

### File List

- packages/core/src/attachments/blob-history.ts (new)
- packages/core/src/attachments/audit.ts, attachments/index.ts
- packages/core/src/index-db/attachment-names.ts (new), attachment-names.test.ts (new), upsert.ts, rebuild.ts, index.ts
- packages/server/src/routes/blob-maintenance.ts, blob-maintenance-names.ts (new), blob-maintenance-names.test.ts (new)
- packages/server/src/context.ts, auth/permissions.ts, auth/local-mode-routes.txt
- packages/web/src/api/blob-maintenance.ts, ui/EntityLink.tsx, ui/index.ts
- packages/web/src/features/maintenance/MaintenancePage.tsx, MaintenancePage.test.tsx, DeleteUnusedFilesDialog.tsx, StatusCard.tsx (new), NeedsAttention.tsx (new), FreeUpSpace.tsx (new), UnusedFileDialog.tsx (new), DuplicateUploads.tsx (new)
- _bmad-output/planning-artifacts/epics.md

## Change Log

- 2026-12-30: built from the approved prototype; not committed (owner tests first).
