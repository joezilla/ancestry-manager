# Story 32.4: IDs behind a copy control, names first

Status: review

<!-- Rootline 2.0, Epic 32. Branch v2. Rules: docs/ui/ui-rules.md §3; UX spec §11.8. Mockup: IdControl and ReviewQueue artboards (approved 2026-12-30). -->

## Story

As the owner,
I want every record shown by its name, with its ID one click away behind a tag icon,
so that pages are readable and I can still hand exact IDs to Claude.

## Acceptance Criteria

1. **Server names:**
   - `list_staged_writes` rows carry `target_name`;
   - `get_staged_write` carries `target_name` and `names` (every record ID in the target and payload, mapped to its name);
   - new `POST /api/resolve_names {ids}`: at most 200, read permission, unknown IDs left out. It is in `permissions.ts` and the pinned route list.
2. **`IdCopy`:** a tag icon whose tooltip shows the ID; click, tap or Enter copies it and shows a check and "Copied". It doesn't trigger a surrounding link or row.
3. **`EntityLink`:**
   - never shows a bare ID;
   - when no name is given, it looks the name up (requests in the same moment are batched into one `resolve_names` call);
   - when the record has no name, it reads "Unknown person", "Unknown source" and so on;
   - `showId` adds `IdCopy`.
4. **Operation labels:** shown in plain words from one map ("Change person details"). The technical name appears only in the provenance chip.
5. **Fixed screens:**
   - **Review queue:** table, detail heading, provenance panel, diff, spot-check, batch header, failure list.
   - **Person page:** staged writes banner, review tab, evidence claim, fact card, evidence chips.
   - **Source, artifact and place headers:** ID behind `IdCopy`; the place "ID" block removed.
   - **Lists:** the artifacts list (name is the link), region list, evidence list.
   - **Other:** attachment editor title, maintenance page, inbox card, custody and acquisition lists.
6. **Lint:** the "EntityLink needs displayName" warnings go from 19 to 0.

## Tasks / Subtasks

- [x] T1. Server: `names.ts` (`nameOf`, `namesFor`, `idsIn`), `target_name` and `names` on the staged-write routes, `resolve_names` route, permission and route fixture (+ tests).
- [x] T2. Web: `ui/IdCopy.tsx`, `ui/record-labels.ts` (`recordType`, `unknownLabel`, `operationLabel`), `api/names.ts` (`useEntityNames`, batched `useEntityName`), `EntityLink` lookup, `showId` (+ tests).
- [x] T3. Screens (AC 5).
- [x] T4. Tests updated to the rule; typecheck, lint, full suite; browser check.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- **Server:**
  - names come from the index (`entities.display_name`), the same lookup the to-do list uses;
  - `idsIn` walks the payload's strings and keys for record IDs (`P S A AR PL E SG AT TV TD AL PH CL`);
  - the list rows' `target_name` also reaches MCP clients (an additive field).
- **`EntityLink` lookup:**
  - It uses React Query keyed by ID; a module-level batcher collects every ID requested in the same tick into one `resolve_names` call (at most 200 per call).
  - Outside a `QueryClientProvider` it doesn't fetch. While loading it shows "…".
  - Explicit `displayName={null}` means "look it up".
- **Review queue:**
  - The table's Request and Operation columns become one Change column: the label, plus `IdCopy` for the request.
  - The detail heading reads "<Change>: <target name>".
  - The batch chip reads "Same batch", plus `IdCopy`.
- **Pickers:** the secondary-line IDs in `PersonPicker` and `PlaceEditor` stay. The rules allow a short ID there, next to the name.
- **Error details:** the error states in `EvidencePeek` still show the reference, as the rules allow in error details.
- **Tests:**
  - New: `resolve-names.test.ts` (4), `IdCopy.test.tsx` (3), and `EntityLink` tests (lookup batched into one call, unknown label, `showId`).
  - About 15 tests that expected bare IDs now expect names or "Unknown …" plus the copy control.
  - One diff test used invalid sample IDs, which never became links; it now uses valid ones.
- **Browser** (throwaway server on :3998, invented records, removed afterwards): the queue shows "Change source details · Letter from Karl to Elise, 1912". The detail heading names the target, and the diff says "Proposed update to <title>".
- **Checks:** typecheck 0; lint 0 errors. UI-rule warnings: EntityLink 0, `useSearchParams` 0; icons 35 are left for Story 32.6. Full suite: 425 files and 3,762 tests passed.

### File List

- **Server:**
  - `packages/server/src/names.ts` (new)
  - `packages/server/src/routes/resolve-names.ts` (new)
  - `packages/server/src/routes/resolve-names.test.ts` (new)
  - `packages/server/src/routes/list-staged-writes.ts`
  - `packages/server/src/routes/get-staged-write.ts`
  - `packages/server/src/routes/register.ts`
  - `packages/server/src/auth/permissions.ts`
  - `packages/server/src/auth/local-mode-routes.txt`
- **Web (new):**
  - `packages/web/src/ui/IdCopy.tsx`
  - `packages/web/src/ui/IdCopy.test.tsx`
  - `packages/web/src/ui/record-labels.ts`
  - `packages/web/src/api/names.ts`
- **Web (changed):**
  - `ui/EntityLink.tsx` (+ test), `ui/index.ts`, `api/entities.ts`
  - `ui/Markdown.test.tsx`, `ui/render-citations.test.tsx`
- **Review queue** (`packages/web/src/features/review-queue/`):
  - `ReviewQueueTable.tsx`, `StagedWriteDetailView.tsx`, `StagedWriteProvenancePanel.tsx` (+ test)
  - `ProposedDiff.tsx` (+ test), `SpotCheckModal.tsx`, `BatchHeader.tsx` (+ test)
  - `ReviewQueueView.tsx` (+ test, keyboard test)
- **Person** (`packages/web/src/features/person/`):
  - `StagedWritesBanner.tsx` (+ test), `ReviewQueueTab.tsx`, `EvidenceClaim.tsx` (+ test)
  - `edit/ConclusionCard.tsx` (+ test), `edit/EvidenceChips.tsx`
- **Source** (`packages/web/src/features/source/`): `SourceView.tsx`, `SourceEvidenceList.tsx`, `RegionList.tsx`, `AttachmentEditor.tsx`
- **Artifact** (`packages/web/src/features/artifact/`): `ArtifactView.tsx`, `ArtifactsListView.tsx`, `AcquisitionRecordsList.tsx`, `CustodyChainTimeline.tsx`
- **Other:**
  - `packages/web/src/features/place/PlaceView.tsx`
  - `packages/web/src/features/inbox/InboxItemCard.tsx`
  - `packages/web/src/features/maintenance/MaintenancePage.tsx`
  - `packages/web/src/features/backlinks/BacklinksPanel.test.tsx`

## Change Log

- 2026-12-30: Story created and implemented; status review.
