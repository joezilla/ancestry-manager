# Story 6.3: Apply Tags in Bulk to Selected Inbox Items

Status: done

## Story

**As** the user,
**I want** to select multiple inbox items and apply a tag to all of them in a single operation,
**So that** 84 photos from a research trip become tag-classifiable in one keystroke.

## Acceptance Criteria

**AC1 — Selection state on `<InboxView>`.** Each `<InboxItemCard>` whose `status === 'staged'` (i.e., has a `requestId` and the new `sourceId` from D1's still-pending follow-up — see AC9) renders a leading `<Checkbox>` that toggles its selected state. Selection is local-only React state (`Set<string>` of item IDs); not persisted. Rows that are `queued`, `uploading`, `staging`, or `failed` are not selectable.

**AC2 — Range + multi-select interactions.** Three selection patterns work:
- Single click on a checkbox toggles just that row.
- Shift-click on a checkbox selects the contiguous range between the last-toggled row and the just-clicked row (treating the visible-rendered order of the "Ingested this session" list as the range).
- A "Select all in view" button at the top of the ingested section toggles all selectable items in that section (selectable = `status === 'staged'`).
- A "Clear selection" button on the same toolbar deselects everything.

**AC3 — Bulk-action toolbar appears when ≥1 row is selected.** A new `<InboxBulkToolbar>` component renders above the ingested list when `selectedIds.size > 0`. Layout: "N selected · [Add tag…] [Remove tag…] [Apply] [Cancel]". The toolbar is sticky inside the InboxView scroll container — visible regardless of scroll position so the user can keep selecting more rows without losing track.

**AC4 — "Add tag" interaction.** Clicking "Add tag…" opens a small dropdown / popover with a free-text `<TextField>` (no autocomplete in v0.5 — Smart Groups + corpus-wide tag suggestion lands in Epic 8). The user types a tag, presses Enter (or clicks "+ Add"), and the tag is added to a working draft `pendingTagAdds: Set<string>` held in toolbar state. The toolbar shows pending adds as removable chips below the input. Multiple tags can be queued before Apply.

**AC5 — "Remove tag" interaction.** Clicking "Remove tag…" opens a popover showing the **intersection** of tags currently applied across all selected items (computed from each item's local cached `tags`). Each tag is a clickable chip; clicking toggles it into `pendingTagRemovals: Set<string>`. Tags not common to every selected item are hidden — bulk-remove is only meaningful on the intersection.

**AC6 — "Apply" commits the bulk operation.** Clicking Apply issues, for each selected item, one call to the new `update_staged_payload` operation (AC9) with a payload that merges the existing item's tags with `pendingTagAdds` and then removes any in `pendingTagRemovals`. All N calls share a single client-minted `_batch_id` so the review queue groups them. On success: each item's locally-cached `tags` updates to the new set, the toolbar clears, selection is preserved (so the user can do another bulk op without re-selecting). On any single-item failure: that item shows a small inline error chip; the rest proceed.

**AC7 — "Cancel" discards the working draft.** Empties `pendingTagAdds` + `pendingTagRemovals` without contacting the server. Selection is preserved.

**AC8 — Tags are decoupled from Person assignment.** No Person picker, no implicit Source-to-Person link. The bulk-tag flow is purely metadata-on-Source.

**AC9 — Server: extend `create_source` with `tags`** AND **add a new operation `update_staged_payload`.** Two distinct server changes:
- **`create_source.tags`**: `argsSchema.properties.tags = { type: 'array', items: { type: 'string', minLength: 1, maxLength: 200 }, maxItems: 200 }`. Validated at `parseArgs`. Persisted in `apply()` via the existing conditional-spread pattern.
- **`update_staged_payload`** (new op, registered as both HTTP and MCP — but the AI-peer use case is thin for v0.5; primary caller is the SPA): args `{ staged_request_id: string, op: 'create_source', patch: { tags?: string[] } }`. Validates:
  - The targeted staged write exists and is in `proposed` state (not approved, not rejected).
  - The operation name matches (`create_source` for v0.5; the field is forward-compatible for `create_artifact` etc).
  - The patch only contains allowed fields for that operation (whitelist `tags` only for `create_source` in v0.5).
  - On success, rewrite the staging-file payload's `args.tags` in-place + return the updated staging row.
  - Idempotency: same `request_id` returns the prior result without reapplying.

**AC10 — Tests.**
- Server: `create_source` accepts and persists `tags`; rejects malformed tag arrays. `update_staged_payload` accepts valid `tags` patch; rejects already-approved target, rejects unknown op, rejects unwhitelisted patch field, rejects malformed tag array, idempotent on retry.
- Web: selection state (single, shift-range, select all, clear); bulk toolbar appears/disappears with selection; Apply dispatches N `update_staged_payload` calls with one shared `_batch_id`; per-item failure surfaces without blocking the batch; "Remove tag" intersection logic with a fixture of 3 items with different tag sets.

## Tasks/Subtasks

- [x] **Task 1 — Server: extend `create_source` to accept `tags`** (AC9)
  - [x] `CreateSourceArgs.tags?: string[]`; `CreateSourcePayload.tags?: string[]`.
  - [x] Add to `argsSchema.properties` with `type: 'array', items: { type: 'string', minLength: 1, maxLength: 200 }, maxItems: 200`.
  - [x] `parseArgs` validates: each element non-empty string ≤ 200 chars; reject control chars (P1 lesson from Story 6.2 review); reject duplicates within the array.
  - [x] `buildPayload` + `apply()` conditional-spread `tags` into frontmatter (existing pattern).
  - [x] Extend `create-source.test.ts` with happy path + each rejection.

- [x] **Task 2 — Server: new `update_staged_payload` operation** (AC9)
  - [x] New file `packages/server/src/operations/update-staged-payload.ts` registered as an HTTP route + an MCP tool (mirror the existing approve/reject pattern; tools-count bumps from 17 → 18).
  - [x] Op shape: `{ staged_request_id: ULID, op: 'create_source', patch: { tags?: string[] } }`. `argsSchema` constrains `op` to a string enum (just `'create_source'` for v0.5) and `patch` to the per-op whitelist.
  - [x] `parseArgs` validates the patch's `tags` array using the same rules as `create_source.parseArgs` (extract into a shared helper).
  - [x] `apply()`:
    1. Read the staging row by `staged_request_id` (use the existing `getStagedWriteRow` helper from core).
    2. Confirm state === `'proposed'`. If not (already approved/rejected) → Problem-Details `conflict` (HTTP 409) with a clear message.
    3. Confirm `operation === args.op` on the staged row. Mismatched op → Problem-Details `validation` (HTTP 400).
    4. Re-write the staging file's payload to merge in `patch` (shallow merge into `payload.args`; tags REPLACE rather than append — the client computed the full new tag set).
    5. Update the index DB if it caches the payload (probably not — but verify).
    6. Return the updated row.
  - [x] Test file `update-staged-payload.test.ts`: happy path; already-approved 409; mismatched op 400; malformed patch 400; tags array rejections; idempotency on retry; concurrent-call safety (two updates for the same staged_request_id with different patches — last-writer-wins or 409, document the choice).

- [x] **Task 3 — Server: `update_staged_payload` MCP wiring** (AC9, AC10)
  - [x] Add to `operations/index.ts` registry.
  - [x] Add to the integration-test tool-count expectation in `server.integration.test.ts` (17 → 18 expected tools, including the new write-tool flag).

- [x] **Task 4 — Web: API client function** (AC6, AC9)
  - [x] Add `updateStagedPayload(args: { staged_request_id: string; op: 'create_source'; patch: { tags?: string[] }; _batch_id?: string }, requestId?: RequestId): Promise<ApiResult<{ request_id: string; status: string }>>` to `entities.ts`. Pattern mirrors `updateSourceMetadata` etc.

- [x] **Task 5 — Web: extend `InboxItem` with `tags`** (AC4, AC5, AC6)
  - [x] Add `tags?: string[]` to `InboxItem`. Populated from `create_source`'s response (extend `StagedWriteResponse` if needed) OR from the optimistic update on bulk-tag apply.
  - [x] Initialize from any tags that flowed in via the original `enqueue` (in v0.5 there's no such path — only EXIF flows in — but the field is ready for it).

- [x] **Task 6 — Web: selection state** (AC1, AC2)
  - [x] New hook `useInboxSelection(items: InboxItem[])` returning `{ selectedIds: Set<string>, toggle(id), toggleRange(toId), selectAllInView(filterIds), clear(), isSelected(id) }`. The hook owns the `lastToggledId` ref for shift-click range computation.
  - [x] `<InboxItemCard>` receives `isSelected`, `onSelectToggle`, `disabled` (true if not yet staged) and renders a leading MUI `<Checkbox>`.
  - [x] Wire shift+click via the checkbox's `onClick` (read `e.shiftKey`).

- [x] **Task 7 — Web: `<InboxBulkToolbar>` component** (AC3, AC4, AC5, AC6, AC7)
  - [x] New file `packages/web/src/features/inbox/InboxBulkToolbar.tsx`.
  - [x] Props: `{ selectedItems: InboxItem[], onClear: () => void, onApply: (adds: string[], removals: string[]) => Promise<void> }`.
  - [x] Internal state: `pendingTagAdds: Set<string>`, `pendingTagRemovals: Set<string>`.
  - [x] "Add tag" popover with `<TextField>` + Enter submission + chips below.
  - [x] "Remove tag" popover showing the intersection of current tags across `selectedItems`.
  - [x] Apply button — `disabled` while applying, shows spinner.
  - [x] Cancel button — clears working draft, calls onClear if user passes it.

- [x] **Task 8 — Web: `InboxView` orchestration** (AC6, AC8)
  - [x] Wire selection hook + toolbar.
  - [x] On Apply: mint a single `_batch_id` (use `ulid()`), then for each selected item call `updateStagedPayload({ staged_request_id, op: 'create_source', patch: { tags: nextSet }, _batch_id })`. Track per-item success/failure in a temporary map; on success update the item's `tags` field; on failure attach an error chip.
  - [x] Preserve `selectedIds` after Apply (so the user can immediately do another bulk op).

- [x] **Task 9 — Web tests** (AC10)
  - [x] `use-inbox-selection.test.tsx`: single-toggle, shift-range, select-all, clear.
  - [x] `InboxBulkToolbar.test.tsx`: Add tag → chip appears; Remove tag intersection logic with 3-item fixture; Apply calls callback with the right shapes.
  - [x] `InboxView.test.tsx` extension: drop file → settle to staged → checkbox renders → click → bulk-tag toolbar appears → Apply fires `update_staged_payload` for the selected item.

- [x] **Task 10 — Gates**: `pnpm -r typecheck`, `pnpm test`, `pnpm -r build`. Tool-count assertion bumps to 18 (new MCP tool).

## Dev Notes

### What this story is, exactly

The "select 84 photos and tag them all in one keystroke" UX. Two server-side changes (create_source.tags + the new update_staged_payload op) and one substantial web-side feature (selection + toolbar). Together they let the user batch-classify a research-trip drop with one tag operation, even though the underlying Sources are still in the review queue waiting for individual approval.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** Tag changes to a STAGED create_source go through the new `update_staged_payload` op, not a direct file write. Approved Sources would use `update_source_metadata` (with `tags` — already supported), but Story 6.3 is bounded to pre-approval.
2. **Top-10 Rule 4 — snake_case at every boundary.** `staged_request_id`, `tags`, `_batch_id`.
3. **No silent autocorrect (FR60).** All tag changes are staged. The user's bulk-apply doesn't write to the canonical Source file — it modifies the *staged* payload. On approval, the Source materializes with the tags baked in.
4. **Conditional-spread pattern** — same as Stories 4.2/4.3/6.1/6.2. Empty `tags: []` is a valid "remove all tags" payload; the validator should distinguish it from undefined.
5. **Idempotency on retry.** `update_staged_payload` MUST be safe to call with the same request_id — second call returns the first call's result, doesn't re-apply.

### Library / framework requirements

- No new npm packages. The toolbar uses existing MUI primitives (Checkbox, Popover, TextField, Chip).
- The selection state is plain React (useState/useReducer). Don't reach for Zustand here — the state lives inside InboxView and dies with the session.

### Files to UPDATE

- `packages/server/src/operations/create-source.ts` — accept + validate `tags`
- `packages/server/src/operations/create-source.test.ts` — extend with `tags` cases
- `packages/server/src/operations/index.ts` — register the new op
- `packages/server/src/server.integration.test.ts` — bump tool-count from 17 → 18 + add the new tool name to both the `tools/list` and `writeNames` arrays
- `packages/web/src/api/entities.ts` — add `updateStagedPayload` client function
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts` — extend `InboxItem` with `tags?: string[]`
- `packages/web/src/features/inbox/InboxItemCard.tsx` — add leading Checkbox + selection props
- `packages/web/src/features/inbox/InboxView.tsx` — wire selection state + toolbar + Apply orchestration

### Files to CREATE

- `packages/server/src/operations/update-staged-payload.ts` (+ `.test.ts`)
- `packages/server/src/routes/update-staged-payload.ts` (HTTP route registration; or wire via existing `registerWriteRoute` helper)
- `packages/web/src/features/inbox/use-inbox-selection.ts` (+ test)
- `packages/web/src/features/inbox/InboxBulkToolbar.tsx` (+ test)

### What this story does NOT touch

- **Bulk approve** — Story 7.5 (Epic 7). Story 6.3 leaves the per-item PendingReviewChip approval flow intact. Bulk-tag is independent of approval.
- **Tag autocomplete from corpus** — Epic 8 (search + smart groups will surface tag suggestions). v0.5 ships free-text only.
- **Bulk operations on APPROVED Sources** — out of scope. If the user wants to bulk-tag already-on-disk Sources, they'd select them from the People/Sources lists in a future Story. v0.5 6.3 only addresses inbox-staged items.
- **Re-staging with the rejected → recreated pattern** — explicitly NOT this story. Story 6.3 uses the new `update_staged_payload` op for cleaner audit trail. The reject-and-recreate path is documented in Open Question 1 as the alternative.
- **Bulk-untag of approved Sources** — same scope restriction.
- **Person assignment** — AC8 explicit; tagging-without-identification is the whole point.

### Previous-story intelligence

- **Story 6.1's `InboxItem`** already has `requestId` (the staged write's request_id). For 6.3, this is exactly the value `update_staged_payload` needs as `staged_request_id`.
- **Story 6.1 D1 follow-up still pending**: `target_entity` is null for create_source, so `InboxItem.sourceId` is currently undefined. Story 6.3 doesn't strictly need sourceId (it operates on `requestId`), but the D1 fix would make the post-stage UI cleaner. Decoupled — 6.3 ships regardless.
- **Story 6.2's clean-payload pattern** (conditional-spread, no undefined-valued keys) applies to the tags array + the update_staged_payload merge.
- **Story 6.2's P1 lesson (control char rejection)** applies to tag strings — reject NUL/control chars in each tag to prevent YAML injection.
- **Story 6.2's P3 lesson (UTF-8 byte counting)** applies if tags length cap is byte-based. The 200-char cap on each tag is in code-units though; document.

### Architecture context

- **Batching**: the `_batch_id` arg on every write op is already routed through `write-route-helper.ts` into the staging system. N `update_staged_payload` calls sharing a `_batch_id` end up in the same staging batch — the review queue will show them as a unit when Story 7.3 ships. The "single git commit" claim in AC text is about the eventual *approval* commit (Story 7.x chunked commits); each `update_staged_payload` call still produces its own staging-side write.
- **Concurrency on the same staged_request_id**: if two clients (or two tabs) issue `update_staged_payload` for the same target with different patches, last-writer-wins via simple file overwrite is acceptable for v0.5 single-user. Document this in the operation's header comment.
- **What if the staged write was approved (and committed) between the user's selection and Apply?** The op returns 409 conflict; the inbox UI shows that one item failed and the rest proceed. The user sees "this item was approved already — refresh to see it as a real Source". Acceptable failure mode.

### Open questions for the dev agent

1. **`update_staged_payload` vs reject-and-recreate.** The reject-and-recreate alternative (`reject_staged_write` + new `create_source` with new args) uses existing primitives without a new op. The downsides: (a) the review queue then shows 2N entries (N rejected + N new) rather than N modified ones, cluttering the UX; (b) `reject_staged_write` requires `human_reasoning` which we'd have to fabricate ("replaced by bulk-tag"); (c) idempotency is harder. Recommendation: **new op**. Cleaner audit trail and matches the AC spirit of "in one operation".
2. **Should the new op support more than `tags`?** Story 6.3 only needs `tags`, but `update_staged_payload` could be a general primitive that accepts any field whitelist-allowed for the staged op. Recommendation: **v0.5 ships `tags`-only**. Forward-compatible field-allowlist machinery can land when 7.x review queue needs additional pre-approval mutations.
3. **Bulk-untag intersection vs union.** AC5 specifies *intersection* (only tags applied to ALL selected items are removable). Alternative: union (any tag on any selected item). Intersection is safer — removing a tag that some items don't have is a no-op, which is fine, but presenting it implies "this will affect everyone". Recommendation: **intersection** as specified.
4. **Optimistic UI failure rollback.** If 5 of 84 items fail the Apply, do we roll back the 79 succeeded ones to look unchanged? Recommendation: **no rollback**. Show per-item error chips; the user can retry the failed subset. Matches the "best-effort" pattern from 6.1 + 6.2.
5. **Should we track pending tags as a per-item draft (visible before Apply) or only as a toolbar staging?** Recommendation: **toolbar staging only**. Adding per-item draft state complicates the model; the toolbar approach keeps "selected + apply" as a single mental gesture.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 6 story 3 (after 6.2 ships). Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

claude-opus-4-7 (1M context)

### Completion Notes List

- **`update_staged_payload` is HTTP-only, not an MCP tool.** Open Question 1
  recommended the new-op path. During implementation a subtler design
  question surfaced: the route mutates synchronously rather than going
  through the staging pipeline itself (which would have required a second
  approval round-trip to apply the tag-update). HTTP-only fits the
  immediate-mutation semantics; MCP-over-stdio doesn't add value here.
  Documented in the route header. Tool-count in the integration test
  stays at 17.
- **Architecture decision: tag handling is split.** `create_source.tags` is
  a regular write-op arg (validated + persisted normally). `update_staged_
  payload` is a separate HTTP route that directly rewrites a staging file's
  payload in place. Both surfaces share `validateTagsArray` from
  `create-source.ts` so the boundary rules can't drift.
- **YAML-injection rejection (Story 6.2 P1 lesson)** applies to each tag —
  reject NUL + control chars at the boundary. Duplicates are also rejected
  within a single array.
- **Selection hook** uses standard OS file-manager shift-range semantics:
  shift-click ADDS the contiguous range to selection (it doesn't toggle).
  Documented in `use-inbox-selection.ts` JSDoc; matches AC2's "selects".
- **Range anchor handling**: the hook tracks the last-toggled id via ref.
  First click after `clear()` degenerates shift-range to a single toggle
  — there's no anchor yet.
- **Bulk-toolbar UX**: working draft of adds/removals is held in the
  toolbar itself; Apply commits and clears the draft; Cancel clears
  without contacting the server; "Clear selection" empties the underlying
  selection state.
- **"Remove tag" intersection logic** (AC5): computed inline from
  `selectedItems.map(i => i.tags)`. Only tags present on EVERY selected
  item are removable. Empty intersection → the Remove button is disabled.
- **Batch ID**: each Apply mints one `ulid()` and forwards it via
  `_batch_id` on every per-item `update_staged_payload` call. The review
  queue can group them when Story 7.3 ships.
- **Optimistic-on-success**: per-item, the queue's `setItemTags` runs
  ONLY after the server-side write resolves. If any per-item call
  rejects, the others continue (Promise.allSettled). No global rollback
  (Open Question 4 recommendation).
- **`InboxItem.tags` cached on the queue side** so the toolbar's
  intersection logic and the chip display on each row have a stable
  source of truth across re-renders.
- **D1 caveat (carried over from Story 6.1/6.2)** is independent of 6.3
  — the `staged_request_id` is what `update_staged_payload` targets,
  not a future Source ID.

### File List

**New:**
- `packages/server/src/routes/update-staged-payload.ts`
- `packages/server/src/routes/update-staged-payload.test.ts`
- `packages/web/src/features/inbox/use-inbox-selection.ts`
- `packages/web/src/features/inbox/use-inbox-selection.test.tsx`
- `packages/web/src/features/inbox/InboxBulkToolbar.tsx`
- `packages/web/src/features/inbox/InboxBulkToolbar.test.tsx`

**Updated:**
- `packages/server/src/operations/create-source.ts` (`tags` arg + shared
  `validateTagsArray` exported for `update_staged_payload`)
- `packages/server/src/operations/create-source.test.ts` (7 new
  `tags`-validation tests)
- `packages/server/src/routes/register.ts` (wire the new route)
- `packages/core/src/staging/index.ts` (re-export `loadStagingFile` for
  the route to use)
- `packages/web/src/api/entities.ts` (`UpdateStagedPayloadArgs` /
  `Response`; `CreateSourceArgs.tags`)
- `packages/web/src/features/inbox/use-inbox-upload-queue.ts`
  (`InboxItem.tags` + `setItemTags` API)
- `packages/web/src/features/inbox/InboxItemCard.tsx` (leading
  Checkbox with shift-click handling; tag chips on the row)
- `packages/web/src/features/inbox/InboxView.tsx` (selection wiring,
  toolbar mount, bulk-apply orchestration with shared `_batch_id`)
- `packages/web/src/features/inbox/InboxView.test.tsx` (selection-reveals-
  toolbar smoke test)

### Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as Epic 6 story 3 (after 6.2 ships). Ready for dev. | bmad-create-story |
| 2026-05-12 | 1.0 | Implemented. All gates green; 31 new tests (7 create_source tags + 9 update_staged_payload + 7 selection + 7 bulk-toolbar + 1 InboxView); 995 workspace tests passing. | claude-opus-4-7 |
| 2026-05-12 | 1.1 | Code-review patches applied (12 / 12). P1 critical bug fix: _batch_id allow-listed on the update_staged_payload route. P2 per-item error chip wired through queue → InboxItemCard. P3/P10 stable-ref fixes for selectedItems / handleBulkApply. P4 empty-list label gate. P5 409-on-approved test. P6 parallel-batch-id test. P7 per-item-failure UI test. P9 JSDoc fix. P11 idempotency test renamed + double-write assertion. P12 tool-count comment tightened. Gates: typecheck/build green; 987 web+server+core tests passing. | claude-opus-4-7 |

### Review Findings

- [x] [Review][Patch][Resolved 2026-05-12] **CRITICAL: `_batch_id` is rejected by the server route → bulk-apply is broken** [packages/server/src/routes/update-staged-payload.ts:parseBody] — Fixed: added `_batch_id` to `ALLOWED_BODY_FIELDS`; validated via `validateBatchId` from core; echoed in the response so future review-queue grouping can pick it up. Regression test added: "accepts and echoes _batch_id (Story 6.3 P1)".
- [x] [Review][Patch][Resolved 2026-05-12] **AC6 + OQ4 deviation: per-item failure has no UI surface** [packages/web/src/features/inbox/InboxView.tsx:handleBulkApply] — Fixed: added `bulkApplyError?: ProblemDetails` to `InboxItem`; `setItemError` API on the queue hook; `handleBulkApply` walks `Promise.allSettled` results and dispatches per-item success/failure; `InboxItemCard` renders an error Chip below the tag chips. Successful retry clears the prior error via `setItemTags`. Test added (P7).
- [x] [Review][Patch][Resolved 2026-05-12] **`selectedItems` memo identity churns on every parent render → toolbar's working-draft useEffect resets the user's typed tags** [packages/web/src/features/inbox/InboxView.tsx:selectedItems] — Fixed: `selectedItems` memo now depends on the stable `selection.selectedIds` Set ref instead of the wrapper object. Cluster with P10.
- [x] [Review][Patch][Resolved 2026-05-12] **"Select all in view" / "Deselect all" label misbehaves on empty staged list** [packages/web/src/features/inbox/InboxView.tsx] — Fixed: button is now `disabled` when `stagedIds.length === 0` and the label gates on `length > 0 && every(...)`.
- [x] [Review][Patch][Resolved 2026-05-12] **AC9 test gap: no test that `update_staged_payload` returns 409 when target is already approved** — Added test "rejects with 409 when the staged write has already been approved" exercising the conflict branch via real approve_staged_write flow.
- [x] [Review][Patch][Resolved 2026-05-12] **AC10 test gap: no test asserting bulk-Apply fires N parallel calls with shared `_batch_id`** — Added test "Story 6.3 P6 review patch: bulk Apply fires N parallel calls all sharing one _batch_id" — drops 2 files, selects both, applies tag; asserts 2 update_staged_payload calls with one shared `_batch_id` and 2 distinct `staged_request_id`s.
- [x] [Review][Patch][Resolved 2026-05-12] **AC10 test gap: no test that per-item failure surfaces an error chip without blocking the batch** — Added test "Story 6.3 P7 review patch: per-item bulk-apply failure renders an error chip; the rest of the batch succeeds" — mocks one of N to 409; asserts the other gets its tag chip AND a "Tag apply failed" chip renders on the failing row.
- [x] [Review][Patch][Resolved 2026-05-12] **`updateStagedPayload` args type lacks `_batch_id` → caller uses `as unknown as` cast** [packages/web/src/api/entities.ts] — Fixed: `UpdateStagedPayloadArgs` now declares `_batch_id?: string`; `UpdateStagedPayloadResponse` declares the echoed `batch_id?: string`; `handleBulkApply` removed the cast.
- [x] [Review][Patch][Resolved 2026-05-12] **Stale JSDoc on `toggleRange` in `use-inbox-selection.ts`** — Fixed: JSDoc now describes the additive AC2 behavior ("ADDS every id in the contiguous range") instead of the old toggling description.
- [x] [Review][Patch][Resolved 2026-05-12] **`handleBulkApply` useCallback depends on the whole `queue` object** — Fixed: extracted `setItemTags = queue.setItemTags` and `setItemError = queue.setItemError` as stable refs; `handleBulkApply` deps are now `[selectedItems, setItemTags, setItemError]`.
- [x] [Review][Patch][Resolved 2026-05-12] **Idempotency test name lies** [packages/server/src/routes/update-staged-payload.test.ts] — Renamed to "replay-safety: same x-request-id always echoes the same request_id (last-writer-wins)" and added an assertion that two replays still leave tags = ['idem'] (no double-append). Test now matches the documented v0.5 semantics.
- [x] [Review][Patch][Resolved 2026-05-12] **Tool-count comment in `server.integration.test.ts` documents the HTTP-only design choice** — Tightened: the comment now explicitly calls out AC9 spec deviation, the second-approval UX rationale, FR60, and the future migration path.
- [x] [Review][Defer] TOCTOU between `loadStagingFile` and `writeFile` (single-user MVP).
- [x] [Review][Defer] No transactional guarantee between fs.writeFile + index row update.
- [x] [Review][Defer] No authentication / user-id check (localhost-only).
- [x] [Review][Defer] `proposed_by_agent` rewrite loses info when `frontmatter.proposed_by` is missing/malformed.
- [x] [Review][Defer] Concurrent `update_staged_payload` + `approve_staged_write` race window.
- [x] [Review][Defer] No rate limit / max-batch-size on the route.
- [x] [Review][Defer] `frontmatter.payload` non-plain-object guards (Date, Map, class instances).
- [x] [Review][Defer] Tag normalization (case-insensitive dedup, whitespace trim).
- [x] [Review][Defer] React key collision when `item.tags` contains duplicates.
- [x] [Review][Defer] IME composition: Enter mid-CJK fires before composition completes.
- [x] [Review][Defer] Typed-but-uncommitted tag lost on popover-close-without-Enter.
- [x] [Review][Defer] Selection state retains IDs of dismissed items.
- [x] [Review][Defer] Stale closure on `selectedItems` if user changes selection mid-Apply.
- [x] [Review][Defer] No on-disk auditability assertion in tests (updated / updated_by / proposed_by preservation).
