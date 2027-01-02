# Deferred Work

Tracks items intentionally deferred from code reviews. Each entry has a one-line description and a pointer to the source review.

## Deferred from: code review of 14-6-surface-pdf-transcript-matches-in-full-text-search-results (2026-05-22)

- **Whole-row keyboard Enter activating first-parent's link in `<AttachmentSearchResultItem>`**: AC7 calls for it but the implementation uses per-parent `<RouterLink>`s (Tab + Enter on each) to avoid invalid nested-anchor HTML (`<a>` inside `<a>`). Honoring AC7 literally would require either a focus-management approach (capture row Enter, dispatch to first parent's link) or accepting nested anchors. Trade-off documented in completion notes; defer pending UX feedback.
- **`?page=N` silently ignored for `kind: 'text'`**: `<AttachmentSlot>` forwards `initialPage` only on the `doc` branch; TranscriptViewer doesn't accept it. Future `<TranscriptViewer initialLine={N}>` could close the deep-link gap for transcripts (Story 14.6 ships PDF-only deep-linking; transcript indexing is itself deferred).
- **Staged-write attach precedes ref creation — search renders staged-attach as "Unbound"**: `findAttachmentParents` reflects canonical-store truth; during the propose-but-not-approved window, the parent's `attachments[]` change hasn't landed. The attachment-content match still surfaces in search results but with no parent link. Defensible but UX-confusing for multi-step propose-then-search workflows.
- **`replaceAttachmentRefs` runs `DELETE` on every upsert, even for entity types without `attachments[]`**: Place, Event, Smart Group all incur an empty-range DELETE. Trivial SQLite cost; flag for the write-throughput audit.
- **No upper bound on `page=N` digit length** in the SourceView/ArtifactView URL parser. `parseInt('9999999999999999999')` lands at IEEE 754 imprecision; `PDFViewer` clamps against `initialNumPages` when known but a huge value would survive if the Attachment's frontmatter lacks `page_count`. Defer pending real-world report.
- **Cap-then-page-sort loses rank-ordering signal**: after enrichment caps at 3 hits per attachment by rank, we re-sort the surviving 3 by `page_number ASC`. User sees pages 1, 2, 3 with no UI marker for the best-ranked. Consider prefix-marking the rank-best entry.
- **MUI `<Switch>` controlled-input lag** if a future router-navigation guard cancels `setParams`. Speculative — no such guard exists today; flag if `unsaved-changes-protection` lands.

## Deferred from: code review of 14-5-drop-artifactuploadmodal-image-only-restriction (2026-05-22)

- **ArtifactUploadModal lacks an `AbortController`**: closing/unmounting the modal mid-pipeline orphans in-flight HTTP requests; React fires setState-on-unmounted warnings; partial staged writes have no cleanup path. SourceUploadModal Story 13.7 added one; ArtifactUploadModal was tracked as deferred from that story. Substantial refactor — separate story.
- **`reset()` clobbers in-flight refs on close-during-submit**: `handleClose` guards via `if (submitting) return`, but the catch block sets `submitting=false` immediately on error, so a follow-up close wipes the partial-pipeline refs. Same AbortController-shaped fix.
- **Re-picking a file mid-modal can leak a stale Attachment binding**: `handleFile` clears `'upload'`/`'createAttachment'`/`'attachToEntity'` flags but `artifactIdRef` persists across file-swaps. If the first chained pipeline succeeded through attachToEntity, then the user picks a different file and re-saves, the second attachToEntity adds a SECOND entry to the same Artifact's `attachments[]` — the first AT-id is now an orphan ref in `attachments[]` with no UI affordance to remove it. SourceUploadModal doesn't have this because each save mints a fresh Source-ID; the cleaner fix needs an attachment-edit UI or a "clear all chained state on file-swap" mode.
- **`<AttachmentSlot>` shows `<ProblemDetailsDisplay>` per orphan ref**: if `attachments[]` contains AT-ids whose Attachment entities don't exist (mid-migration, manual edit, etc.), ArtifactView shows N stacked error blocks. Recovery affordance (remove orphan) needs an attachment-edit UI — explicitly out of 14.5 scope.
- **No reconciliation between client `detectedKind` (browser File MIME) and server `uploadResponseRef.kind` (magic-byte sniff)**: client uses `detectedKind` for cap check + preview; server's value flows into `ROLE_FOR_ARTIFACT[kind]`. Defensively correct (server wins) but if the two diverge (e.g., user drops a `.mp3` whose magic bytes are actually `application/octet-stream`), there's no surface to warn the user.
- **`kindForFile` returns `'bin'` fallback silently for unknown types**: combined with `KIND_RULES['bin'].hard_max = 100MB`, an arbitrary blob is uploadable under a generous cap with no UX warning. Pre-existing pattern from SourceUploadModal Story 13.7.
- **Cosmetic: `ICON_FOR_KIND.gedcom = 'style'` deviates from spec AC2's `account_tree`**: carried over from SourceUploadModal Story 13.7; consistent with prior behavior. Cosmetic / Material Symbols name swap if anyone cares.

## Deferred from: code review of 14-4-optional-audio-video-metadata-extraction-via-fluent-ffmpeg-gated-on-ffprobe (2026-05-22)

- **No re-probe if ffprobe is uninstalled or PATH-redirected mid-session**: the one-shot startup probe caches `ctx.ffprobeStatus`; if ffprobe is `brew uninstall ffmpeg`'d during a long-running server, fluent-ffmpeg has its own cached resolution and will surface `spawn ENOENT` on the next extraction call. Falls through to the best-effort warn log + skip — upload still succeeds — so functionally graceful, but a `/api/health/extraction` endpoint surfacing the cached vs. live state would be useful operationally.
- **fluent-ffmpeg double-callback defensive wrapper**: `ffprobe.js:175` registers the raw user callback on the `error` event (vs. fluent-ffmpeg's internal `handleCallback` with its `ended` guard). Our wrapper's `settled` flag prevents corruption, but an explicit once-guard at the wrapper layer would harden against future fluent-ffmpeg internals changes.
- **Windows `where ffprobe` matches `.bat`/`.cmd`/etc per PATHEXT**: combined with the binary-mismatch concern (closed by the setFfprobePath patch this review), creates a Windows-only PATH-hijack class. Our extractor now pins to the probed binary, but other libraries that re-resolve `ffprobe` could still pick a different one. v0.5 ships POSIX-first; revisit if Windows native support escalates.
- **`buildServerContext` mutates ctx after construction**: `ExtractionQueue` is constructed BEFORE `ffprobeStatus` is set on ctx. If a queue worker fired av-metadata extraction during the startup-microtask-window, it would see `ffprobeStatus === undefined`. Practical impact zero today (queue workers only handle PDF extraction), but pattern is fragile if the queue is later extended.
- **`extractionStart` declared even for `payload.kind !== 'doc'`**: dead measurement in `create_attachment.apply()`'s `not_applicable` branch — `performance.now()` is called unconditionally but only consumed by the succeeded/failed log branches. Micro-cleanup.
- **Test `fakeTx` is partial**: pattern-wide across the operations tests. If `create_attachment.apply` adds a new tx call later (e.g., `tx.readEntity`), tests fail with TypeError at runtime, not at typecheck. A shared `buildFakeTx()` helper would help.

## Deferred from: code review of 14-3-server-side-pdf-text-extraction-via-unpdf-into-attachment-text-fts5-table (2026-05-22)

- **Resume scanner races with in-flight `create_attachment` writes during the startup window**: `buildServerContext` awaits `resumePendingExtractions` BEFORE app listens, so the data-repo is in single-writer mode during the scan; the race is theoretical until/unless the resume is moved to a background task. Doc-comment on `resumePendingExtractions` notes "non-fatal" but doesn't call out this constraint.
- **`create_attachment.apply()` enqueues BEFORE the `withTransaction` commits**: the queue worker's microtask could fire before the entity file lands on disk via libuv. Self-healing in practice (`readEntity` throws ENOENT → worker logs warn + skips → next startup's resume scanner re-enqueues), but timing is sensitive to event-loop ordering between microtasks and macrotasks. A proper fix needs a post-commit callback on `withTransaction`.
- **`ExtractionQueue.drain()` doesn't await items enqueued during drain**: test-only concern; production code never calls `drain()`. Worth tightening if/when an admin-status endpoint surfaces queue depth.
- **`completeAttachmentExtraction` TOCTOU between `readEntity` and `tx.writeEntity`**: pre-existing pattern across every read-modify-write op in the codebase. Mitigated by `withTransaction`'s SQLite-write-lock serialization + the in-process extraction queue's concurrency=1.
- **NO_TEXT_LAYER detection lets garbage-text PDFs through**: if pdfjs returns mojibake (font-encoding misinterpretation) instead of empty strings, `pages.every((p) => p.trim().length === 0)` evaluates false and the extraction "succeeds" with garbage FTS rows. Detection would require character-class heuristics or a sample-decode round-trip.
- **Migration test in `index.test.ts` drops the FTS5 virtual table to simulate pre-14.3 DB rather than seeding a real pre-14.3-shaped DB**. Functional but the migration order could change in the future and the test would still pass.
- **`buildMinimalPdf` test fixture brittle to future pdfjs upgrades**: a stricter pdfjs version could reject the synthetic PDF format. Recommend adding a real ~5 KB PDF binary alongside the synthetic builder for redundancy.
- **`extractPdfText` returns successfully when `result.pages.length !== result.totalPages`**: defensive consistency check missing. Would surface a hypothetical pdfjs bug where per-page extraction returns fewer/more pages than the document header claims.

## Deferred from: code review of 14-2-render-audio-video-and-plain-text-transcripts-inline (2026-05-22)

- **`<TranscriptViewer>` fetches entire text file before pagination — no streaming or soft-cap**: bounded by NFR15a (25 MB text cap on upload), but a malicious or accidentally large text Attachment loads the full string into memory and runs `.split('\n')` over it. Defensive frontend hardening worth doing once a more general "large-payload guard" pattern is established.
- **`sanitizeForContentDisposition` only strips `"`, `\r`, `\n`**: doesn't handle `;`, `\\`, or non-ASCII per RFC 6266 (`filename*=UTF-8''…` encoding). Pre-existing pattern inherited from Story 3.1's path route; belongs to a project-wide content-disposition hardening pass, not story-scoped.
- **One-frame visual blip on `attachment_id` swap in `<TranscriptViewer>`**: reset `useEffect` fires after render, so a remount with a cached entity briefly shows previous `pageNumber` against new pagination. Self-healing within one frame; fix requires `useState`-derived-from-prop pattern or `key={attachment_id}` forced remount — both have tradeoffs. Revisit if user-visible.
- **No HTTP Range request support in `executeAttachment` byte path**: a `<video controls>` over a long video file cannot seek mid-playback. Pre-existing limitation of the `executeAttachment` delegate (Story 3.1); affects both the legacy path route and the new ID route. Significant scope — would need range-header parsing, partial-content (206) response, and ETag-aware conditional ranges.
- **No loading-state tests for `<AudioPlayer>`/`<VideoPlayer>`/`<TranscriptViewer>`**: Skeleton branch (`detail.isLoading || !detail.data`) is uncovered by the new test files. AttachmentSlot's wiring test covers it indirectly. Worth adding for parity with PDFViewer test coverage.
- **`serve-attachment.test.ts` does not cover the 304 conditional-GET branch**: ETag-driven fast-path inherited from the path route is exercised via `executeAttachment` but not specifically tested at the `/api/serve_attachment/:id` surface.
- **`AttachmentSlot.test.tsx` Skeleton-loading test asserts only the wrapper exists, not the Skeleton itself**: the `attachment-slot` testid renders in both loading and content states, so the test can never fail at the Skeleton level. Worth tightening with a positive Skeleton assertion (`querySelector('[class*=MuiSkeleton]')`).
- **`serve-attachment.test.ts` `..`-traversal test only checks status code, not which defense fired**: doesn't pin which of `executeAttachment`'s layered defenses (NUL/backslash reject, `..`-segment reject, prefix check, realpath check) caught the attack. Could weaken silently if defense layers are reorganized.
- **`serve_attachment` log line lacks `kind`, `size_bytes`, `status_code`**: operationally limited for tracking codec-failure incidence (relevant once the `onError` patch lands above), and for capacity planning on byte-throughput per kind.


## Deferred from: code review of 13-6-batch-id-chaining (2026-05-19)

- **Chained-bulk-approve atomicity (the SHOULD of Story 13.6 AC #4)**: within a single bulk-approve chunk, item N's `tx.writeEntity` is not visible to item N+1's `getEntityRow` because the chunk runs under one shared transaction. Result: a batch containing both `create_attachment` and chained `attach_to_entity` cannot be atomically approved in a single `bulk_approve_staged_writes` call — `attach_to_entity.apply` throws on the missing canonical Attachment. `reorderForChainedFlow` is necessary but not sufficient. Workaround: callers must approve in two sequential bulk-approve calls (create_attachment first, then attach_to_entity). True atomicity requires chunk-boundary surgery in core's bulk-approve (force one item per chunk for chained ops, or relax apply-time `getEntityRow` to consult pending tx writes). Tracked here; pick up in a follow-up story.
- **Bulk-reject unlink racing concurrent re-upload at the same `local_path`**: cross-cutting hardening — affects any future delete operation. Mitigation requires inode/sha guard or namespacing stored filenames to the proposal's `request_id`.
- **`(batch_id, operation)` SQL index on `staged_writes`**: performance optimization; defer until benchmarks justify on a large backlog.
- **O(N×M) file-reads in `find-staged` + bulk-reject orphan-risk loops**: realistic batches are small today; revisit when usage justifies.
- **`BulkRejectResultAugmented` shape not in a published JSON Schema**: project-wide MCP-tool-schema gap. Same defer as Story 13.5.
- **`batch_id` field in `UploadAttachmentResult` undocumented in published JSON Schema**: same MCP-tool-schema gap.
- **Multi-tenant authentication on `batch_id`**: v0.5 is single-user. Revisit when multi-tenant lands.
- **`validateBatchId` accepts non-distinguishing strings like `----`**: project-wide validator; tightening is a separate decision affecting every consumer.

## Deferred from: code review of 13-5-attach-to-entity-refinement (2026-05-19)

- **Concurrent staged-write read-modify-write race against the same target**: `apply()` does `readEntity → mutate frontmatter → tx.writeEntity` without an optimistic-concurrency check. Established project-wide pattern across every read-modify-write op (create-conclusion, update-conclusion, update-source-metadata, attach-portrait-to-person, etc.). Mitigated in practice by `withTransaction`'s SQLite-write-lock serialization at the canonical store and bulk-approve's sequential apply. Real concern but not a Story 13.5 regression.
- **Parent entity missing on disk → `readEntity` throws raw ENOENT → 500 instead of typed 404**: project-wide pattern across every apply that calls `readEntity`. Belongs to a server-wide error-mapping hardening pass.
- **`targetTypeFromId` fragility**: hardcoded `AR-` two-char branch with single-char fallback. If a future entity gains a two-char prefix starting with `P`/`S`/`E`, the dispatcher would mis-route. Defensive concern with no current bug; revisit when adding any new two-char prefix.
- **`tx.writeEntity` throwing a schema-validator error inside `apply()` surfaces as a raw 500**: project-wide pattern; the schema validator IS the canary.
- **`as any` / `as unknown as Record<string, unknown>` casts in apply + tests**: project-wide pattern across every op's apply that touches the loosely-typed per-entity frontmatter slots. Same defer as Story 13.4.
- **`additionalProperties: false` in argsSchema but not in `parseArgs`**: documented contract — MCP layer's Ajv path filters unknown keys; HTTP route via `registerWriteRoute` does the same. Established pattern.
- **Tool-count assertion in `server.integration.test.ts` is a brittle global**: requires touching whenever a tool is added (already churned in Story 13.5 to add `create_attachment`). Project-wide test-hygiene concern.
- **SPEC.md "redirects" wording**: not HTTP-protocol-level redirects (no 3xx, no `Location` header). Acceptable usage today; could be sharpened in a future SPEC.md polish pass.

## Deferred from: code review of 13-4-create-attachment-op (2026-05-19)

- **Slowloris / unbounded streamed-hash in `validateAsync` and `apply()`**: no `AbortSignal`, no timeout, no max-bytes guard on the stream-hash path. A slow disk, stalled NFS mount, or 50 GB pathological file ties up the handler for minutes. Same cross-cutting concern flagged by Story 13.3's review for the upload route; belongs to a server-wide hardening story.
- **Concurrent `create_attachment` calls amplify CPU + IO**: N AI peers concurrently calling create_attachment with 500 MB files = N×500 MB simultaneous hash + I/O work. No request-level semaphore. Pairs with the timeout/cancellation hardening above.
- **`tx.writeEntity` throwing inside `apply()` propagates raw stacks**: pre-existing pattern across all create-* ops. apply errors flow through the approve handler's error path today. Not a 13.4 regression.
- **Round-trip instability between `omitted` and `undefined`** for optional payload fields. Project-wide JSON/YAML serialization convention; affects every staged-write op's payload.
- **`as Record<string, unknown>` widening + field-by-field narrowing in parseArgs**: established project-wide pattern. Belongs to a type-cleanup pass.
- **`CreateAttachmentPayload.created_by` declared narrower than `OperationExecutionCtx.provenance`**: cosmetic typing nit; runtime is unaffected (write ops never carry `kind: 'human'` provenance).

## Deferred from: code review of 13-3-upload-attachment-magic-byte-sniff (2026-05-19)

- **Slow-stream / Slowloris timeout on `fileTypeStream` and the upload pipeline**: a malicious client can stall mid-stream and hold a handler indefinitely. Cross-cutting concern — every long-running route needs `AbortSignal` / idle-timeout policy, not just `upload_attachment`. Source: Blind Hunter F6 + Edge Case Hunter E13.
- **ZIP-as-GEDCOM acceptance**: a generic ZIP (DOCX, JAR, XLSX) classifies as `kind: gedcom` because `application/zip` lives in the gedcom allowlist for GEDZip bundles. Real defense requires GEDCOM-structure parsing — belongs to Story 15.1 / 15.3. Source: Blind Hunter F8.
- **Cross-validation gap between sniff/hash/EXIF**: hash runs over streamed bytes; EXIF re-reads from disk; file-type sniffs only the first 4 KB. Nothing asserts the on-disk file matches the hash. Defense-in-depth — Story 13.X future could `crypto.createHash` over the finalized file. Source: Blind Hunter F3.
- **`UPLOAD_ATTACHMENT_MAX_BYTES` deprecated-alias semantic change**: legacy constant went from 50 MiB literal to 500 MB (`Math.max(...KIND_RULES.hard_max)`). Only the route consumed it; no other code path affected today. Logged for awareness. Source: Blind Hunter F9.
- **TypeScript `any` and unchecked casts in the route**: `req as any` for file accessor, `input as Readable` in helper, `err as { code?: string }` everywhere. Plus missing exhaustiveness on `AttachmentKind` consumers (`TEXT_FALLBACK_KINDS`, `fallbackExtFor`). Belongs to a type-cleanup pass across the server package. Source: Blind Hunter F10.
- **Silent unlink on error paths drops the forensic trail**: failed-upload SHA + partial bytes vanish without logging. Belongs to observability story; Problem Details + `request.log` already cover most layers. Source: Blind Hunter F11.
- **Specific OS errors surface as generic 500**: ENOSPC, EROFS, EACCES, EMFILE all collapse to "Upload write failed". Operational quality — consistent with other server routes today. Source: Edge Case Hunter E8.
- **No startup-time check that `practical_max <= hard_max` per kind**: KIND_RULES is hand-curated and the invariant holds; a config-validator at bootstrap would catch future drift. Source: Edge Case Hunter E10.
- **Zero-byte uploads accepted with no specific guard**: semantically valid in the canonical store today; Story 13.4 schema may add `size_bytes: { minimum: 1 }`. Not a Story 13.3 concern. Source: Edge Case Hunter E12.

## Deferred from: code review of 12-7-person-centric-modals (2026-05-18)

- **`PERSON_QUERY_KEYS.stagedWrites` returns 2-element key but consumers expect 4-element shape**: invalidatePersonQueries invalidates `['staged-writes', id]` but StagedWritesBanner consumes `['staged-writes', 'by-target', id, 'proposed']`. The 4 12.7 modals add an explicit second invalidation to compensate. Pre-existing across Stories 3.2/12.x; refactor candidate. Source: Edge Case Hunter cross-cutting concern.
- **Modal state stale when focal-person query refetches mid-modal**: Cross-tab edge case where another tab approves a staged write affecting the focal person while a 12.7 modal is open. The modal captures focalPersonId/focalPersonName at mount; doesn't react to prop changes. Acknowledged in spec Pitfall 13; future story. Source: Edge Case Hunter L1.
- **`as unknown as typeof fetch` test cast — project-wide pattern**: Used across all existing test files (not just 12.7's). Bypasses type-checking on mock shape. Real refactor requires migrating to `vi.stubGlobal('fetch', ...)` + `vi.unstubAllGlobals()` project-wide. Source: Blind Hunter TS abuse #1.
- **`vi.restoreAllMocks` doesn't restore `globalThis.fetch`**: Direct global assignment isn't tracked by Vitest's mock registry. Every `beforeEach` overrides fetch in current test files, so leak is latent. Refactor candidate paired with the above. Source: Blind Hunter test quality.
- **Orphan `upload_attachment` files when chained create fails**: All 3 upload-modal flows can leave orphan binaries in `attachments/img/` if the staged create later fails on apply or is rejected by the curator. Needs server-side `temp/` + reaper OR deferred-binary-write pattern. Partially mitigated by AbortController patch but not eliminated. Source: Edge Case Hunter M10.
- **`_batch_id` chaining for SourceUploadModal + ArtifactUploadModal staged writes**: AC2/AC3 + Pitfall 3 require Story 6.3 `_batch_id` linkage so the review queue groups chained writes (createSource+createEvidence, createArtifact+updateArtifactMetadata) as one operation. Adding it requires extending 4 wrappers + 4 server-side parseArgs + the staged-writes apply-time correlation logic (~60 lines cross-package). Deferred from the Story 12.7 review fix pass; idempotency tracking (HIGH P5/P6/P7) addresses the worst symptom (duplicate ops on retry). Source: Acceptance Auditor #1 + Edge Case Hunter H5.
- **AbortController on `uploadAttachment`**: Modal close mid-upload orphans the in-flight request (consumes bandwidth, eventually completes, orphan attachment on disk). Identified by Blind+Edge in Story 12.7 review; fix is straightforward but requires plumbing AbortController.signal through the wrapper and integrating with the modal cleanup. Pairs naturally with the "orphan attachments when chained create fails" entry above. Source: Blind Hunter + Edge Case Hunter M1.

## Deferred from: code review of 12-6-edit-relationships-page (2026-05-17)

- **ProvenanceFooter coarse-fallback timestamps**: uses Person-level frontmatter timestamps for every relation row. Acknowledged in spec Pitfall 9 as v0.5 fallback; per-relation provenance requires schema work outside Story 12.6 scope. Source: Blind Hunter.
- **No re-hydration on `person` refetch**: multi-tab edge case where another tab invalidates the focal Person while edit page is open; user submits stale patch. Needs a "reset to server state" UX affordance. Source: Edge Case Hunter.
- **kindLockedTo `disabled` heuristic brittle**: conflates "primary single-kind section" with "whole picker disabled". Will dissolve once the draft-section-migration patch lands. Source: Blind Hunter.
- **schema_version not bumped for `end_reason` field**: additive, doesn't break old readers. Needs project-wide versioning policy review, not 12.6 scope. Source: Blind Hunter.
- **AutoMirrorCheckbox ULID → name flicker on first paint**: same loading-state class as PersonPicker pill. Address in a polish pass together with the PersonPicker '?'-skeleton patch. Source: Blind Hunter.
- **`computeInitials` duplicated between EditRelationshipsPage and PersonPicker**: minor duplication; spec acknowledges the "extract or duplicate" tradeoff. Source: Blind Hunter.
- **EditRelationshipsPage testid uses first 12 chars of OTHER id**: brittle to fixture collisions; not affecting current tests. Source: Blind Hunter.
- **RelEditSection key uses `relationIndex` — loses focus/scroll on rehydration after save error**: papercut; rehydration is rare. Source: Blind Hunter.

## Deferred from: code review of 8-3-implement-cross-cutting-categories (2026-05-15)

- **D1: `router.test.tsx` extensions for `/categories` + `/categories/:tag`** — same pattern as Story 8.2 deferred router-test extensions. Mechanical route resolution covered by Story 8.1's existing `/search` test; navigation correctness verified by `CategoryBrowseView.test.tsx`. Source: Acceptance Auditor.
- **D2: Diff includes Story 8.2 surface area** — Review-surface pollution from uncommitted Story 8.2 work, not a Story 8.3 defect. Will resolve when Story 8.2 is committed. Source: Acceptance Auditor.
- **D3: AC11 (optional schema description update) not done** — Explicitly optional in spec. Source: Acceptance Auditor.
- **D4: `useCategoryBrowse` cache-key on decoded tag** — Limited blast radius; only matters if a caller passes raw `tag` outside the route-derived path. Source: Edge Case Hunter.
- **D5: `aggregateTopLevels` "phantom parent" UX issue** — Browse `/categories/family` works even when no exact `category:family` tag exists. Documented behaviour; consider a "no exact tag" hint chip in a future patch. Source: Edge Case Hunter.
- **D6: `CategoryChip` raw-tag fallback for non-`category:` prefixes** — Unreachable from `EntityTagList` which gates the call. The test codifying the fallback is misleading; remove in cleanup pass. Source: Edge Case Hunter.
- **D7: `LIKE 'category:%'` lacks an `ESCAPE` clause** — Hardcoded literal pattern; not user-controlled. Brittle if refactored. Source: Edge Case Hunter.
- **D8: `CategoryBrowseView` breadcrumb fragility against literal `/` in tag names** — `/` is reserved as the separator; spec convention is documented. Source: Edge Case Hunter.
- **D9: CategoryChip test mocks `useNavigate` at module level** — Standard project pattern; latent footgun for future tests in the same file. Source: Edge Case Hunter.
- **D10: `/categories/` empty-string UX** — Same root cause as the empty-label bucket patch; will be fixed implicitly. Source: Edge Case Hunter.
- **D11: AC10 test count gap (~25 delivered vs ~30 target) — if user defers** — Pending decision; if deferred, this becomes a documented gap. Source: Acceptance Auditor.
- **D12: `use-categories.test.tsx` and `use-category-browse.test.tsx` not created** — Hook behavior tested transitively by Sidebar / IndexView / BrowseView component tests. Source: Acceptance Auditor.
- **D13: `CategoriesIndexView.test.tsx` not created** — Three render states tested via CategorySidebar and CategoryBrowseView for the same hook + similar rendering logic. Source: Acceptance Auditor.
- **D14: Inline `query.ts` / `routes/query.ts` test extensions live in `list-categories.test.ts`** — Same coverage achieved; tests would benefit from a future move pass. Source: Acceptance Auditor.
- **D15: `useCategoryBrowse` AbortSignal propagation unverified** — `apiGet` honors signals (verified in Story 8.1); not a defect, just unverified in this diff. Source: Edge Case Hunter.

## Deferred from: code review of 8-2-build-smart-groups-save-searches-as-auto-updating-folders (2026-05-15)

- **D1: AC22 — Smart Groups performance benchmark file omitted.** Inheritance from Story 8.1's `search.bench.test.ts` (FTS5 p95 ≈ 1.7ms over 5k entities) covers the dominant cost; `loadSmartGroupSummary`'s per-row file-read for ≤50 saved groups is sub-ms by direct calc. Add the bench when SG count grows beyond several hundred or when 8.5 introduces embedded queries. Source: Acceptance Auditor.
- **D2: AC17/Task 11.3 — `router.test.tsx` extensions skipped.** Story 8.1 already exercises the `/search` pattern this story mechanically copies; the two new routes route to thin one-liner re-exports. Add 2 navigation tests when the next router refactor touches this file. Source: Acceptance Auditor.
- **D3: AC14 — `api/smart-groups.test.ts` file missing (~6 tests target).** Server-route tests cover the wire shape end-to-end; the api wrapper is a thin URL-encoder. Add when patterns drift from `api/search.test.ts`. Source: Acceptance Auditor.
- **D4: `total` recomputed via second full index walk on every list call** [`routes/smart-groups.ts:151`]. Subsumed by the High-sev patch (use `countEntities` instead).
- **D5: `update_smart_group` writes empty-string `query.text` when neither patch nor existing has a query** [`update-smart-group.ts:210-214`]. Only fires for hand-corrupted files; the next `tx.writeEntity` validate path catches it. Source: Blind Hunter + Acceptance Auditor + Edge Case Hunter.
- **D6: `MAX_TEXT_LENGTH` re-check after `parseSearchQuery` is unreachable defensive code** [`create-smart-group.ts:139`, `update-smart-group.ts:137`]. Defensive belt-and-suspenders; cost is one comparison. Source: Blind Hunter.
- **D7: `parseDeleteSmartGroupArgs` runs `isValidId` after the regex already matched** [`delete-smart-group.ts:55-66`]. Defensive duplicate. Source: Blind Hunter.
- **D8: `isDirty` reports dirty for whitespace-only name edits** [`EditSmartGroupDialog.tsx:31`]. Triggers an unnecessary git commit with `fields_changed: ['name']` and no semantic change. Add trim-before-compare when noise becomes visible in `git log`. Source: Blind Hunter + Edge Case Hunter.
- **D9: description length check uses UTF-16 code units, JSON schema uses code points.** Emoji-heavy descriptions of ~1900 visible chars could pass server but fail schema validation. Use `[...str].length` when this surfaces. Source: Blind Hunter.
- **D10: `SaveSmartGroupDialog` silently rewrites trimmed query.** Button gates on `trimmed.length > 0`; dialog saves `query: { text: trimmed }`. Saved query may differ from typed query. UX papercut. Add an inline hint chip if it surfaces in user testing. Source: Blind Hunter.
- **D11: `tx.deleteEntity` race against concurrent update.** Solo-user app; low probability. Two SPA tabs deleting+editing simultaneously can lose the edit. Per-repo advisory lock (also in D1 from Story 7.5 review) would close this. Source: Edge Case Hunter.
- **D12: `parseSearchQuery` rewrites odd-quote input on save, irreversible.** User types `joh"n`, save normalizes to `"joh""n"`. Documented behaviour (degrade-to-phrase per 8.1 AC1). Add a UI warning when normalization triggers. Source: Edge Case Hunter.
- **D13: `SmartGroupView` renders blank "Last updated  UTC" for hand-edited files with missing `updated`.** `loadSmartGroupSummary` coerces missing fields to `''`. Only via hand-edit / corruption flow. Source: Edge Case Hunter.
- **D14: AC4 schema: no explicit `additionalProperties: true` at outer level.** JSON Schema default is `true`; matches spec intent. Cosmetic spec-vs-impl deviation. Source: Acceptance Auditor.
- **D15: AC15 — `useListKeyboard` not applied to `SmartGroupSidebar`.** Spec wording was "if it fits"; clicking + browser tab-nav works. Add Up/Down keyboard nav when the sidebar grows or surfaces a complaint. Source: Acceptance Auditor.
- **D16: AC18 — "Last updated <relative time>" rendered as absolute UTC.** Cosmetic spec deviation. Add `Intl.RelativeTimeFormat` when polish window opens. Source: Acceptance Auditor.
- **D17: AC11 — list endpoint accepts unknown query-string params silently.** Minor strictness gap; Fastify-schema sweep would close this. Source: Acceptance Auditor.
- **D18: AC3 — directory creation timing for older repos.** `writeEntityFile`'s `mkdir(..., { recursive: true })` lazily creates `smart-groups/` on first save. Verify with a test seeding a pre-Story-8.2 data repo when next touching this path. Source: Acceptance Auditor.
- **D19: AC20 — `SaveSmartGroupDialog` omits empty-string description from POST body.** Spec said empty-string allowed; UI sends only when non-empty. Cosmetic divergence. Source: Acceptance Auditor.
- **D20: PATCH cannot UNSET (remove) description.** Once set to non-empty, only patch-to-empty-string is possible. Add a `null` semantic if needed. Source: Edge Case Hunter.
- **D21: `name` schema allows leading/trailing whitespace.** Only via direct-write path; create/update routes trim before persist. Tighten with a `pattern: "^\\S.*\\S$|^\\S$"` when ranges of data correctness matter. Source: Edge Case Hunter.
- **D22: `parseSearchQuery` length check happens before trim.** Produces cosmetic double-"text" word in error messages. Cosmetic. Source: Edge Case Hunter.
- **D23: SmartGroupView 404 flash for one frame on delete.** TanStack invalidation refetches detail before navigation. Use `queryClient.removeQueries({ queryKey: ['smart-groups', 'detail', id] })` instead of invalidate on delete to suppress the flash. Source: Edge Case Hunter.
- **D24: `EditSmartGroupDialog` doesn't reset state on detail prop change.** Mitigated by parent unmount/remount on dialog open; latent for future callers. Source: Edge Case Hunter.
- **D25: `SaveSmartGroupDialog` maxLength bypass on paste.** Browser-input maxLength enforces typing but not paste / programmatic set; server caps at 200/2000. Add a controlled `onChange` clamp if it surfaces. Source: Edge Case Hunter.
- **D26: `replayed: true` flag never surfaces in SPA UX.** Once create-replay bug is fixed (High patch), this becomes moot — the cached result is the correct first-call result. Source: Edge Case Hunter.
- **D27: `apiPatch` doesn't handle `BodyInit` callers like `apiPost` does.** Latent for FormData/Blob future callers. Source: Edge Case Hunter.
- **D28: Smart Group's empty body preserved across updates verbatim.** If anyone hand-edits non-empty content into a SG body, FTS5 indexes it. Latent. Source: Edge Case Hunter.
- **D29: PATCH `:id` defense-in-depth against body `smart_group_id`.** URL wins via spread order; sending a mismatched body id is not explicitly rejected. Trivial. Source: Edge Case Hunter.
- **D30: `loadSmartGroupSummary` coerces missing `name` field to `''`.** Only via hand-edited files; sidebar shows empty primary text. Source: Edge Case Hunter.
- **D31: `description: null` returns 400 'must be a string'.** Pedantic API edge — clients sending `JSON.stringify({...., description: null})` get a 400. Source: Edge Case Hunter.
- **D32: FTS5-incompatible saved `query.text` (e.g., `AND foo` leading operator).** Save-time validation only structural; query errors at open with clear ProblemDetails. Add a dry-run FTS5 execution at save when the cost is justified. Source: Edge Case Hunter.
- **D33: `useSearchQuery` re-runs on detail-reload.** Verified safe by Edge Case Hunter; key is on query.text not detail object. (Recorded for posterity.) Source: Edge Case Hunter.
- **D34: AC6 — rebuild integration test deferred.** `display_name` fallback is exercised transitively by every list test. Add an explicit rebuild test when the index-rebuild pipeline next changes. Source: Acceptance Auditor.
- **D35: AC21 round-trip — field-by-field assertions vs literal deep-equality.** Substance met. Source: Acceptance Auditor.

## Deferred from: code review of 8-1-implement-full-text-search-across-the-archive (2026-05-15)

- **D1: `executeSearch` `limit` parameter silently coerces malformed values.** `Number(input.limit) || 50` maps `"abc"`, `0`, `null`, `false`, `""` all to 50; `-1` becomes 1; `500.5` survives as a float and is bound to FTS5's `LIMIT`. Pre-existing behaviour; AC1 said "limit cap unchanged." Add Zod / Fastify-schema validation across read routes in a single sweep. Source: Blind Hunter + Edge Case Hunter.
- **D2: FTS5 syntax-error detection is `message.startsWith('fts5: ')` prefix-match only.** Brittle if better-sqlite3's wrapping format changes across versions. Spec line 333 explicitly chose this over `.code`-based matching. Add `instanceof SqliteError` guard when the wrap shape surfaces. Source: Blind Hunter + Edge Case Hunter.
- **D3: Sanitizer case-sensitive `<mark>` whitelist.** Depends on FTS5 always emitting lowercase, no-attribute `<mark>` tags (current `core/index-db/search.ts` `snippet()` invocation does). Silently de-marks nothing if `snippet()` args change. Add a `<MARK>`/whitespace-attribute regression test if/when core search changes. Source: Blind Hunter + Edge Case Hunter.
- **D4: `SearchResultsView` heading renders raw `{q}` without length cap.** React escapes (no XSS), but a 1024-char `q` wraps the heading unreadably. Add a 60-char ellipsis truncation in the heading + "no matches" copy. Source: Edge Case Hunter.
- **D5: `useSearchQuery` has no `staleTime` floor on errors.** `staleTime: 30_000` applies to success only; a 400 re-fires immediately on the next keystroke for the same malformed input. Add `gcTime` and per-error short staleTime when this becomes noisy. Source: Edge Case Hunter.
- **D6: Server body shape validation guards only `undefined`/`null`.** Array, primitive, or wrong-typed body produces the generic "text is required" message. Add Fastify schema validation across read routes in one sweep. Source: Edge Case Hunter.
- **D7: `useSearchKeyboard` unmount-cleanup test is weak.** Asserts focus didn't move on a re-rendered element rather than verifying the listener was actually removed. Replace with `addEventListener`/`removeEventListener` spy when a follow-up touches this hook. Source: Blind Hunter.
- **D8: AC19 emits an extra `error_class: 'validation'` warn log not specified in spec.** Additive (validation-failure diagnostics) but unannounced. Either remove or annotate. Source: Acceptance Auditor.
- **D9: Zero-width-space (`​`) evades empty/whitespace checks.** Doesn't trim away; hits server; parses as non-empty token; likely zero FTS5 hits. Misleading UX, low frequency. Could add a `\p{C}`/zero-width strip pass when this surfaces. Source: Edge Case Hunter.
- **D10: `routeForEntity` returns null and `TYPE_CHIP[hit.type]` crashes for unknown future entity types.** A new core entity type (e.g., `G-` for group) would render a non-clickable row OR crash on `chip.label`. Add a default fallback when entity types stabilize beyond v0.5. Source: Blind Hunter + Edge Case Hunter.
- **D11: `key={hit.id}` assumes ids are unique.** If the core FTS5 wrapper ever returns multi-column-match duplicates, React key collision warning. Pre-existing in the unchanged core wrapper. Source: Edge Case Hunter.

## Deferred from: code review of Story 7.5 (2026-05-13)

- **D1: `gitResetHard` has no concurrency mutex.** If two bulk HTTP handlers ever interleave between `withTransaction` return and `gitResetHard`, the reset can clobber the other's working-tree writes. Codebase relies on a single-writer-by-convention assumption that isn't enforced anywhere. Per-repo write queue or repo-level advisory lock — architectural, deferred. Source: Blind Hunter #H4 / `packages/core/src/staging/bulk-approve.ts:455` and `bulk-reject.ts` mirror.
- **D2: `relativeTime` not reactive; duplicated in two components.** Render-time string in `BatchHeader.tsx` and `SpotCheckModal.tsx`. Long-open pages show stale relative time forever until React re-renders. Extract into a shared hook with interval refresh — UX polish. Source: Blind Hunter #L2.
- **D3: `<SpotCheckModal>` rows lack AC6's spec'd 3-field `<ProposedDiff>` payload preview.** AC6 wants the first 3 fields of the payload; implementation renders `${operation} → ${target_entity}` only because `list_staged_writes` doesn't carry the payload. Future API change (expand list endpoint or add `get_staged_write_preview`). Documented in code. Source: Acceptance Auditor / AC6.

## Deferred from: code review of Story 7.4 (2026-05-13)

- **D1: Dead POST handler on `get_staged_write`.** Only GET is used by the SPA. Remove the POST branch when the route surface is next cleaned up. Source: Edge Case Hunter.
- **D2: `ProposedDiff` doesn't render fields present on the entity but absent from the staged payload.** v0.5 only shows fields in the payload per spec. v1.0 expansion ground when "intentionally cleared vs. intentionally untouched" needs surfacing. Source: Edge Case Hunter.
- **D3: `approve.edit.test.ts` shares `ctx` across tests via `beforeAll`.** Works for the current 5 tests; refactor to `beforeEach(makeCtx)` when adding cross-state interactions. Source: Blind Hunter.
- **D4: `coreApprove` direct callers can bypass surety validation.** Server-side merge prevents this in the production flow, but anyone calling `coreApprove` directly (scripts, future tooling) bypasses `op.parseArgs`. Document the contract or move validation into core. Source: Blind Hunter.

## Deferred from: code review of Story 7.4 — Round 2 (2026-05-13)

- **D5: Edit-approve idempotency code path is asymmetric vs plain approve.** When `args.edit_payload !== undefined`, the server short-circuits to `processed_requests` lookup BEFORE calling `coreApprove` (added by the round-1 HIGH patch to fix "Replay with a different `edit_payload` returns 400"). Plain approve uses core's internal idempotency. Two effects: (a) a caller passing `edit_payload: {}` exercises the short-circuit branch even though the call carries no edits; (b) replay-after-edit silently returns the original commit instead of the requested re-edit (UX 9.6/9.7 wants this surfaced via a `replayed: true` field on the response so the dialog can render an info Alert). Within v0.5 acceptance. Source: Blind Hunter / Edge Case Hunter.
- **D6: `<EditApproveDialog>` has no optimistic-concurrency detection.** When a TanStack Query refetch returns a fresh `originalPayload` reference while the dialog is open, the form state is NOT updated (the `wasOpenRef` guard correctly prevents the wipe), so the user submits edits against a payload that another tab may have modified. v1.0 concern — multi-tab editing is not a v0.5 use case but worth tracking. Source: Edge Case Hunter.

## Deferred from: code review of Story 7.3 (2026-05-13)

- **D1: Convert review-queue filter store to provider-scoped (not module-singleton).** Today's tests `.reset()` in `beforeEach` so isolation works, but the pattern is one missed reset away from intermittent failure, and a second `<ReviewQueueView>` mounted elsewhere (sidebar badge, side-by-side queues in v0.2) would share state. Use Zustand's `createStore` + React Context provider. Source: Blind Hunter #7, Edge Case Hunter #6.
- **D2: AC2 autocomplete + `list_batches` integration for Batch ID and AI peer fields.** Spec called for MUI `<Autocomplete>` with suggestions from the existing `list_batches` MCP tool (Story 7.1). v1.0 ships plain TextField with 300ms-debounced free-text. Bigger UX work; revisit for v0.5+ once review-queue usage patterns are observed. Source: Acceptance Auditor #1 / AC2.
- **D3: `applyAdditiveMigrations` not transactional.** Today's migrations (`source_type`, `surety`) are independently idempotent so partial-state failure is recoverable. Introduce `schema_version` table or per-migration SAVEPOINT when migration count reaches 3+. Source: Edge Case Hunter #11.
- **D4: `relativeTime` injectable `now()` for test determinism.** No current test asserts exact relative-time text. Inject when a text-assertion lands. Also consider `useMemo` to snapshot `Date.now()` once per render instead of 50× for a 50-row table. Source: Edge Case Hunter #10.
- **D5: GET `?status[]=` array-syntax silently no-ops.** SPA uses comma-joined `?status=a,b` correctly; only third-party MCP/HTTP clients using axios with `arrayFormat: 'brackets'` would hit this. Document the canonical wire format in the route's OpenAPI when published. Source: Edge Case Hunter #12.
- **D6: Per-filter clear affordances.** AC2 requested a per-filter clear button; v1.0 ships top-level "Clear all" + chip toggles + 'any' dropdown values which substitute functionally. Add per-filter ✕ icons when the SPA grows to ≥7 filters. Source: Acceptance Auditor #2 / AC2.
- **D7: AC1 row-ordering assertion in `ReviewQueueTable.test.tsx`.** Server orders by `proposed_at DESC, request_id DESC`; test asserts row presence but not order. Coverage gap, no functional defect. Source: Acceptance Auditor #10 / AC1.
- **D8: NFR7 500-row perf spot-check.** Spec explicitly permitted deferral; no current performance evidence. Add when bulk-staging workflows (Epic 8 search results, Story 7.5 bulk accept) push row counts up. Source: Acceptance Auditor #11.
- **D9: Subtle URL-shape change on first render.** Explicit `/review-queue?status=proposed` (the URL the user shared) becomes `/review-queue` post-hydration because the serializer omits the default. Cosmetic; the resulting view is identical. Fix: track an "explicit URL" flag and preserve when it matches default. Source: Acceptance Auditor #9 / AC3.

## Deferred from: code review of story 3-2-integrate-annotorious-for-image-region-annotation (2026-05-12)

- **W1: Evidence-id existence check on claim attachments** — server validates `EVIDENCE_ID_PATTERN` grammar but doesn't verify the Evidence entity actually exists. Affects every claim-attached write path; Story 3.3 (region attachments) is the natural home for this fix.
- **W2: Keyboard accessibility for annotate-mode** — Annotorious's canvas/SVG surface doesn't expose Tab/Shift+Tab nav by default. Need a separate a11y story to ship a keyboard-input region editor (numeric x/y/w/h fields) as a fallback, OR document as a known v0.5 limitation.
- **W3: Client-side `MAX_REGIONS_PER_SOURCE` cap UI** — server enforces 1000; client doesn't surface count or block at the cap. Unrealistic to hit in v0.5 single-user mode; revisit with bulk-import (Epic 6).
- **W4: Tooltip + aria-label double-announce on Annotate ToggleButton** — `<Tooltip describeChild>` + the button's `aria-label` cause sequential reads in screen readers. Same pattern across the app's MUI tooltips; project-wide cleanup.
- **W5: Hand-rolled validator vs JSON Schema drift detection** — `update_source_regions` runs a hand-rolled validator while exporting a parallel JSON Schema fragment for MCP introspection. Need a cross-cutting test that asserts the two agree across all operations (not just this one).
- **W6: Read-only region label always-rendered** — every region renders a truncated `REG-id` label even without an attachment, leading to clutter on dense images. Revisit when Story 3.3 lands attachments and labels become semantically meaningful.
- **W7: `proposedReasoning` chip text for "0 regions" saves (destructive op messaging)** — when the user clears all regions, the chip displays "0 regions on this Source" — masks the destructive nature. Epic 7 review-queue rework should render a diff instead.
- **W8: `validateAttachment` "got undefined" cosmetic** — when `attachment.kind` is missing, the error message reads "got undefined" rather than "kind is required". Cosmetic; rejection behavior is correct.

## Deferred from: code review of story 3-1-build-source-list-page-and-source-detail-page (2026-05-12)

- **W1: No rate-limit or HTTP Range support on `/api/attachment`** — DoS surface for multi-tenant; out of v0.5 scope (single-user local-host). Revisit when v1.0 LAN-share or Docker mode lands.
- **W2: stat-on-every-attachment-request perf** — bounded by 5-min browser cache; not a hot path until a PDF viewer or repeated re-fetch pattern emerges.
- **W3: Unicode NFC/NFD cross-platform path mismatch on macOS** — real but unlikely for single-user; document the constraint in `attachment.ts` header rather than normalize on the read path.
- **W4: `useEffect` redirect race on `totalPages` flip in SourcesListView** — mirrors PeopleListView's same pattern; revisit when refactoring pagination.
- **W5: Date tooltip exposes raw ISO instead of localized** — `SourcesListView` + `RecentEdits` share this pattern; project-wide cleanup, not a Story 3.1 concern.
- **W6: `getSourcesList` no client-side `limit`/`offset` validation** — server catches; only fires for programmer-bugs.
- **W7: `useSourceDetail` `id!` non-null assertions** — works with TanStack Query v5's `enabled`-gate behavior; revisit if behavior changes in a future major.
- **W8: `attachment.test.ts` x-request-id echo doesn't cover invalid id** — request-id plugin is tested elsewhere; minor coverage gap.
- **W9: `summarizePage` end miscompute on stale `total`** — edge case that resolves on next refetch.
- **W10: `'source', id` query-key shared with `useEvidenceRefs`** — intentional dedup today; document via P9 `SOURCE_QUERY_KEYS` helper when source writes land (Story 3.3+).

## Deferred from: code review of story 1-10-clear-v01-two-path-acceptance-gate (2026-05-11)

- **AC1 wording: roundtrip report in same git commit as import/export.** Spec said "same commit" but implementation produces 3 commits (import, export, roundtrip-report — each owning one logical artifact). Resolved via option 1: accept the 3-commit shape and amend AC1's literal wording. Rationale: cleaner audit-trail granularity, consistent with Story 1.7's pattern that parser/emitter own their own commits.
- **`nestFidelityReport` regex defense-in-depth.** Demotes every `^#` line, including hypothetical `#`-prefixed lines inside fenced code blocks. `formatFidelityReport` doesn't currently emit code blocks, but a future change could surprise this.
- **`canonicalToXref` last-write-wins.** When two import records share a canonical_id, the roundtrip-summary table may attribute the export status to only one of them. Minor presentation issue.
- **`ParseResult.fidelityRecords` / `EmitResult.fidelityRecords` are non-optional.** Strictly speaking not backward-compatible for test doubles that construct these types externally. No such doubles exist in-tree.
- **Markdown `|` escaping in roundtrip-report table cells.** Filenames containing `|` would break the table. Real-world Ancestry export paths almost never contain pipes.
- **`claude-desktop-config.example.json` uses `_comment` keys.** Strict JSON consumers accept them (unknown keys ignored) but the README could note users should remove these before pasting.

## Deferred from: code review of story 1-9-stand-up-fastify-server-with-minimum-mcp-tool-surface (2026-05-11)

- **`human_reasoning` accepts whitespace-only strings** — minLength: 1 doesn't trim. UI input layer should sanitize.
- **Test `now()` ms counter overflows 999** — `server.integration.test.ts` deterministic clock produces invalid ISO 8601 after 1000 calls.
- **`error-handler` logs raw `err` object** — Pino serializes attached properties; risk if a route attaches body to thrown error.
- **TOML reader is cwd-relative and grammar-limited** — workaround via `ANCESTRY_DATA_REPO_ROOT` env var. Replace with `@iarna/toml` when config grows.
- **Shutdown handler doesn't close `ctx.index` if `app.close()` or `mcp.close()` throws; no timeout** — process exit cleans FDs but SQLite WAL may need recovery on next start.
- **`approve_staged_write` without provenance has no explicit test** — implicit coverage via AC9 test.
- **`x-request-id` plugin warn-log emission on substitution not asserted** — behavior verified indirectly via fresh-ULID return.
- **`tools/list_changed` MCP notification not sent on registry mutation** — out of v0.1 scope.
- **`attach_to_entity.attachment_kind` has no escape for `]]` / newlines in body append** — low realistic risk; entity body is user-controlled.
- **`get_entity` POST with empty body triggers Fastify's FST_ERR_CTP_EMPTY_JSON_BODY** — Fastify-default 400 is loud; cosmetic.
- **`list_staged_writes?status=` (empty) produces empty-array filter** — SQL behavior is deterministic; guard in follow-up.
- **`approve_staged_write` on index/file desync returns wrong error category** — `validation` should be `conflict` or `internal`. Requires manual corruption to hit.
- **Invalid `LOG_LEVEL` env crashes bootstrap with opaque error** — validate against `pino.levels.values` keys in a follow-up.
- **`registerWriteRoute` "server misconfigured" message leaks to client as 500 detail** — only reachable via programmer-error in registry wiring.

## Deferred from: code review of story 1-8-implement-staging-area-for-ai-peer-writes (2026-05-11)

- **`withTransaction` SQLite-commits-before-git → orphan staged_writes row on git failure** *(originally decision-needed; resolved via option 3 — accept + document)* — On `gitCommit` failure, `gitResetHard` reverts the file but `staged_writes` (already committed in the SQLite transaction) keeps the row. A retry with the same `request_id` misses the `processed_requests` cache (because `recordProcessedRequest` only runs on success), and `ON CONFLICT DO UPDATE` silently UPSERTs with potentially different content. Architecturally inherited from `withTransaction` — entities have the same property. Fixing only the staging half is incoherent. **Action:** add an "Atomicity caveats" subsection to `architecture.md` documenting (a) the invariant SQLite-commits-before-git; (b) `rebuild()` as the recovery procedure; (c) the implication for retry semantics (same request_id + same args is safe; same request_id + different args is undefined behavior — callers should mint a fresh ULID on payload change).
- **`list()` cannot filter `target_entity IS NULL`** — Missing feature. Will be picked up by Story 7.3 (review-queue UI) when the filter requirements are nailed down.
- **`rebuild()` crashes on broken symlinks under `staging/`** — Low realistic risk for the single-user system. A try/catch around the per-batch `readdir` would gracefully skip them; defer until we see a real occurrence.
- **`stagingFilePath` can exceed Windows MAX_PATH** — MVP targets darwin/linux; Windows support is post-MVP. Will revisit when (if) Docker on Windows becomes a deliverable.
- **`list()` accepts arbitrary `status` strings** — Typos return silent 0 rows. Better enforced at the MCP tool boundary (Story 1.9) where Ajv can validate the enum from the JSON Schema, rather than re-doing the work in the data-access layer.

## Deferred from: code review of 2-2-implement-http-api-client-with-request-id-propagation (2026-05-11)

- **Module-level `warnedMissingResponseHeader` latch leaks across StrictMode/HMR/cross-describe test order** [packages/web/src/api/client.ts:18] — Known design choice; `__resetMissingHeaderWarning` covers tests. Refactor to a Logger instance if it ever bites.
- **Synthesized Problem-Details `detail` capped at 500 chars with no truncation marker** [packages/web/src/api/client.ts:74] — Minor edge; v0.5 unlikely to hit. Add `... (truncated)` marker if it does.
- **`vite main.tsx` doesn't keep `createRoot` reference for HMR** [packages/web/src/main.tsx:18-23] — Story 2.1 territory; minor footgun.
- **`walk()` in `no-direct-fetch.test.ts` could follow symlinks indefinitely** [packages/web/src/api/no-direct-fetch.test.ts:21-35] — `withFileTypes: true` doesn't follow symlinks for `isDirectory()` by default per Node docs; theoretical concern.
- **3xx redirect handling untested** [packages/web/src/api/client.ts:106] — Localhost-only single-origin in v0.5; redirects shouldn't happen.
- **TanStack v5 `gcTime` default of 5 min not set explicitly** [packages/web/src/api/query-client.ts:13-19] — `staleTime: 30s` < `gcTime: 5m`, so no infinite-refetch concern. Set explicitly if a future test surfaces drift.
- **`isProblemDetails` doesn't bound-check `status` or validate `instance` format** [packages/web/src/api/problem-details.ts:30-40] — Matches server-side loose check; consistency over defensiveness.
- **`use-query-integration.test.tsx` doesn't wrap in `<StrictMode>`** [packages/web/src/api/use-query-integration.test.tsx:18-22] — Tests don't prove double-mount safety. Revisit when first feature `useQuery` hook lands in Story 2.4+.
- **CRLF injection via response `statusText` / response body into synthesized `detail`** [packages/web/src/api/client.ts:71-77] — Localhost-only single-user defensive concern; pre-existing-shape (server-side has same property).
- **`ApiOptions.headers` could be a `Headers` instance not just `Record<string, string>`** [packages/web/src/api/client.ts:91] — Partially addressed by the AI-provenance-headers patch; broader Headers-instance support deferable.

## Deferred from: code review of 2-3-build-people-list-page-and-person-detail-page (2026-05-11)

- **Unicode-incorrect `COLLATE NOCASE` collation** [packages/core/src/index-db/query.ts:130-132] — SQLite NOCASE is ASCII-only; non-ASCII names sort wrong. Options: ICU extension (heavy), normalized sort-key column via `Intl.Collator` (cleaner), accept v0.5 limitation. Dedicated story candidate.
- **`countEntities` + `queryEntities` race possible** [packages/server/src/routes/query.ts:88-95] — Single-user MVP fine; add `BEGIN IMMEDIATE` wrapper when MCP writes start flowing.
- **`parseFiniteIntInRange` offset bound is MAX_SAFE_INTEGER** [packages/server/src/routes/numeric-input.ts] — Cap to a saner bound when input-validation tightens.
- **`extractYear` ignores surety='disproven'** [packages/web/src/features/person/format-lifespan.ts] — Surety-aware filter in `pickConclusion` is a refinement for the conflict-display story.
- **`pickConclusion` "first wins" stability** [packages/web/src/features/person/format-lifespan.ts:34-43] — Add `created` timestamp tie-breaker when surety-aware filter lands.
- **`FactsPanel.formatValue` no length cap on JSON.stringify** [packages/web/src/features/person/FactsPanel.tsx:24-28] — 200-char cap + truncation marker.
- **`PersonView` Skeleton CLS / sizing mismatch** [packages/web/src/features/person/PersonView.tsx:40-41] — Tune dimensions to match typical heading content.
- **`localeCompare` runtime-locale dependence for backlink sort** [packages/web/src/features/person/BacklinksPanel.tsx:60] — ULIDs are ASCII so stable today; pin to `'en'` or use `<`/`>`.
- **Empty-state copy lacks next-action CTA** [packages/web/src/features/person/PeopleListView.tsx:60-66] — Add link to GEDCOM import when that flow exists (Story 7.7+).
- **`NotFoundSurface` shows raw ULID with no back-link** [packages/web/src/features/person/PersonView.tsx:76-87] — Add "← Back to People" link.
- **`usePersonDetail` does not pre-fill via `placeholderData` from the list cache** [packages/web/src/features/person/use-person-detail.ts] — AC4 polish for Story 2.4.
- **`invalidateQueries` pattern not used after writes** — Once write paths land in Stories 2.4+/Epic 7, mutations must invalidate `['people-list', ...]` to avoid stale-data windows.
- **`PeopleListError` + `GenericErrorSurface` duplication** — Extract a shared `ApiErrorAlert` in Story 2.4 (where ProblemDetailsDisplay lives).
- **`BacklinksPanel.sort` not memoized** [packages/web/src/features/person/BacklinksPanel.tsx:54-66] — Wrap in `useMemo` if backlink count climbs above ~100.
- **`FactsPanel` skeleton widths use awkward arithmetic** [packages/web/src/features/person/FactsPanel.tsx:52] — `50 + ((i * 17) % 35)` produces a 16% bar; replace with `[60, 50, 70, 45]`.
- **`Pagination shape="rounded"` is the only rounded-style choice in the app** — Theme it once globally.
- **AC4 NFR2 200ms p95 manual smoke NOT run** — Run against a ≥1000-person real data repo before merging.
- **AC1 real-data alphabetical-sort manual smoke NOT run** — Same prerequisite.

## Deferred from: code review of 2-4-build-surety-badge-provenance-badge-entitylink-and-problemdetailsdisplay-ui-primitives (2026-05-11)

- **`rebuildIndex` is not fully atomic** [packages/core/src/index-db/rebuild.ts:30-67] — DELETE runs in a transaction but `upsertEntity` calls happen outside any wrapping txn. Transient null-displayName anomaly during rebuild. Defer until perf-or-correctness needs surface.
- **`deleteEntity` doesn't clean up entity_backlinks where target_id matches** [packages/core/src/index-db/upsert.ts:148] — Inverse of the dangling-source case. Separate story candidate.
- **`ErrorBoundary.fallback` is `ReactNode` not function-as-child; error data discarded** [packages/web/src/ui/ErrorBoundary.tsx] — Parent can't render error-specific copy. Add `(error) => ReactNode` form when a feature needs it.
- **`ErrorBoundary` doesn't catch async / event-handler / useEffect errors** — React limitation. Fallback copy could be more accurate.
- **`SuretyBadge` `negligible` color="default" has poor contrast** [packages/web/src/ui/SuretyBadge.tsx:14] — Borderline WCAG AA; fails in dark theme. Address in v0.5 UX polish.
- **`describeChild` on non-focusable span not screen-reader-friendly** [packages/web/src/ui/EntityLink.tsx:81-88] — MUI Tooltip needs focusable child for full ARIA wiring. Defer until a11y audit.
- **`getBacklinksWithDisplayNames` ORDER BY drops entities.id tie-breaker** — Backlinks PK guarantees uniqueness today; asymmetry with `queryEntities` is fragile.
- ~~**Bundle grew 481→592 kB** — Investigate with `vite build --analyze`.~~ Closed by Story 35.14 (2027-01-01): screens load on demand, the PDF viewer loads with the first PDF, no production source maps; the entry chunk went from 2.28 MB to ~0.87 MB raw.
- **IconButton in ProblemDetailsDisplay has no aria-controls** [packages/web/src/ui/ProblemDetailsDisplay.tsx:78-89] — Expander button not tied to Collapse region.
- **`detail.length === 1001` boundary** — Single-char-over truncation feels noisy.
- **Empty-string `detail` renders empty Typography** — Minor UX gap.
- **`detail` with many `\n` blows layout vertically** — Add max-height + scroll when it bites.
- **MuiAlert-color CSS class assertions in tests are brittle (private API)** [packages/web/src/ui/ProblemDetailsDisplay.test.tsx] — Refactor to ARIA when MUI v10 lands.
- **Stable secondary sort test theoretically flaky** [packages/core/src/index-db/index.test.ts] — Reliable in practice; revisit under CI parallelism.
- **EntityLink empty/malformed id not tested** — Defensive; server validates before SPA sees it.
- **ErrorBoundary's dev-only console.error branch not directly tested** — Logic is one line; spec didn't require this test.

## Deferred from: code review of Sprint Batch 2.5+2.6+2.7 (2026-05-11)

- **`pendingMap` lost on page refresh / navigation** [packages/web/src/features/person/FactsPanel.tsx:88] — Story 2.6 v0.5 limitation; full survival requires reading staged markdown payload (Epic 7 review queue).
- **`parseAgentIdentifier` fragile parsing of `<model>@<version>/<prompt_template_id>`** [packages/web/src/features/person/EvidenceClaim.tsx:121-135] — Made obsolete by fixing the Evidence type mirror to use canonical `created_by`.
- **`HUMAN_UI_PROVENANCE_HEADERS` exported as a public constant** [packages/web/src/api/entities.ts:75-79] — Becomes unnecessary when Epic 7 refactors the operations layer for native human-vs-agent provenance.
- **Duplicate `evidence_refs` not deduplicated in render** [packages/web/src/features/person/use-evidence-refs.ts:92-119] — Edge; add `Array.from(new Set(...))` if it bites.
- **`RecentEdits` Tooltip shows raw ISO timestamp** [packages/web/src/features/dashboard/RecentEdits.tsx:69] — UX polish.
- **`formatRelativeTime` no defensive bound on extreme clock skew** [packages/web/src/features/dashboard/format-relative-time.ts] — Add "if delta > 100 years, render absolute date" when it bites.
- **`Provenance` type duplicated across `features/person/types.ts` and `ui/ProvenanceBadge.tsx`** with different optionality — Single-source-of-truth violation; lift to shared location.
- **`groupByFact` doesn't normalize fact-name variants** (`born` vs `birth`) [packages/web/src/features/person/FactsPanel.tsx:52-69] — Schema permits free-string; address when normalization makes sense.
- **`Disagreement: N sources` counts Conclusions, not unique Sources** [packages/web/src/features/person/FactsPanel.tsx:131-139] — Copy precision.
- **`RecentEdits` skeleton widths use `60 - i * 5` arithmetic pattern** [packages/web/src/features/dashboard/RecentEdits.tsx:43] — Story 2.3 carry-over; replace with `[60, 55, 50, 45, 40]` when polishing.
- **`getPersonById` / `getSourceById` no runtime type guard** [packages/web/src/api/entities.ts:42-55] — Defensive layer for ID-type mismatch when scope allows.
- **No end-to-end test for `update_conclusion` stage → approve → re-fetch flow** [packages/server/src/routes/update-conclusion.test.ts] — Story 1.8's withTransaction tests cover the framework; add a full integration test when scope allows.

## Deferred from: code review (2026-05-12)

- **Hard-coded tool count in `it(...)` title** [packages/server/src/server.integration.test.ts:105] — "lists exactly the 17 expected tools" drifts every time a tool is added/removed; the assertion's source-of-truth is the inline array. Replace title literal with `expected.length` or use `toHaveLength(expected.length)` to derive it.
- **Expected-tools list duplicated across `names` and `writeNames`** [packages/server/src/server.integration.test.ts:107-127, 138-146] — Adding a new write tool requires editing two arrays in the same file; nothing enforces the union. Derive `writeNames` from a registry, or assert it via `result.tools.filter(t => isWrite(t)).map(...)` against a single canonical list.
- **`writeNames` array lost alphabetical order** [packages/server/src/server.integration.test.ts:138-146] — New entries appended at bottom; inconsistent with the upper list. Cosmetic but bait for future merge conflicts.
- **Story-number comments embedded as load-bearing metadata in tests** [packages/server/src/server.integration.test.ts] — `// Story 4.1`, `// Story 5.3` etc. are duplicated across two arrays and rot silently if a story is renumbered. Belongs in commit history / operation registry, not tests.
- **No schema-shape assertions for newly registered MCP tools** [packages/server/src/server.integration.test.ts] — `create_artifact`, `update_artifact_metadata`, `update_place_metadata`, `update_source_metadata`, `mark_disambiguation_relation` are checked for registration and write-flagging but their `inputSchema` is not validated in this file. A tool registered with `inputSchema: undefined` would still pass.
- **Non-null `tool!` / `tool.find(...)` pattern can throw an unhelpful TypeError** [packages/server/src/server.integration.test.ts:148-153] — When a tool is missing from `listTools()`, the implicit `tool!` will surface as `Cannot read properties of undefined` rather than `missing tool <name>`. Assert presence first for clearer failure diagnostics.
- **"HTTP + MCP convergence (AC10)" describe block has no companion HTTP-side assertion for the five new write operations** [packages/server/src/server.integration.test.ts:100-160] — The block's stated contract is convergence between transports; the diff exercises only the MCP side. Per-route HTTP coverage exists in `packages/server/src/routes/*.test.ts`, so convergence is checked elsewhere, but the named block does not reflect that. Either rename or add the HTTP-side mirror.
- **`dist/index.js` smoke depends on `pnpm -r build` having run before tests** [packages/server/src/server.integration.test.ts:612] — `pnpm test` from the workspace root does not enforce this ordering; CI happens to run build first. Pre-existing invariant; add a fail-fast `fs.access(serverEntry)` with a clear "run `pnpm build` first" message if it bites.

## Deferred from: code review of Stories 4.2 + 4.3 (2026-05-12)

- **Cross-tab race on whole-array replace** [packages/server/src/operations/update-artifact-metadata.ts] — `custody_chain[]` and `acquisition_records[]` use replace-semantics with no `If-Match`/etag. Two tabs editing the same artifact race; loser's add is silently overwritten. Needs schema-version on artifact + optimistic-concurrency check inside `withTransaction`.
- **Web mints `REL-`/`ACQ-` prefixes via raw `ulid` while core has dedicated factories** [packages/web/src/features/artifact/CustodyChainEditor.tsx, AcquisitionRecordEditor.tsx] — Web cannot import `@ancestry-manager/core` per architecture rule, so two ID generators exist in parallel. Extract a tiny `@ancestry-manager/ids-browser` sub-export to share the prefix string + alphabet validation.
- **Heavy copy/paste between custody-chain and acquisition-records components** [packages/web/src/features/artifact/] — `CustodyChainTimeline.tsx` and `AcquisitionRecordsList.tsx` share ~80% structure; `CustodyChainEditor.tsx` and `AcquisitionRecordEditor.tsx` are near-identical dialog scaffolding (~210 lines each). Extract an `<EditableEntityList>` + `<EntityFormDialog>` primitive.
- **Two adjacent `method` enums with no shared source of truth** [packages/server/src/operations/update-artifact-metadata.ts:259-276] — Inner-acquisition (`made/loan/…`, 7 values) and top-level acquisition_records (`commission/loan/…`, 7 different values) drift silently. Either consolidate or document the intentional divergence in a single comment.
- **`Tooltip` wrapping `<Box component="span"><ProvenanceBadge/></Box>` breaks keyboard focus** [CustodyChainTimeline.tsx:2131, AcquisitionRecordsList.tsx:1434] — Tooltip only shows on hover, not keyboard. The `aria-label` also contains a raw ISO timestamp ("Added 2026-05-12T12:00:00.000Z") — unreadable to a screen reader without locale formatting.
- **Delete-confirm dialog has no `autoFocus` on Cancel** [CustodyChainTimeline.tsx, AcquisitionRecordsList.tsx] — Destructive action shouldn't be the keyboard default. MUI's behavior is unpredictable across versions without explicit `autoFocus`.
- **`evidence_refs` are validated for *format* only, not for *existence* or *ownership*** [packages/server/src/operations/update-artifact-metadata.ts:371] — A malicious or careless user can attach arbitrary `S-<ULID>#EV-<ULID>` pairs that don't resolve to any real entity. Needs query-layer integration.
- **Schema breaking change has no migration plan** [packages/schema/spec/json-schema/artifact.schema.json:199] — Adding `id`/`created`/`created_by` to `custody_chain` items' required-list means any pre-Story-4.2 fixture is schema-invalid. No artifacts in the repo today (user cleaned them), but a future re-importer needs back-fill logic.
- **Long-backstory layout overflow** [AcquisitionRecordsList.tsx:1461-1467] — Multi-thousand-character backstory pushes card height past viewport. Wrap in max-height container with overflow + "Show more" toggle when it bites.
- **`pre-wrap` backstory has no XSS sanitization checkpoint for the future markdown render** [AcquisitionRecordsList.tsx:1461] — Tied to the deferred markdown feature; today rendering is plain text so safe, but the moment markdown is enabled, raw input becomes a vector.
- **Stale `handleSubmit` closure on `chain`/`records` props** [CustodyChainTimeline.tsx, AcquisitionRecordsList.tsx] — If the parent refetches between dialog open and submit, the user's edit overwrites a newer server state. Replace-semantics makes this catastrophic. Mitigation requires either parent-passed functional updaters or short-circuiting on version mismatch.
- **Editor `disabled` is forwarded to IconButtons but not to dialog Save buttons** — If a save is already in flight and the dialog was already open, the dialog's Save button isn't disabled. Currently mitigated only by the parent's `isLocalSaving` early-return.
- **Sort key falls back to plain lexical comparison across mixed precisions** [CustodyChainTimeline.tsx:2024, AcquisitionRecordsList.tsx:1326] — `'2010'` vs `'2010-06-15'` happens to sort correctly by accident; not robust if a future DateValue precision is added. Pad year-only to `YYYY-00-00` before lex compare for deterministic behavior.
- **`handleKeyDown` Escape during IME composition closes the dialog** [CustodyChainEditor.tsx, AcquisitionRecordEditor.tsx] — Loses in-progress CJK input. The `isComposing` guard only short-circuits Cmd+Enter, not Escape.
- **No test that `current_custodian_id` + `custody_chain` in the same patch both apply correctly** — Regression risk if the `validatePatch` field-order is ever changed.
- **`isLocalSaving` in ArtifactView is shared between chain-save and records-save** — Two unrelated arrays use one mutex; saving one blocks the other. Should be keyed by which field is in flight.
- **No test for two `preferred: true` Conclusions on the same fact** [packages/web/src/features/person/FactsPanel.tsx:60-67] — Schema permits; UX renders both with "preferred" chip. Document in FR60 conflict-display spec.

## Deferred from: code review of Story 6.1 (2026-05-12)

- **TOCTOU between `mkdir` and `pipeline()`** [packages/server/src/routes/upload-attachment.ts] — A symlink swap on `attachments/img/` between the realpath check and the file write would escape the data-root. Mitigation requires `openat` + `O_NOFOLLOW` semantics or a resolved-path-based write. Low-impact for the single-user localhost MVP (NFR16: localhost-only — the attacker would already have data-root write access); revisit when Docker / multi-user modes ship.
- **`createWriteStream` uses default `flags: 'w'`** [packages/server/src/routes/upload-attachment.ts] — 12-char Crockford-base32 disambiguation tail (~60 bits) makes collisions astronomically unlikely but not impossible. `flags: 'wx'` would fail-fast on the rare collision instead of overwriting. Trivial change, low impact.
- **No magic-byte MIME verification** [packages/server/src/routes/upload-attachment.ts] — Server trusts client-declared `Content-Type` rather than sniffing bytes. The downstream `/api/attachment` GET serves with `X-Content-Type-Options: nosniff` so the XSS surface is contained today, but a hostile client can still poison `attachments/img/` with arbitrary bytes. Adding `file-type` or similar for boundary verification is a defense-in-depth improvement.
- **ENOSPC surfaces as generic 500** [packages/server/src/routes/upload-attachment.ts] — Disk full should ideally surface as HTTP 507 Insufficient Storage with a specific Problem-Details `type`. Today the error message reaches the client but the status code is misleading.
- **Client-abort mid-upload leaves a partial file on disk** [packages/server/src/routes/upload-attachment.ts] — If the client closes the connection during `pipeline()`, the partially-written file isn't cleaned up. A `request.raw.on('close')` cleanup with `unlink` would address it. Low-impact (orphan files are git-trackable).
- **0-byte file passes upload validation** — Drop a 0-byte `.png` and you get a Source stub pointing at an empty image. A pre-upload filter on the client (size > 0) or a server-side reject would catch this earlier.
- **Folder-walk symlink cycle** [packages/web/src/features/inbox/folder-walk.ts] — A symlinked folder cycle (rare for user-curated photo folders) would recurse forever. Add a visited-set keyed on `entry.fullPath` for production-grade safety.
- **String/URL drag silently ignored** [packages/web/src/features/inbox/folder-walk.ts] — Dragging selected text or a URL onto the drop zone produces nothing visible. User-feedback hint ("Couldn't ingest non-file data") would help.
- **No memory cap on queue depth** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — Drop 50,000 files at 5 MB each = 250 GB held in File refs in memory. Add `MAX_QUEUE_DEPTH` (e.g. 500) with chunked-enqueue + a "More items pending — drop the next batch when these complete" message.
- **`bytesUploaded` field exists on `InboxItem` but is never displayed** [packages/web/src/features/inbox/use-inbox-upload-queue.ts, InboxItemCard.tsx] — Setter wires it up but the card renders only `file.size`. Wire it into the per-row LinearProgress when that lands.
- **`as unknown as RequestId` type laundering** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — Casts server-returned strings to the branded `RequestId` without a format validator. Add an `asRequestId(s: string): RequestId` validator helper.
- **Section label "Ingested this session" vs spec "ingested today"** [packages/web/src/features/inbox/InboxView.tsx] — Functionally correct (queue is session-scoped); spec text is "ingested today". Cosmetic.
- **`isDroppingRef` silently swallows a second drop** [packages/web/src/features/inbox/InboxView.tsx] — Rapid second drop while the first is still walking yields no UI feedback. Either append the second batch or surface a brief toast.
- **`ulid` imported directly into the queue alongside `newRequestId` from the api barrel** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — Two ULID generators in the same file. The completion notes documented this is intentional per the architecture rule that web cannot import core; future `@ancestry-manager/ids-browser` extraction would resolve.
- **Section staging "About:blank" problem-details `instance` field uses client-side InboxItem id** [packages/web/src/features/inbox/use-inbox-upload-queue.ts] — When a non-API rejection occurs, the synthetic Problem's `instance` is `request:${client_id}` rather than the actual server request_id, which breaks log correlation.

## Deferred from: code review of Story 6.2 (2026-05-12)

- **TOCTOU between `stat()` and `exifr.parse(absolutePath)`** [packages/server/src/routes/upload-attachment.ts:341-345] — The file could be replaced or unlinked between the stat and the EXIF read. Mitigation: read EXIF from the same `fd` used during the pipeline write, or pass the buffered bytes already in memory. Low-impact for single-user localhost MVP but worth fixing for Docker/multi-user mode.
- **`exifr.parse` has no timeout / abort-on-disconnect** [packages/server/src/routes/upload-attachment.ts] — A maliciously-crafted large file could stall the response past upload completion. Wrap in `Promise.race` with a deadline, or thread `request.raw.on('close')` to cancel. Slow-loris surface.
- **No magic-byte MIME sniffing — server trusts client-declared content-type** [packages/server/src/routes/upload-attachment.ts] — A client can label arbitrary bytes `image/jpeg` to force EXIF parse, or label a real JPEG `image/gif` to suppress extraction. Add `file-type` sniffing at the boundary. Already noted in Story 6.1's deferred list — same concern.
- **`exifr.parse` is not tuned for memory bound on input** [packages/server/src/routes/exif.ts:598] — `pick` filters which tags are surfaced but doesn't bound how many bytes get scanned. Add `tiff: false, xmp: false, icc: false, iptc: false, interop: false` and an explicit byte cap to harden against crafted files.
- **`STRING_MAX_LENGTH = 200` duplicated between extractor and validator** [packages/server/src/routes/exif.ts:516, packages/server/src/operations/create-source.ts:197] — Centralize to a single shared constant before the next change drifts them apart.
- **Empty `exif: {}` accepted by validator but never produced by extractor** [packages/server/src/operations/create-source.ts:207-216] — Asymmetry. The extractor returns `null` (so the route omits `exif`); the validator accepts `{}` and persists an empty block. Either reject `Object.keys(v).length === 0` or document the asymmetry.
- **`asNonEmptyString` trims; validator doesn't** [packages/server/src/routes/exif.ts:522-527, create-source.ts:246-254] — A client forwarding `' Canon '` verbatim persists with spaces; the server-extracted path strips them. Normalization asymmetry.
- **Edge-year EXIF dates silently dropped** [packages/server/src/routes/exif.ts:559-565] — Year < 1970 or > 9999 yields Invalid Date; the function returns null. No diagnostic; older-camera photos quietly lose their datetime.
- **EXIF native string with embedded offset (e.g. `2024-06-15 14:30:00+02:00`) fails the regex** [packages/server/src/routes/exif.ts:559] — Match optional offset group and apply it before `toISOString()`. Timezone-tagged dates currently dropped.
- **Both `ISO` and `ISOSpeedRatings` present with different values** [packages/server/src/routes/exif.ts:631] — `ISO` wins silently. Log a warning when they diverge.
- **`instanceof Date` cross-realm fragility** [packages/server/src/routes/exif.ts:553] — If exifr ever runs in a worker or vm context, instanceof returns false even for valid Date objects. Use duck-type via `typeof v.getTime === 'function'`.
- **GPS exactly-90 / exactly-180 boundary** [packages/server/src/routes/exif.ts:617-622, create-source.ts:227-244] — Both reader and validator accept the inclusive boundary. Confirmed intentional in the AC text; pin in tests.
- **Boundary 4096-byte cap uses strict `>` not `>=`** [packages/server/src/operations/create-source.ts:213] — Exactly 4096 bytes passes; 4097 rejects. Off-by-one; document or align with reader.
- **`args.exif` spread by reference in `buildPayload`** [packages/server/src/operations/create-source.ts:298] — If the args object is mutated after staging (it isn't today), the persisted payload could be aliased. Shallow-clone (`{ ...args.exif }`) is defensive.
- **Cached `InboxItem.exif` may be stale on retry-skip-upload** [packages/web/src/features/inbox/use-inbox-upload-queue.ts:158-165] — If the server-side file was deleted between the first upload and the retry, the cached EXIF refers to a path the new request will fail on. Low-impact (the server returns 200 on staging anyway), but the cached EXIF could mismatch the filename.
- **Constants split between `exif.ts` and `create-source.ts`** — `EXIF_MAX_JSON_BYTES`, `STRING_FIELD_MAX`, `ISO_DATE_TIME_PATTERN` all duplicated. Move shared constants into a single module or import from `exif.ts`.
- **AC9 minor gap: no real-bytes end-to-end test of `exifr` on actual JPEG fixtures** [packages/server/src/routes/upload-attachment.test.ts, exif.test.ts] — All tests `vi.mock('exifr')`. Story spec called for `__fixtures__/sample-with-exif.jpg` + `sample-stripped.jpg` pre-baked files; implementation went mock-only. Good for isolation; weaker for end-to-end correctness.

## Deferred from: code review of Story 6.3 (2026-05-12)

- **TOCTOU between `loadStagingFile` and `writeFile` in `update_staged_payload`** [packages/server/src/routes/update-staged-payload.ts] — Another caller (approve/reject route or a parallel update_staged_payload) can flip the staging file's status between read and write. The new write overwrites that change with stale frontmatter — including resurrecting an `approved` row to `proposed`. Mitigation: per-target lock (e.g. an in-process Map<request_id, Promise>) or atomic write-via-tmp + rename + re-read. Single-user MVP makes this low-impact today.
- **No transactional guarantee between staging-file write and `upsertStagedWriteRow`** [packages/server/src/routes/update-staged-payload.ts] — A crash between fs.writeFile and the index row update leaves the file new and the index row stale until `rebuildIndex` runs. Same `tx.upsertStagedWrite` pattern used elsewhere would solve this, but it requires plumbing the operation through `withTransaction` (currently bypassed because the op runs HTTP-direct).
- **No authentication / user-id check on `update_staged_payload`** [packages/server/src/routes/update-staged-payload.ts] — Any localhost caller can mutate any proposed staged write's tags. The doc-comment claims provenance comes from human-UI headers, but those headers are client-trusted, not server-verified. Acceptable for the localhost-only NFR16 MVP; revisit when Docker/multi-user mode ships.
- **`proposed_by_agent` is rewritten on every update with a synthesized string that loses information** [packages/server/src/routes/update-staged-payload.ts] — When `frontmatter.proposed_by` is missing or malformed, the synthesized string becomes `'undefined@undefined/undefined'`. Should preserve the original `proposed_by_agent` index value rather than re-synthesizing.
- **Concurrent `update_staged_payload` + `approve_staged_write` for the same target** [packages/server/src/routes/update-staged-payload.ts] — Approve reads the staging file, computes the apply, while a concurrent update writes over the file with new tags. Approve's apply has already used the pre-update data. Same per-target lock idea as TOCTOU.
- **No rate limit / max-batch-size on the route** [packages/server/src/routes/update-staged-payload.ts] — A single SPA Apply with 5000 selected items fires 5000 parallel writeFile calls. Add a small server-side batch endpoint or a client-side `p-limit` concurrency cap.
- **`frontmatter.payload` non-plain-object guards** [packages/server/src/routes/update-staged-payload.ts] — `isPlainObject` rejects arrays + null but accepts Date / Map / class instances. Spreading those flattens to plain object and silently drops their data. Practical exploit surface is thin (only hand-edited staging files can present this shape) but worth tightening.
- **Tag normalization is fully case-sensitive and whitespace-strict** [packages/server/src/operations/create-source.ts] — `validateTagsArray`'s dedup treats `'Cologne'` and `'cologne'` as distinct; whitespace-only tags (`'   '`) pass the non-empty check after the control-char regex. Should consider casefold-equal dedup + trim before persistence.
- **React key collision when `item.tags` contains duplicates** [packages/web/src/features/inbox/InboxItemCard.tsx] — `tags.map((t) => <Chip key={t}>)` collides if any caller persists duplicate tags (server prevents this today, but defensive `key={`${t}-${idx}`}` is cheap).
- **`InboxBulkToolbar` IME composition: Enter mid-CJK fires before composition completes** [packages/web/src/features/inbox/InboxBulkToolbar.tsx] — `onKeyDown` doesn't check `e.nativeEvent.isComposing`. Incomplete CJK tag committed (e.g. `こん` instead of `こんにちは`).
- **`InboxBulkToolbar` typed-but-uncommitted tag lost on popover-close-without-Enter** [packages/web/src/features/inbox/InboxBulkToolbar.tsx] — Clicking outside the Add popover discards the in-progress TextField value. Either commit on close or surface a "you have an uncommitted tag" warning.
- **Selection state retains IDs of dismissed items** [packages/web/src/features/inbox/use-inbox-selection.ts] — When a staged item is dismissed mid-selection, its id stays in `selectedIds`. The toolbar's `selectedItems` filter hides it, but `selection.size()` still reports >0 with no visible checkboxes. Prune on staged-list change via useEffect.
- **Stale closure: `selectedItems` captured at Apply-click time** [packages/web/src/features/inbox/InboxView.tsx] — If the user changes selection mid-Apply, the closure operates on the old set. Snapshot ids upfront is the right answer; document the semantic.
- **AC9 test gap: no test that `update_staged_payload` returns 409 when target is already-approved** — Route handles it (the conflictProblem branch) but no test exercises the post-approval mutation rejection path.
- **AC9 test gap: no test asserting `updated`, `updated_by`, or `proposed_by` end up correct on disk after a bulk-tag update** — The auditability claim is currently untested.
- **`updateStagedPayload` client args type lacks `_batch_id`** [packages/web/src/api/entities.ts] — Caller uses `as unknown as` to smuggle it in. Either declare it in the type or stop sending it.

## Deferred from: code review of Story 6.4 (2026-05-12)

- **D1: `matched_tags` subquery missing `t1.entity_id <> t2.entity_id` defense-in-depth predicate** [packages/core/src/index-db/query.ts] — Outer src filter already excludes the self case, so today this is dead. Adding the predicate is zero-cost defense if outer filter is ever refactored.
- **D2: Tag normalization (trim, lowercase, NFC)** [packages/core/src/index-db/upsert.ts:replaceTags] — `'place:cologne'` and `'Place:Cologne'` don't tag-match. Separate story to add a normalizer at upsert-time (and migrate existing tag rows).
- **D3: No LIMIT on tag_match join — popular tag could explode the BacklinksPanel** [query.ts + BacklinksPanel.tsx] — Personal-scale corpus today; cap at 200 + "showing 200 of N — refine tags" hint when it bites.
- **D4: `deleteEntity` doesn't clean `entity_backlinks WHERE target_id = ?`** [packages/core/src/index-db/upsert.ts:deleteEntity] — Pre-existing; already in this file under earlier deferred-work entries.
- **D5: Two-tab / cross-session double-Stage creates duplicate Evidence** — Server-side `(target_source_id, sorted-subject_refs)` uniqueness check is a separate story.
- **D6: Rejected Evidence allows infinite re-promote** — UX choice; surface a "rejected previously" marker on tag_match rows whose (source, target) pair has a recent rejected staged-write. Defer to Epic 7's review queue surface.
- **D7: Branded `SourceId`/`PersonId` types not threaded through dialog props** [PromoteToEvidenceDialog.tsx, BacklinksPanel.tsx] — Project-wide convention violation; consistent with existing `CreateEvidenceArgs` boundary which already accepts plain strings. Address as a sweep.
- **D8: DISTINCT effectiveness untested** — Add a regression test for "source with 5 shared tags returns exactly 1 row" — guards against accidentally removing DISTINCT.
- **D9: Performance check for 5k-entity / 50-tag corpus not performed** — Verification step from Task 1 elided; queue a synthetic-bench story when corpus scale grows.
- **D10: MUI Select test fragile to MUI minor upgrades** [packages/web/src/features/person/PromoteToEvidenceDialog.test.tsx] — Migrate to `userEvent.selectOptions` on next MUI bump.
- **D11: `DELETE FROM entity_fts` in rebuild test may not clear FTS5 segments** [packages/core/src/index-db/index.test.ts] — Currently works because virtual table is content-less; switch to `INSERT INTO entity_fts(entity_fts) VALUES('delete-all')` when FTS becomes load-bearing.
- **D12: Surety dropdown cast `as ClaimSurety` bypasses runtime validation** [PromoteToEvidenceDialog.tsx] — Hardcoded MenuItem values make this safe today; refactor to typed const array on next option add.

## Deferred from: code review of Story 7.1 (2026-05-13)

- **D1: No secondary index on `batches`(started_at)** [packages/core/src/index-db/schema.sql] — Sub-millisecond at MVP scale. Add `idx_batches_started_at` + partial index on `finished_at IS NULL` when batch counts grow.
- **D2: `StagedWritesEventHub.publish()` is synchronous — slow listener blocks write path** [packages/core/src/events/staged-writes-hub.ts] — Header comment claims slow listeners must not block, but publish is sync. Story 7.6's SSE listener should buffer; address there with a queue.
- **D3: `subscribe()` on closed hub returns a silent no-op thunk** [packages/core/src/events/staged-writes-hub.ts] — Late-binding subscribers silently miss events. Story 7.6 should validate hub state at subscription time.
- **D4: `tx.batches.incrementWriteCount(batchId)` API never added to TransactionContext** [packages/core/src/transaction/with-transaction.ts] — Spec Task 7 prescribed it; implementation does the increment outside the staging transaction. Real transactional grouping of staging row + counter increment requires extending the TransactionContext surface and threading it through `stage()`. Separate story.
- **D5: Test `now()` counter rolls over after 999 calls producing invalid `…1000Z` ISO timestamps** — Latent in 11 server test fixtures. Bump format when any test approaches the threshold.
- **D6: TOCTOU on stage-vs-end_batch across multiple writer processes** — Real for HTTP + MCP-stdio binding the same data dir. With the P1 `finished_at IS NULL` increment guard, the worst symptom (counter inflation) is fixed. Remaining symptom (a staging row attached to a just-closed batch) is benign in single-user MVP.
- **D7: `parseStartBatchArgs` silently drops unknown sibling body fields** [packages/server/src/operations/batch-lifecycle.ts] — No security risk. Defer to a strict-body sweep across all parsers.
- **D8: Empty-string `description` persisted as `''` not NULL** [batch-lifecycle.ts] — Some callers may want to distinguish. Defer until UI surfaces the field.
- **D9: `BatchId` brand declared but only `newBatchId()` returns it; CRUD + event types use bare `string`** [packages/core/src/index-db/batches.ts + packages/core/src/events/staged-writes-hub.ts] — Project-wide branded-ID sweep candidate.
- **D10: `StartBatchResult` + `batch_started` event include `description` not in AC1/AC6** [batch-lifecycle.ts + staged-writes-hub.ts] — Backwards-compatible widening; harmless.
- **D11: `AGENT_HEADERS` duplicated literally across 12+ test inject sites** — Test convention; extract shared fixture when a malformed-provenance hostility test is added.
- **D12: Test fixtures don't call `eventHub.close()` in afterEach** — GC cleans up; no observed leak. Add as a hygiene pass.
- **D13: No server-level duplicate-batch_id race test** — Astronomically improbable with server-minted ULIDs. Add alongside P6 if appetite is high.

## Deferred from: code review of Story 7.2 (2026-05-13)

- **D1: Multi-batch parallel git operations on the same working tree** [packages/core/src/staging/flush-batch-commits.ts] — Two `flushBatchCommits` calls for different batches could race on `git commit` + `git rev-parse HEAD`. Node single-threaded mitigates in v0.1 (synchronous git child-process calls); cross-process (HTTP + MCP-stdio sharing a data repo) could reach this. Add a repo-wide mutex if observed.
- **D2: `gitResetHard` rollback in `withTransaction` wipes uncommitted batched stages** [packages/core/src/transaction/with-transaction.ts] — Any failing `withTransaction` discards in-flight batched files via `git reset --hard HEAD`. Fix is broad: per-tx scoped restore. Recovery hook catches orphans on next boot; defer.
- **D3: TOCTOU on `useBatchedFlush` lookup not strictly inside the stage transaction** [packages/server/src/operations/execute.ts:75] — Same pattern as Story 7.1 P1. P2 patch handles the orphan case; structural fix is a TransactionContext extension. Defer.
- **D4: Concurrent appends + auto-flush can produce a chunk of 11 entries** [execute.ts:216-242] — Mutex serializes the flush but two stages between append and flush can flip the bucket to 11. AC2's "≤10 commits per 100 writes" still holds; AC7's strict "no flip to 11" wording does not.
- **D5: `request_ids` log field bloats at large chunk sizes** [execute.ts + batch-lifecycle.ts] — Default 10 is fine (~270 chars per line). Document the impact when operators tune `ANCESTRY_BATCH_CHUNK_SIZE` up.
- **D6: `onFlush` observability callback is sync — async hooks silently broken** [flush-batch-commits.ts] — Widen the type to `void | Promise<void>` + await it when an async caller appears.
- **D7: Recovery rollup bundles all `staging/` orphans into ONE commit regardless of batch** [recovery.ts] — Per-batch grouping requires parsing each staging file's frontmatter. Acknowledged in Completion Notes; defer.
- **D8: Test bootstrap calls `gitInit` after `initializeDataRepo` redundantly** — Tests pass; audit when `initializeDataRepo`'s contract is formally documented.
- **D9: No concurrent-stage / shutdown-drain / end_batch-flush-failure tests** [chunked-commits.test.ts] — Add when regressions catch real issues.
- **D10: `appendPending` `requestId` dedup is undocumented + unsolicited** [batch-commit-buffer.ts:81] — Replay short-circuit means this never fires in normal paths. Document as contract or remove.
- **D11: `nextChunkIndex` could be misused as a "peek"** [batch-commit-buffer.ts] — Rename or split into peek+reserve. Pairs with the P7 split if appetite is high.
- **D12: Comment at execute.ts:198 ("staged write committed but batch was closed") could imply git-committed but file may be uncommitted** — Rephrase for clarity.

## Deferred from: code review of story-7.6 (2026-05-14)

- **No max-connection guard / DoS by repeatedly opening SSE** [`packages/server/src/routes/staged-writes-stream.ts`] — Per Dev Notes "Connection count budget": v0.5 is single-user/localhost-only; multi-user/Docker mode is a v1.0 planning item. Add a per-IP cap when v1.0 ships.
- **`activeStreams` registry is module-scoped (not per-`ctx`)** [`packages/server/src/routes/staged-writes-stream.ts:47`] — Spec D3 explicitly chose module-scope (single Fastify app per process). Revisit if/when multi-instance or worker mode is added.

## Deferred from: code review of story-7.7 (2026-05-15)

- **`.git/index.lock` contention leaves working tree dirty** [`packages/core/src/transaction/with-transaction.ts`] — If a concurrent git process holds `.git/index.lock` when the export's commit step runs, the `.ged` + report files are already written to working tree but uncommitted, leaving stragglers for the next operation to pick up. Cross-cutting `withTransaction` hardening; not 7.7-specific.
- **Unicode-normalization traversal tricks** [`packages/server/src/operations/export-gedcom-7.ts:parseExportGedcom7Args`] — NFC/NFD normalization, U+2024 (one-dot-leader) and similar can mimic `..` on case-insensitive filesystems. Single-user localhost ⇒ low likelihood. Broader path-hardening sweep across all path-accepting routes.
- **Concurrent MCP + HTTP export race** [`packages/server/src/operations/export-gedcom-7.ts`] — No in-process mutex; two parallel `withTransaction` calls can both run their `fn()` body before either commits. Cross-cutting tx-layer hardening (mutex per operation type or per data repo path).
- **Default-timestamp slug collision in same ms** [`packages/core/src/gedcom/emitter-7.ts:slug derivation`] — Two exports in the same millisecond produce the same `gedcomFilePath`; the second overwrites the first within its transaction. Documented as Open Question #2 in the story spec; acceptable for v0.5 single-user, revisit if/when batch export is added.
- **Canonical-store mid-write read snapshot during emit walk** [`packages/core/src/gedcom/emitter-7.ts`] — Emit's `fs.readdir` + `readFile` walk is not isolated from a concurrent direct-execute op writing files. Pre-existing emit/tx invariant (no read snapshot in core); revisit if/when concurrency becomes a real workload pattern.
- **Replay with different `output_relative_path` returns stale path** [`packages/core/src/transaction/with-transaction.ts:idempotency`] — `withTransaction` stores the response keyed by `request_id`; a second call with the same `request_id` but a different `output_relative_path` returns the first response. Pre-existing semantics; could 409 on arg-drift but cross-cutting.
- **Case-only collision on case-insensitive FS** [`packages/server/src/operations/export-gedcom-7.ts`] — `exports/EXPORT.ged` silently overwrites `exports/export.ged` on macOS/APFS or NTFS. Pre-existing fs property; revisit when OSS release ships (Epic 11) with cross-platform users.
- **Windows-blind absolute-path check** [`packages/server/src/operations/export-gedcom-7.ts:parseExportGedcom7Args`] — `\\server\share\evil.ged` and bare `\foo.ged` are absolute on Windows but not rejected. Server is localhost-only on POSIX in MVP; defer until Epic 11 cross-platform sweep.
- **Commit-message format hardcodes persons+sources only** [`packages/core/src/gedcom/emitter-7.ts`] — Git log loses artifact/place/event counts that the HTTP response surfaces. Core emitter contract change; separate refactor.
- **SSE stream from Story 7.6 does not see export commits** [`packages/server/src/routes/staged-writes-stream.ts`] — Export commits aren't published to `eventHub`; long-lived dashboard clients in other tabs won't auto-refresh. Documented limitation; revisit when multi-tab UX matters (Epic 9 dashboard work).
- **Windows-reserved filenames (CON/PRN/NUL)** [`packages/server/src/operations/export-gedcom-7.ts`] — Writes fine on POSIX server but breaks if the data repo is later cloned to Windows. Defer to Epic 11 OSS release cross-platform sweep.
- **AC5 bench wall-clock not actually measured** [`packages/core/src/gedcom/emitter-7.bench.test.ts`] — Skipped by default; needs one local run via `SKIP_BENCH=0 pnpm --filter @ancestry-manager/core test emitter-7.bench` before final close. Manual gate.
- **Task 13 manual browser smoke** — Explicit human-only gate; dev agent cannot drive a browser.

## Deferred from: code review of 12-1-visual-scaffold (2026-05-15)

- **Google Fonts CDN failure leaves Material Symbols rendering as literal text** [`packages/web/index.html:9-10`] — No system-font fallback in CSS for Instrument Serif / DM Sans / JetBrains Mono / Material Symbols Rounded; ligature requires the font. When offline or behind a CDN-blocking firewall, icon spans render as visible words ("photo_camera", "edit") and serif headings fall back to browser default. Per architecture.md, post-v0.5 share-link rollout is the natural home for self-hosted fonts.

## Deferred from: code review of 12-2-facts-tab (2026-05-16)

- **CitationPill timeout cleanup doesn't refresh on `refId` prop change** [`packages/web/src/features/person/CitationPill.tsx:47-54`] — Theoretical: if a CitationPill stays mounted while `refId` swaps mid-flight, the pending 200ms timeout fires `onHover(null)` for the OLD refId binding. Today FactCard always keys by `c.id` so React unmounts/remounts and the cleanup fires correctly — invariant not enforced but not currently violated. Add a `useEffect([refId])`-scoped cleanup if the keying convention ever changes.
- **EvidencePeek Escape listener at window scope conflicts with future modals** [`packages/web/src/features/person/EvidencePeek.tsx:47-48,61`] — Escape currently dismisses the peek globally. Once Story 12.7 ships modals, Escape needs proper layering (modal closes first, then peek). Scope the listener via panelRef or stop propagation after dismiss.

## Deferred from: code review of story-13.1 (2026-05-18)

7 items deferred from the Story 13.1 code review (`bmad-code-review`, 3-layer adversarial). All low-impact; logged for future-vigilance / follow-up stories.

- **`AttachmentRef` strictness inconsistent with parent `attachments[]` arrays.** Ref schema is `additionalProperties: false` but parent array entries aren't. Consistent with existing schema-package convention (other parent schemas don't seal `additionalProperties` either); minor consistency issue not introduced by Story 13.1.
- **`external_image_url` deprecation message inconsistent with siblings.** Doesn't name Story 13.2 (other 3 deprecated fields do). Defensible — `external_image_url` has a different deprecation trajectory via the selective-local-pull mechanism (option A'), but worth standardizing language in a future SPEC.md pass.
- **`types/attachment.ts` imports from `attachments/rules.js` (non-types path).** No cycle today but `attachments/index.ts` re-exports both runtime and types. If a future story makes `attachments/index.ts` import from `types/attachment.ts`, a cycle appears. Vigilance flag.
- **`width_px` and `height_px` independently optional.** Schema permits one without the other despite being meaningless individually. JSON Schema `dependentRequired` could tighten this — minor, defer to a schema-polish pass.
- **`isAllowedMime` and `kindForMime` don't whitespace-trim input.** Defensive only — Story 13.3 route layer should normalize before calling these helpers. Add to Story 13.3's responsibilities.
- **`kindForMime` silent first-match-wins on MIME-allowlist collisions.** Documented in the function's docstring; not a bug today (no overlaps in `KIND_RULES`). Future kind additions should add a collision-detection test.
- **Missing `rules.test.ts` cases for Unicode / very-long MIMEs / multi-dot extensions.** Edge-Case Hunter flagged these. Will come naturally with Story 13.3 (real upload validation tests).

## Deferred from: code review of story-13.2 (2026-05-18)

5 items deferred from the Story 13.2 code review (`bmad-code-review`, 3-layer adversarial). Low-impact; logged for follow-up vigilance.

- **Hand-rolled YAML serializer in test fixture (`fmYaml` in `2026-05-18-attachments-as-entities.test.ts`).** Convenient but risks divergence from gray-matter's parse behavior. Consider using gray-matter to serialize fixtures in a follow-up.
- **Type-unsafe bracket writes** in migration code (`parsed.frontmatter['id'] = newId`). Works but bypasses TypeScript shape-checking. Refactor when `parseFrontmatter` gains a stricter return type.
- **Non-deterministic `readdir` ordering** propagates into Attachment ID allocation + dedup-winner selection. Attachment IDs differ across machines for the same input data. Acceptable for one-shot migrations; would matter for repeatable build artifacts.
- **Symlinks to `.md` files in entity directories silently skipped** by `Dirent.isFile()` check. Undocumented but likely correct (canonical store doesn't expect symlinks). Add a `report.skipped[]` entry if symlinks are ever encountered, OR document the convention.
- **Phase 3 citation regex doesn't walk `attachment-records/`.** No realistic citations there today; future Attachment-body citation support would need the dir added to the walk list.

## Deferred from: code review of story-13.7 (2026-05-19)

10 items deferred from the Story 13.7 code review (`bmad-code-review`, 3-layer adversarial). Web-side modal — most are refactor opportunities or accepted noise per the spec's completion notes.

- **`createSource` not in shared `_batch_id`** — Acknowledged in Story 13.7 Completion Notes (Subtask 5.6). The Source's staged write lands in its own batch; review-queue grouping is one batch off. Future cleanup once `createSource` wrapper gains a batch param.
- **`image_local_path` dual-write on img Sources** — Intentional back-compat with EvidencePeek. Triggers a dual-write WARNING (not error). Will be retired by Epic 14 when EvidencePeek migrates to consume `attachments[]`.
- **`!` non-null assertions on sibling upload refs** (SourceUploadModal.tsx Step 2 createAttachment block) — Safe given co-set guarantee in Step 1, but the outer guard only narrows `attachmentIdRef`. Refactor to store the upload result as a single typed bundle in one ref.
- **`AttachmentRole` union includes `portrait` with no Source mapping** — The role union is shared across all entity targets; Source's allowlist (Story 13.5) doesn't include `portrait`. Per-target narrowing would require a discriminated union — defer to a typed-API refactor.
- **`supporting_scan` role never assigned** — `ROLE_FOR_SOURCE` maps `doc → primary_scan` whether the file is the primary or a supporting scan. A future multi-page-scan UX would let the user pick `supporting_scan` explicitly.
- **`original_filename` round-tripped from server → client → server in `createAttachment`** — The server already has the filename from upload-attachment; sending it back in `create_attachment` allows the client to lie. Server-side trust review of `create_attachment` validation should ensure the route prefers its own recorded value.
- **`_batch_id` underscore-prefix leaks "private" naming into public TS interfaces** — Convention says `_`-prefix = internal, but it's part of the on-wire JSON body. Rename to `batch_id` or wrap in `meta: { batch_id }` envelope. Defer until cross-cutting on-wire convention is decided.
- **AbortController + `submitting` state interplay during `reset()`** — Race-window concerns where `reset()` nulls `abortControllerRef.current` while a previous controller may still be propagating abort, or focal-person changes mid-pipeline. Narrow edges; full modal-lifecycle audit better as a dedicated cleanup pass.
- **No CSP / data-URL sandbox on `<img src={dataUrl}>`** — The img-only `<input accept>` and `KIND_RULES.img.mimes` don't include SVG, so data URLs are safe image bytes. Defense-in-depth belongs at the CSP layer, not the modal.
- **Test coupling to user-facing copy and vendor MIMEs** — Tests assert on `KIND_LABEL[doc]` ('PDF / document') and on third-party tokens (`text/vnd.familysearch.gedcom`). Any copy/MIME refinement breaks tests. Acceptable while Epic 13 is the source of truth for both.

## Deferred from: code review of 25-1-measure-first-instrumentation-and-load-baseline (2026-12-23)

- The loopback-only guard on `/api/perf_stats` and `/api/perf_reset` (`isLoopbackIp(request.ip)`) can be bypassed by a local reverse proxy (tailscale serve, cloudflared, nginx), because every client then appears as 127.0.0.1. Reason for deferring: Epic 27 (identity and access) replaces loopback trust with real auth across all routes.

## Deferred at Epic 25 close (2026-12-23, owner decision: wrap up performance work)

- **Story 25.6 — bulk approval ≤ 3 s.** It now takes ~3.5 s for 200 items, which meets 25.3's ≤ 4 s target. Next step if picked up: prefetch the target entities concurrently inside the chunk lock.
- **Story 25.5 — reads off the main thread.** Revisit after running `perf:baseline` on the Docker/VPS target (Epic 28).
- **NFR30 not met under write load:**
  - S1 event-loop delay p99 is ~57–61 ms against a 50 ms target. It comes from the write work itself; write concurrency was ruled out.
  - `/api/stats` p95 is ~85–90 ms against a ≤ 50 ms target, from general load.

  Re-measure on the hosted target (Epic 28) before deciding whether to revise NFR30 or fix it.
- **Review-queue refetches during staging.** Not measured: the 25.4 follower models only the person page. Every staged write invalidates the review-queue queries.
- **Real-browser check of 25.4 coalescing** (DevTools network panel during an AI batch). Left to the owner.


## Deferred from: code review of 26-8-full-export-and-import (2026-12-23)

- The export's free-space estimate ignores objects borrowed through `objects/info/alternates`. Revisit if shared or `--reference` clones are ever used.
- `git()` buffers output up to 100 MB. A huge untracked tree, or a much larger repo, gives a raw maxBuffer error during export. Fixing it needs a streaming git runner in core.
- No SIGINT/SIGTERM cleanup during an export or import. An interrupted run leaves `<out>.partial` or a marked target, and the next run explains what to remove.

## Deferred from: code review of 26-2-blobstore-core-local-and-s3-drivers (2026-12-24)

- A local blob whose size is right but whose bytes are corrupt counts as present: `has` and `put` only compare sizes. Catching it needs hashing, which belongs to `blobs:audit` (26.4).
- The AWS SDK's own retry of `PutObject` re-sends a file stream that was already read. The 26.3 outbox retries whole puts, so handle it there (or with `maxAttempts: 1` for puts).
- Errors during a read (ECONNRESET from S3, ENOENT locally) reach the caller as raw stream errors, not Blob errors. Map them in serving (26.5).
- `signedUrl` takes the content type from the caller and always uses an inline disposition. Add an allow-list in the serving policy (26.5) so HTML or SVG is never served inline.
- Multipart parts carry no server-side checksum (single puts now send `ChecksumSHA256`). Add per-part SHA-256 once R2's support for it is confirmed.
- Test files are not typechecked: core's tsconfig excludes `*.test.ts`, so type errors in tests go unnoticed. Pre-existing and repo-wide.
- On S3, HEAD returns a 404 with no body for both a missing bucket and a missing key, so `has()` can't tell them apart. Rely on `blobs:smoke`, or add a startup bucket check when the server first uses the store (26.4).

## Deferred from: code review of 26-3-local-read-through-cache (2026-12-24)

- Cached and queued copies are checked by size only, so a same-size corrupt copy would be served. Hashing belongs to `blobs:audit` (26.4).
- `delete()` of a blob that was never uploaded throws while R2 is offline. GC (26.4) is human-gated and runs online; revisit if offline deletes are needed.
- A `BlobUnavailableError` thrown inside an operation's `validateAsync` (`server/src/operations/execute.ts`) is swallowed into a 500. Map it when operations first read blobs (26.4).
- An upload cut off by shutdown can leave multipart parts in R2. The R2 lifecycle rule (documented in 26.2) aborts them.

## Deferred from: code review of 26-4-blob-write-path-dedup-and-orphan-gc (2026-12-24)

- `serveBlob` has no Range support and sets Content-Length from the record, not the stored blob; a mid-stream integrity failure arrives after headers. Belongs to 26.5 (serving).
- ffprobe on a blob video/audio copies the whole file to a temp folder first (GBs for long videos). Belongs to 26.5: read a header range instead.
- Git-path containment checks exist twice (core `resolveGitAttachmentPath` and `routes/attachment.ts`). Merge when the path route moves to the accessor.
- The `local_path` guard test is a literal per-file match; allowlisted files can add new readers, and direct `blobStore.get` calls for attachments are not checked.
- A stale `server.lock` whose PID was reused by another process makes `blobs:gc` refuse (same rule as the server's own lock).

## Deferred from: code review of 26-4b-web-blob-attachments-and-maintenance-screen (2026-12-24)

- AC 13 browser click-through of the blob screens not done (component tests and an HTTP-level real boot only); owner to click through, or run with the Chrome tools on request.
- The portrait dialog's "Save to gallery" for a git upload (no store) never created an Attachment record (pre-existing since Story 12.7); unchanged so no-store behaviour stays identical.
- The "waiting to upload" badge can appear up to 30 s late after an upload (idle health poll), and blobs parked in `blob-outbox/failed/` get no badge (the header chip reports them).
- Hosted deployments (Epic 27/28) reach the maintenance routes through a proxy, which they refuse since the 26.4b review; revisit with authentication (ADR-P4).

## Resolved by Story 26.5 (2026-12-24)

- Content-Disposition `filename*=` (14-2), HTTP Range on the byte routes (14-2), the serve-attachment 304 test (14-2), the serve log fields (14-2), read errors while streaming (26-2), the inline allow-list for signed URLs (26-2), `serveBlob` Range and Content-Length (26-4), and ffprobe copying whole blobs (26-4) are done in Story 26.5. Still open: W1 rate limiting, and merging the path route's containment checks into core.

## Deferred from: code review of 26-5-signed-url-serving-and-derived-thumbnails (2026-12-24)

- Git ETag `"mtime-size"` doesn't change on a same-size rewrite within the filesystem's mtime resolution, so `If-Range` could splice two versions (pre-existing scheme, Story 3.1); revisit with content hashes for git files.
- Ranged reads are not verified (integrity needs the whole file); `blobs:audit --verify` catches damaged copies.
- HEIC/TIFF tiles download the full original when no thumbnail can be drawn; revisit with server-side HEIC decoding.
- Image tiles don't retry after a transient 503 until remounted.
- No server-level MinIO route test for the real cached + S3 redirect (driver-level conformance covers signed URLs with Range and expiry).

## Deferred from: code review of 26-9-archive-decided-staged-writes.md (2026-12-24)

- **get_staged_write after a manual `git revert`:** the file is back on disk as `proposed` while the index row is still terminal; the detail route shows the file's status. Wire a resync of the restored staging rows when FR55 (`gitRevert`) gets a production caller.
- **Data repo nested inside another git work tree:** `git status --porcelain` and `git log --name-only` print paths relative to the outer top level, so the pre-decision commit and history recovery would not match. Data repos are standalone today; use `--relative` / `git rev-parse --show-prefix` if nesting is ever supported.

## Deferred from: code review of 26-7-one-time-migration-and-history-rewrite.md (2026-12-24)

- **Stage A against MinIO/S3 in tests:** the stage tests use the local driver. The S3 driver passes the 26.2 conformance suite through the same BlobStore interface, and the real run checks every stored blob by sha256 (review P1). Add an S3-backed stage A test when the MinIO harness is used for more than the driver.

## Deferred from: code review of 27-2-users-and-login (2026-12-25)

- Deleting a user who created share links fails with a foreign-key error (share_links.created_by has no cascade). Handle in 27.6 (revoke or reassign links on delete). Reason: share links arrive in 27.6.
- With no public origin configured, the expected Origin is derived from the Host header, so a DNS-rebinding page can drive login/setup attempts (and lockouts) against a loopback server. Low impact; revisit with 27.3 / ADR-P5 hosting.
- `.ancestry-manager.toml` is read from the server's working directory, and a missing or unreadable file silently means auth off. Pre-existing pattern (blob store, git identity); prefer `ANCESTRY_AUTH` in the environment.

## Deferred from: code review of 27-3-role-enforcement (2026-12-25)

- ~~The Story 11.4 shared `/mcp` token acts as `local` (full rights, configured author) in auth mode. 27.4 replaces it: personal tokens, MCP_HTTP_TOKEN refused in auth mode, the Settings token imported as an owner token.~~ **Resolved in 27.4 (2026-12-25).**
- ~~`tools/list` isn't filtered by permission, so a read-only token sees tools it can't call. Handle with tokens in 27.4.~~ **Resolved in 27.4 (2026-12-25).**
- `update_staged_payload` records no editor until the decision commit (which carries `edited_payload` and `decided_by`). Pre-existing design; revisit if edit history is needed.

## Deferred from: code review of 27-4-per-user-mcp-tokens (2026-12-25)

- A long-running request (bulk approve of hundreds of items, a long MCP tool call) keeps the token scopes it started with if the token is revoked or its user demoted mid-request. The per-request snapshot is the documented model; re-checking between chunks is a later hardening.

## Deferred from: code review of 27-7-auth-and-admin-ui.md (2026-12-25)

- MCP settings panel snippet still builds http://127.0.0.1:<port>/mcp in auth mode; behind a proxy the public origin is wrong. Pre-existing; on the LAN fix with Story 28.6 (Settings → Server shows the LAN address); behind a proxy with Epic 30 (ANCESTRY_PUBLIC_ORIGIN). (Re-targeted by SCP 2026-12-25.)
- Concurrent requests that each get 403 csrf each call refreshSession (separate load()); harmless, could share one in-flight reload.
- withAuthHeaders spreads init.headers as a record; a Headers object or tuple array would be dropped. No caller passes one today.

## Deferred from: code review of 28-2-config-and-state-outside-the-checkout (2026-12-25)

- App-written settings files drop unknown keys on rewrite (a newer version's keys); an unknown `version` is refused anyway. Revisit with a version 2.
- `pnpm state:move` copies files as the user running it (ownership not preserved). Run it as the server's user; the 28.7 runbook says so.

## Deferred from: code review of 28-3-api-in-server-mode (2026-12-25)

- No integration test of the `index.ts` start-up order (server mode before the context is built; shutdown hooks before the index closes). Add one when 28.6 restructures start-up.
- Secrets inside free text (an S3 `err.message`, URLs with query tokens) can't be redacted by key path; none are known to be logged today.

## Deferred from: code review of 28-5-data-repo-in-container-with-scheduled-push (2026-12-26)

- `-c core.sshCommand` loses to `GIT_SSH_COMMAND` / `GIT_SSH` in the server's environment (not set in the image). Strip them for sync commands if needed.
- The setup API lets the owner probe or clone local paths (`file://`, absolute). Owner-only; revisit with remote access (Epic 30).

## Deferred from: code review of 29-3-entity-level-diff (2026-12-31)

- One record held both flat and bucketed (a half-done layout migration): `diffRefs` picks whichever path git lists first, and `diffEntity` prefers flat. It is rare half-migrated data and not caused by this change.
- An ambiguous short SHA answers 404 `unknown_ref` instead of saying it is ambiguous. It is rare, and a longer SHA works.
- A diff page whose blobs total over 100 MB hits `gitBytes`' output buffer (500). It is the same limit as every other git call.

## Deferred from: code review of 29-2-snapshots (2026-12-31)

- **Resolved by Story 35.9:** The shared `ConfirmDeleteDialog` (packages/web/src/ui/ConfirmDeleteDialog.tsx) is never full screen on phones (ui-rules §4.4); pre-existing, used by many screens.

## Deferred from: code review of 29-5-ai-works-on-a-branch (2027-01-01)

- A crash between a transaction's git commit and its `processed_requests` insert loses the ledger row, so a retry with the same `_request_id` applies the write again (packages/core/src/transaction/with-transaction.ts:596). The same on main for every `withTransaction` write; not caused by this change.
- History panel rows (branches, snapshots) have no `IdCopy` (UI rule 3.2): the shared `PanelRow` has no slot for one, and album and collection rows are the same (packages/web/src/features/history/HistoryPage.tsx:161).
- The web's `direct_execute` path (Epic 24) records whoever calls it, a personal token too, as the person (`actingHumanProvenance`), whatever `x-ai-*` headers say (packages/server/src/routes/write-route-helper.ts:84). Routing on branches (29.5) now honours `human-ui` only for sessions; the direct path could do the same. **Resolved by Story 35.2 and its code review (2027-01-01):** a token's writes are recorded as the token on every path.

## Deferred from: code review of 29-6-entity-level-merge-with-recorded-reasoning (2027-01-01)

- The 29.3 diff keys set members with `JSON.stringify` (packages/core/src/git/diff.ts:335), so two equal objects written with a different key order count as different members in `diffFrontmatter` / `sameDoc` (the merge engine now uses an order-free key). Pre-existing in the diff; no schema set holds objects today.
- **Resolved by Story 35.9:** The History change list falls back to the bare ID when a record has no name (packages/web/src/features/history/HistoryPage.tsx:612, UI rule 3.1); pre-existing since 29.3. The new merge rows use `unknownLabel` + `IdCopy`; the change list could do the same.

## Deferred from: code review of 29-8-hypothesis-trees (2027-01-01)

- The branch switcher names a branch by its name as text ("Branch hypo/…", menu rows `{b.name}`) where UI rule 3.7 wants the title and `IdCopy` (packages/web/src/shell/BranchSwitcher.tsx:101); pre-existing since 29.4, the 29.8 story listed it as an open point.

## Deferred from: code review of 29-9-per-person-workspaces (2027-01-01)

- The Users table stays a wide table below `sm` (ui-rules §4.4 wants a two-line row list on phones); it scrolls inside its frame, and 29.9 added a *Workspace* column (packages/web/src/features/account/UsersPage.tsx:141). Pre-existing table layout; AC10 kept it "as today".

## Deferred from: code review of 35-1-local-mode-host-origin-guard (2027-01-01)

- Tokenless `/mcp` behind a same-machine proxy or tunnel that rewrites `Host` to `localhost` (e.g. `ngrok --host-header=rewrite`, `cloudflared` with `httpHostHeader`) is reachable by whoever reaches the tunnel: the guard skips forwarding headers on `/mcp` so LAN/Node clients keep working, and `McpHttpSettings.authorize` only checks `Host` (packages/server/src/transport/local-origin-guard.ts:196). Pre-existing since 11.4; a fix would refuse forwarding headers on tokenless `/mcp` in `authorize`.
- `MCP_ALLOWED_HOSTS` entries are not validated: an unbracketed IPv6 (`fe80::1`), a scheme or path (`http://mybox.local`, `mybox.local/`) or a wildcard (`*.ts.net`) silently never matches (packages/server/src/transport/http-exposure.ts:90). Pre-existing since 11.4; the loopback defaults are always in the list, so a bad entry no longer locks anyone out, it just doesn't work.

## Deferred from: code review of 35-2-token-direct-write-policy (2027-01-01)

- **Resolved in 35.4:** The direct path's idempotent replay answers `{ status: 'applied', …ids }` with ids minted in the retry (nothing is applied) and checks neither the stored operation nor the fingerprint, unlike the staged path's 409 (packages/server/src/routes/write-route-helper.ts:150). A token whose `approve` changes between a call and its retry with the same request id crosses from the direct ledger to the staged one. Pre-existing since Epic 24; 35.2 only makes the crossing possible.
- **Resolved in 35.3 (server half):** A workspace user's (29.9) write-only token is refused `workspace_only` over HTTP on main even where the call would now only be staged, while the same call over MCP is staged (packages/server/src/branch/workspace.ts:97). Pre-existing 29.9 rule; Story 35.3 (one branch-write policy) is the place to align them.
- **Resolved by Story 35.9 (split out by the code review of 35.3):** the tokens-screen line doesn't mention workspaces: it doesn't tell a workspace user that their tokens' writes on main (direct calls too) are staged for review (packages/web/src/features/account/TokensPage.tsx). Web copy only; 35.3 changed no web text.
- **Resolved in 35.3:** A token's staged proposals and branch writes that send the web app's `human-ui` shim are recorded as `agent:human-ui`, which the activity feed labels "you" (packages/server/src/quality/stats.ts:87; operations/execute.ts:101). The direct path now records such calls with the token's own provenance; the staged and branch paths are Review 29.5 behaviour and belong to 35.3.
- **Resolved in 35.3:** Snapshots and branch opening over HTTP record a token call with no `x-ai-*` headers as `{ kind: 'human' }` in the ref metadata (packages/server/src/routes/snapshots.ts:49). Not record files; Story 35.3 (branch-write policy).
- A session's direct `create_attachment` / `attach_to_entity` record `created_by` as the `human-ui` agent envelope without `user`, because `buildPayload` takes `ectx.provenance` (packages/server/src/operations/create-attachment.ts:1008). Pre-existing since Epic 24; tokens now record their user.
- The tokens screen computes active/expired once per render, so a token that expires while the page is open keeps its "active" state and "Writes go to review" chip until the list refetches (packages/web/src/features/account/TokensPage.tsx:65). Pre-existing state logic.
- The tokens table stays a wide table below `sm` (ui-rules 4.4 wants a two-line row list); it now scrolls inside its own frame (packages/web/src/features/account/TokensPage.tsx:103). Pre-existing layout, same as the Users table deferral from 29.9.

## Deferred from: code review of 35-3-one-branch-write-policy (2027-01-01)

- Ownership still falls back to names for open commits without `opened_by_id` (`opened_by` equals the principal's name, and the `ai/<principal>/` prefix for a branch with no open commit): a token named like a username owns that person's pre-29.5 branches (packages/server/src/auth/branch-write-policy.ts `ownsBranch`). Pre-existing 29.5 rule, kept by AC2; closing it means deciding what a legacy branch without an id belongs to (the owner only?).
- In auth mode a request that reaches a ref route with no principal is decided as the local owner (`input.principal ?? LOCAL_PRINCIPAL`; app.ts passes `request.principal`). The auth plugin refuses every non-public route without a principal first, and public/share routes are read capabilities, so nothing reaches the policy this way today. Pre-existing mapping (the old `workspaceRefusal` did the same); a fix would pass an explicit local-mode flag.
- **Resolved in 35.4:** A retry whose decision flips from staged to direct (the token gains `approve`, or the workspace is turned off, between a call and its retry with the same `_request_id`) answers `applied` with ids minted in the retry (packages/server/src/routes/write-route-helper.ts direct path). Same root cause as the 35.2 deferral above (the direct replay checks no fingerprint); Story 35.4 (ledger races) is the place.
- A person's session and their own token are different owners of an `ai/` or plain branch (`user:<id>` vs `token:<id>`): a workspace user (no override since I-3) can't discard, update, request review of or write a branch their own agent opened, and the reverse. By design of AC2 (ownership by id); counting a user's tokens as the user is a spec question for the owner.
- Branch-kind checks are letter-case sensitive (`kindOfName`): `AI/eve/x` on a case-insensitive file system could resolve to `ai/eve/x` and skip the ownership check, while `work/` is matched in any case (packages/server/src/auth/branch-write-policy.ts, core `kindOfName`). Pre-existing (the old `branchWriteRefusal` used `kindOfName` too); a fix would classify case-insensitively or refuse names that differ from a reserved prefix only in case.
- A batch a workspace-less approver started on someone else's `ai/` branch can't be ended by them once the owner turns their workspace on (`end_batch` is a write there, `403 not_your_branch`); the owner or the opener can end it. Rare; a fix would let the batch's starter end it.
- Discarding main answers `409 branch_conflict` (core) while update and review of main answer `400 invalid_branch`; the policy's main-lifecycle rule is never reached for discard (packages/server/src/routes/branches.ts `executeDiscardBranch`). Pre-existing codes, unchanged by 35.3.
- A token's ref changes (snapshots, open, merge, update, undo) record `{ kind: 'agent', personal-token }` without the token's `user`, unlike its proposals: `SnapshotProvenance` has no `user` field (packages/server/src/auth/direct-write-policy.ts `refProvenance`, core `git/snapshots.ts`). The commit's author and `Via-Token:` trailer name the account; adding `user` needs a core type and ref-metadata change.

## Deferred from: code review of 35-4-git-ref-and-ledger-races (2027-01-01)

- Every `withTransaction` write records its ledger row after its git commit (packages/core/src/transaction/with-transaction.ts `recordProcessedRequest` after `gitCommit`): a process that stops between the two leaves a commit with no row, and a retry with the same `_request_id` applies again (a direct create mints a second id). Pre-existing for every write since Story 7.2; 35.4 makes direct retries answer from the ledger, so the window matters more. A fix would recover from the commit's `request_id:` trailer on a miss, or record a pending row before the commit.
- Staged replays on main are not scoped to a principal: another account retrying someone's `_request_id` with the identical staged call gets `{status: 'staged'}` (packages/server/src/operations/execute.ts replay branch; `stage()` stores no principal). Nothing leaks beyond "staged" (the answer echoes the caller's own target), and nothing is applied. Pre-existing; 35.4 review scoped direct and branch rows only (core `stage()` would need a principal field).

## Deferred from: code review of 35-5-artifact-ar-prefix (2027-01-01)

- The staging list filter `entityType: artifact` never shows pending `create_artifact` proposals: every create operation stores `target_entity` null because its id is minted in `buildPayload` (packages/server/src/operations/create-artifact.ts `targetEntity`; same in create_source, create_person). Pre-existing design; a fix would record the minted id as the target for creates.
- `artifacts:prefix-check` counts artifact file names, not frontmatter ids, so a file whose name and `id` disagree (an interrupted hand edit) counts under its name; legacy `A-` references held in other records (to-dos, evidence, citations) are not counted (packages/core/src/canonical-store/artifact-prefixes.ts). The store resolves by file name too; a repo-wide name/id and reference consistency check is separate work.
- References are checked by pattern only: a stale `A-X` reference to an artifact the 13.2 migration renamed to `AR-X` is now accepted (as is any well-formed id that does not exist) and stays a dangling reference (packages/server/src/operations/todos.ts, create-evidence.ts, create-note.ts). Pre-existing for every reference type; an existence check belongs with reference validation.

## Deferred from: code review of 35-6-log-and-error-redaction (2027-01-01)

- **Resolved 2027-01-01 (owner decision, 0812b6e):** CLAUDE.md now says ids appear only as short codes. Was: CLAUDE.md (Privacy) still says "never print … ids … in logs", while Story 35.6 prints record ids as a prefix plus a short hash (`P-#3f9a1c2b`); architecture.md, project-context.md and running-natively.md document the hash. The owner should accept the decision and add a line to CLAUDE.md (agents may not edit it).
- The hash is unsalted (first 8 hex of sha256 of the id): anyone holding a candidate id can confirm it appears in a pasted log, and at ~100k records 32-bit collisions become likely (packages/core/src/redact/index.ts `idHash`). Kept so an operator with the repo can find the record; a per-install HMAC key in the state folder would keep that and stop cross-install linking. Owner decision.
- Remote URLs keep their host and path (`github.com/owner/reppot-family.git`, `git@host:owner/repo.git`); only `user:pass@` is removed (core `redactSecrets`). Pre-existing in remote-related log lines; hiding the path loses what an operator needs to check the remote. Decide whether repo names count as family data.
- Pre-existing 100-character caps on existing branch names: core `validBranchName` (diff `resolveDiffRef`/`resolveBranchTip`, snapshot `at`, discarded-tag lookup) and `sync-refs.ts` `acceptedBranchName`. A branch over 100 characters made outside the app can be opened, merged and discarded (review 35.6 raised `isBranchNameShape`/`parseBranchName` to 1024), but not diffed, snapshotted or pushed. A fix would split "a name the app creates" (100) from "an existing branch" (git's rule).
- `GET /api/search?branch=<unknown branch>` sends a problem without returning the reply, which triggers Fastify's "Reply was already sent" warning (found by the 35.6 leak test; `redactText` now drops the query string it quotes). Pre-existing double send.
- Windows root forms are not matched: git prints `C:/…` with forward slashes and drive letters in any case (core `registerRedactionRoot`). No Windows deployment today.

## Deferred from: code review of 35-7-update-staged-payload-transaction (2027-01-01)

- The "commit the proposal first" step (`commitUntrackedProposals`) commits an unflushed or modified proposal that is not in the batch buffer (unbatched, or after a restart emptied the buffer) as the editor, not the proposer; if the edit's transaction then fails, that pre-commit stays in history (packages/core/src/staging/update-payload.ts, the same in approve/reject since Story 26.9). The route flushes buffered batches as their proposer first. A fix would record the proposer's identity in the staging file and commit as that.
- A `staged_writes` row whose staging file is missing (manual delete, branch reset, lost untracked file) answers 404 "no staged write found" to edits and decisions alike and stays in the Review queue (core `loadStagingFile`). Pre-existing; a fix would name the stale index (`index:rebuild`) or resync the row.
- **Resolved by Story 35.9 (detail page; the list has no edited column):** The Review screen shows "Updated" only for decided rows, so a proposal someone edited before approval looks unedited; the editor is only in the staging file's `updated_by` (packages/web/src/features/review-queue/StagedWriteProvenancePanel.tsx). Before 35.7 the edit bumped `proposed_at`, which a rebuild undid; an "edited by X at T" line on open rows (or an edited column) is a UI story.
- An edit or decision sent for a proposal on another branch than the acting one answers 404 without naming the branch mismatch (the client's list may be for main, the acting branch a workspace). Pre-existing for approve/reject too; a fix would take the branch the client saw and answer 409.
- Approve and reject interpolate the file-derived `target_entity` into the commit subject without stripping control characters (core approve.ts/reject.ts summaries); `updateStagedPayload` now keeps its subject to one line. A shared one-line guard in `formatCommitMessage` would cover every write.

## Deferred from: code review of 35-8-pdf-text-index-rebuild (2027-01-01)

- Text of an attachment whose record arrives by a live sync pull (merged from a branch, restored from git, or a large pull's in-server rebuild) is neither restored from the text cache nor read again until the next start or branch open (story deviation (c); core `git/sync.ts` catch-up calls `upsertEntity`/`rebuildIndex` but not `restoreAttachmentText`). A fix would have sync return the missing list and the server run the `restoreAttachmentTextOnOpen` path after catch-up.
- `pnpm index:rebuild` run as another OS user than the server (host user against a Docker `/state` volume, or root in the container) creates `attachment-text/<aa>/` folders (0700) the server cannot write; its cache writes then fail. Pre-existing for the state folder as a whole (index.db alike); now visible as `cache_failed` (CLI line, summary log). A fix would check the state folder's owner at start or in the CLI.
- Rows of an indexed attachment whose record no longer carries `extracted_text_sha256` (no `attachment_text_sources` row) are kept by the restore; dropping them would lose searchable text that exists today. Decide whether a record that lost its text sha should lose its search text.

## Deferred from: code review of 35-9-web-fixes-epic-29-screens (2027-01-01)

- *Update from main* with hundreds of conflicts renders every `MergeConflictField` at once and has no "take main's for all" / "keep the branch's for all" (packages/web/src/features/history/HistoryDialogs.tsx `UpdateFromMainDialog`; the branch review page has the same shape). Belongs with 35.13's shared merge dialogs: paging or virtualising the conflicts and per-record / global choices.
- A branch discarded by someone else while *Update from main* (or *Merge into main…*) is open: BranchDetail is replaced by "not found" and the dialog vanishes, also mid-request (packages/web/src/features/history/HistoryPage.tsx). No wrong merge can result (the server refuses a missing branch); 35.13's shared dialogs could keep the dialog until the request settles and say the branch is gone.
- Every problem answer of the branch routes (`POST /api/branches/update`, `/merge`, `/discard`; seen before this story too) logs Fastify's "Reply was already sent, did you forget to return reply" plus a 500 response line, although the client receives the right 4xx (found by the 35.9 Playwright run; reproduced on a scratch server with a 404 `branch_not_found`). Pre-existing double send, like the 35.6 note for `/api/search`; logs and any status metrics read 500.

## Deferred from: code review of 35-19-dependency-hygiene (2027-01-01)

- The Docker image ships no `ffprobe`, so audio/video uploads there never get duration, codec, bitrate or dimensions (docker/Dockerfile runtime stage; documented in running-with-docker.md). Installing `ffmpeg` (or a static ffprobe) adds tens of MB to the image: owner decision.
  - Resolved 2027-01-01: the runtime stage installs Debian's `ffmpeg` (`--no-install-recommends`; there is no ffprobe-only package), so ffprobe is in PATH and the startup probe finds `/usr/bin/ffprobe`. The image grew from 288 MB to 448 MB (compressed content; 1.33 GB to 1.9 GB unpacked, arm64 local build): Debian's ffmpeg links libavdevice/libavfilter, which pull in mesa, LLVM and flite. `docker/smoke.sh` now checks `ffprobe -version` in the container and that an uploaded, generated 1 s WAV gets `duration_seconds` and codec `pcm_u8`; running-with-docker.md says audio/video metadata is on. A static ffprobe would be smaller but is a third-party download: not done.
  - Owner decision 2027-01-01: keep Debian's `ffmpeg` package despite the size; no third-party static ffprobe binary.
- `create_attachment.apply` passes no abort signal to `extractAvMetadata`, so a client that disconnects during a slow probe (large file over a signed URL) leaves ffprobe running up to 30 s (packages/server/src/operations/create-attachment.ts ~L442). Pre-existing; needs an operation-level AbortSignal through `apply`.
- No cap on concurrent ffprobe children: a `bulk_approve_staged_writes` of many audio/video attachments spawns one per attachment, each holding up to 8 MiB and an https connection for up to 30 s. A small semaphore (2–4) like the PDF extraction queue would bound it. Pre-existing.
- Rotated (portrait) phone videos record the coded width/height (1920×1080) instead of the display size: `parseFfprobeOutput` ignores `side_data_list[].rotation` / `tags.rotate`. Pre-existing (fluent-ffmpeg behaved the same).
- No stream-level duration fallback when `format.duration` is missing or `N/A` (browser-recorded WebM/Matroska): the stream `duration` or `tags.DURATION` could fill `duration_seconds`. Pre-existing.
- `ffprobeArgs` asks for the full `-show_format -show_streams` dump (all free-text tags) though only six fields are read; `-show_entries format=duration,bit_rate:stream=codec_type,codec_name,width,height` would trim it. Output is capped at 8 MiB and never logged, and the two items above need more fields, so change it together with them and verify against a real ffprobe.

## Deferred from: code review of 35-10-one-direct-write-path-dead-code (2027-01-01)

- On a direct call, an operation's `existing` short-circuit answers `{status, detail, ...ids}` without the route's `direct.answer` shape and without a ledger row (packages/server/src/routes/write-route-helper.ts). Latent: neither create_person nor attach_portrait_to_person defines `existing` (or `validateAsync`) today, so no answer changes; noted on `DirectWriteShape.answer`. Whoever adds one to these operations decides the direct answer for the short-circuit (the web waits for `created` / `attached`).
- A well-formed `_batch_id` on a direct call is checked and then ignored: the write is not counted toward the batch and its commit carries no batch id (write-route-helper.ts; 35.10 extended the format check to create_person / attach_portrait, which is the old behaviour of every other `allowDirect` route). Pre-existing; either thread the batch into the direct transaction (and raise its count) or refuse `_batch_id` with `direct_execute`.
- A session's staged write of another `created_by` operation (create_source, create_note, create_artifact, …) applied on a branch stamps `proposed_by` as the person but leaves `created_by` / `updated_by` = `agent human-ui` in the new file (operations/apply-on-branch.ts; since 29.5). 35.10 fixed create_person only (`humanProvenanceField: 'created_by'`, its AC3); the others changing their file's author is a behaviour change for existing branch writes and wants its own story (likely: each create operation names its provenance field once).
- ~~Code comments in `packages/web` still name components this story deleted (`use-person-detail.ts`, `use-evidence-refs.ts`, `PersonView.tsx`, `PersonView.test.tsx`, `ConflictPair.tsx`, `PendingReviewChip.tsx`, `ui/format-precise-date.ts`, `ArtifactMetadataEditor.tsx`, `use-update-artifact-metadata.ts`, `use-update-place-metadata.ts`) and `docs/design/rootline-app/PLAN.md` names `GlobalSearchBar` (a historical plan). Left for 35.13 / 35.18: lane B is reshaping `packages/web` now, and comment-only edits there would collide for no behaviour gain.~~ Closed by Story 35.18 (2027-01-01): comments reworded; PLAN.md marked historical.

## Deferred from: dev of 35-11-core-git-utilities (2027-01-01)

- ~~Story/review markers in comments were removed from `packages/core/src` only (C-4). `packages/server` (~1,450), `packages/web` (~1,770) and `scripts` (~80) still carry them: lanes A (35.10) and B (35.13) edit those trees in parallel, so a repo-wide pass now would collide. Run the same pass there after they land (keep the why, spec/ADR references and finding ids; leave runtime strings and test names).~~ Closed by Story 35.18 (2027-01-01): comment pass over server, web and scripts (non-test), proven comment-only by transpile comparison; guard in `scripts/repo/comment-markers.test.ts` with an allow-list for runtime strings.
- Runtime strings that name stories stay as they are: the attachments migration's commit reasoning and `description` ("Story 13.2 …"), the dual-write check messages. Changing them changes commit messages and API text.
- `log.ts` `parseCommitMeta` and `staging/history.ts` keep their own `reasoning: |` readers (line-by-line with other fields; an empty line ends their block). Switching them to `readIndentedBlock` changes parsed output for edge messages; decide with 35.17 if they should share it.
- `with-transaction.ts` `runTransaction` (~400 lines) was not split (C-3 names it beside `merge.ts`; the story scoped `merge.ts` only).
- The 35.6 note on 100-character caps for existing branches is resolved in core by 35.11: diff, merge/update, snapshot `at` and the discarded-tag lookup take existing branches up to 1,024 characters (`existingBranchName`; past 100 characters each `/` part at most 255 UTF-8 bytes), the refs backup sends names up to 255 bytes (`pushableBranchName`; longer ones are reported once as a name to change), creating a branch keeps the 100 cap. Not resolved: the MCP tools' input schemas still cap these names at 200/250 (see the 35.11 code review below), and snapshot `at` still refuses `@` and any whitespace (no-break space included) with its own check, as before.

## Deferred from: code review of 35-11-core-git-utilities (2027-01-01)

- The MCP tools still cap branch and ref names at 200 (`name`, `BRANCH_ARG_SCHEMA`) or 250 (`diff_entity` `from`/`to`, `create_snapshot.at`) characters, while core and the REST routes now take existing branches up to 1,024 (packages/server/src/mcp-tools/register.ts:399-400, 413, 448, 463, 480, 516, 570, 793). An agent can't act on, diff or snapshot a long branch the researcher sees. Server code is lane A's (35.10) right now; after it lands, use `BRANCH_NAME_INPUT_MAX` for existing names and `TAG_NAME_INPUT_MAX` for `from`/`to`/`at` (keep `open_branch` at 100/200).
- A branch that exists only in `packed-refs` (a fresh clone) with a `/` part over 255 bytes can still be discarded up to the point where the loose `discarded/<name>/<time>` tag can't be written: the discard then fails with a raw git error after `forget()` closed the branch's worktree (packages/core/src/git/branches.ts `discardBranch`, gate `isBranchNameShape`). Pre-existing (discard took such names before 35.11); the paths 35.11 opened (diff, merge, push) refuse them with 400. A fix would use `existingBranchName` in discard or map "File name too long" to a 400.
- New branch names are counted in UTF-16 units (`isNewBranchNameBasic`, 100), so about 86–100 CJK characters (or 50–64 emoji) in one part pass the check and then fail in `git branch` with ENAMETOOLONG as a raw git error instead of 400 `invalid_branch`. Pre-existing (moved unchanged from `validBranchName`); a fix adds `Buffer.byteLength(part) <= 255` per part.
- `RESERVED_BRANCH_PREFIX` (`snap/`, `discarded/`, `merged/`) is case-sensitive while the `ai/`/`hypo/`/`work/` checks are not, so `Snap/x` can be created and shares `refs/heads/snap/` with old shadowed snapshot branches on a case-insensitive file system; snapshot `at` keeps its own stricter checks (`@`, whitespace, `tags/`). Both pre-existing (the copies had the same rules).
- ~~Story T8 removed `gitRevert`/`RevertRefusedError` (and `gitResetHard`, `BRANCH_OPERATION`, `changesAhead`) on lane A's request; nothing in core, server, web or scripts used them (checked by name and by the `'branch-switch'` string). The planning docs still name `gitRevert`: epics.md Story 1.3 ("`core/git/` exposes … `gitRevert(commit)`"), Story 26.6's AC ("`gitRevert` of a commit from before the reshard … is refused") and the FR55 trace. Amend them at the next planning pass and record what serves FR55 now (e.g. `undo_merge`).~~ Closed by Story 35.18 (2027-01-01): epics.md (Story 1.3, 26.6), the readiness report's FR55 row, architecture.md and blob-storage-spec.md note the removal; FR55 rests on standard git and `undo_merge`.

## Deferred from: code review of 35-13-shared-web-building-blocks (2027-01-01)

- Review queue: a `?page=` past the last page (a deep link, Back to an old entry, or the last page emptied by approvals/rejections) is never clamped, so the "nothing matches, Clear all filters" state shows although the filter matches rows, and with one page the Pagination is hidden (packages/web/src/features/review-queue/ReviewQueueView.tsx, use-review-queue-filter.ts). Pre-existing (the old zustand store did not clamp either). A fix would replace the URL with `page: null` (or the last page) once `total` is known and `page > pageCount`, or offer "Go to page 1" when `total > 0`.
- BranchReviewView's merge dialog still hand-builds its implicit-approval and blocked lists (`<li>{labelOf(e)} ({changeWord(e.change)}) <IdCopy/></li>`) and keeps a local `changeWord` next to the shared `changeNote`, instead of `PlanRecord` from `ui/merge-parts.tsx` (AC3 partly; C-5). Its rows look different from History's; switching them is a visible change on the branch review page and wants its own look check.
- ~~Stale code comments in `packages/web` still name components 35.10 deleted (`PersonView`, `ConflictPair`, `PendingReviewChip`, `use-person-detail.ts`, …; e.g. features/disambiguation/DisambiguationView.tsx, features/staging/use-staged-write-resolution.ts, features/inbox/*, ui/EntityTagList.tsx, features/person/conclusion-helpers.ts). The 35.10 deferral named "35.13 / 35.18"; 35.13 did not take it: handed to 35.18 (comment-only).~~ Closed by Story 35.18 (2027-01-01).

## Deferred from: code review of 35-12-mcp-tool-table (2027-01-01)

- The MCP call handler's lease catch (`acquireBranch`) and policy catch (`decideRefWrite`) answer a generic 500 `internal` for anything but `BranchError`, so a `RepoBusyError`, `BlobUnavailableError` or `RequestIdReusedError` thrown there is not the 503/409 the run catch gives (packages/server/src/mcp-tools/register.ts). Identical before 35.12; a fix calls `thrownProblem` in both catches before the internal fallback.
- The foreign-branch check compares the normalised `branch` with the raw `name` (`refs/heads/ai/x` or `" ai/x "` and `branch: "ai/x"` is refused as foreign), and `name: null` is not treated as absent, so `update_branch_from_main` / `request_branch_review` do not fill it (register.ts `branchForCall`). Pre-existing; a fix compares with `parseBranchName(name)` and treats null like undefined (or refuses a non-string `name`).
- Main-only tools without a foreign rule (`undo_merge`, `diff_entity`, `get_branch_changes`, `list_merges`, `list_snapshots`, `list_branches`) ignore a `branch` argument silently; `undo_merge { branch: "dev" }` changes main. The foreign check reads only the argument, never X-Rootline-Branch (packages/server/src/mcp-tools/branch-tools.ts). Pre-existing; a refusal (at least for `undo_merge`) changes answers for existing clients.
- Over HTTP, `BlobUnavailableError`, `BlobNotFoundError`, `BlobIntegrityError` and 5xx `AttachmentContentError` are logged by the mapper and again by the `preSerialization` 5xx hook (`server_error_response`); only busy is `markLogged` (packages/server/src/problem-mapper.ts). Pre-existing (the old `sendBusyIfBusy` did the same); a fix marks every Problem the mapper logged.
- `AttachmentContentError` with a 4xx code (`too_large` 413, `not_found` 404) is logged at error level on both transports (problem-mapper.ts). Pre-existing; pick the level from the mapped status.

## Deferred from: code review of 35-14-smaller-web-bundle (2027-01-01)

- No pending feedback while a screen's code downloads. Navigations are transitions, so the old screen (or the tree) stays and stays interactive until the new screen's chunk arrives; with `React.lazy` in `element`, `useNavigation().state` stays `idle`, so nothing shows that the click registered (packages/web/src/router.tsx, shell/RootlineShell.tsx). On a local or LAN server the wait is short; over a slow VPN or a phone link a user may click twice. A fix wants a UI decision (a thin progress bar under the header, or dimming the page after ~300 ms): either track a pending transition in the shell (e.g. compare `router.state.location` to the committed `useLocation()`) or move to route-level `lazy` (gives `navigation.state === 'loading'`, but a cold deep link then waits with no shell, which 35.14 avoided).
- No prefetch of likely next screens (People, Sources/Collections, Review queue) on idle or hover, so each screen's first visit pays one round trip (out of the story's Scope; pairs with the item above). A `requestIdleCallback` that calls the same `import()`s after the first screen renders would remove most of the wait at ~100 kB gz extra per session.

## Deferred from: dev of 35-17-sync-and-index-performance (2027-01-01)

- Closed by decision (35.11's "decide with 35.17"): `log.ts` `parseCommitMeta` and `staging/history.ts` keep their own `reasoning: |` readers. Switching them to `readIndentedBlock` changes parsed output for edge messages (an empty line ends their block) and is not a performance item.
- `index-head` is moved by `withTransaction`, `commitUntrackedProposals`, batch flushes and bulk approve/reject chunks only. `merge.ts` (merge and update into main), `staging/archive.ts`, migrations, `server/src/recovery.ts` and the post-close recovery commit in `operations/execute.ts` leave it where it was, so after one of them sync re-indexes from the last moved point (the old behaviour, correct but slower). Add them one by one if they show up in timings; each must put all of its commit's changes into the index before it may move index-head.
- Pre-existing, not changed: `upsertEntity` keeps a record's first `created` on update (`ON CONFLICT … DO UPDATE` leaves `created` out), while a full rebuild takes the file's. An app write never changes `created`, so the live index and a rebuild agree in practice; a hand edit of `created` shows only after a rebuild.
- The branch list still runs `merge-base` and `diff` per branch for the pending-proposal count (`git diff main...b` would do both in one call, but picks one merge base silently when there are several; kept as it was).

## Deferred from: code review of 35-17-sync-and-index-performance (2027-01-01)

- Sync no longer re-indexes the app's own commits (AC 2), so it no longer repairs drift that a future writer bug might leave between the files and the index. The review made every index-head advance prove, path by path against the commit (blob ids included), that the index holds the commit's changes; a sampled consistency check (e.g. compare a few files' blob ids with `entities` rows at sync time) would catch what such a proof can't. Not in 35.17.
- AC 3's "equals a full rebuild" relies on app writes never changing `created`: `upsertEntity` keeps a record's first `created` on update while a rebuild takes the file's (pre-existing; see the dev note above). Proven for the bench's and the CI test's write shapes, not across the whole operations registry.
- The bench (`git/sync-performance.bench.test.ts`) measures "before" side by side only for the branch list; the before numbers for sync catch-up, import catch-up, per-write cost and the blob audit come from running the bench on 26b2163. A mode that runs the old code paths in the same run would let anyone reproduce the table.

## Deferred from: code review of 35-15-test-reliability (2027-01-01)

- Attachment ETags depend on the file's mtime and size, so two writes of the same size within the filesystem's mtime resolution give the same ETag and a browser can keep stale bytes (packages/server/src/routes/attachment.ts; the old test's 10 ms sleep was flaky for exactly this reason, and the test now sets the mtime). Pre-existing production behaviour, not test reliability; a fix adds the content hash (or the git blob id) to the ETag.
- ~~`docs/operating/ci-cd.md` step 7 still says "Playwright checks at phone, tablet and desktop width" and does not mention the `phone-360` project (a tagged subset), the isolated e2e server environment or the e2e step's own time limit. ci.yml's comments were updated in 35.15; the guide is in docs/operating, where lane B works now → Story 35.18 (docs refresh).~~ Closed by Story 35.18 (2027-01-01): ci-cd.md step 7 lists the projects, the isolated server and the time limits.
- Per-spec (or per-project) seeding of the e2e archive, one server per project: 35.15 keeps one server and archive and makes each spec create what it depends on (run-unique names). Also more than one Playwright worker for the stateless `@narrow` route checks, if CI time grows → Story 35.16 (test speed and shape).
- A CI coverage step and the Fastify `FSTDEP023` deprecation warning (architecture-review-2027-01-01.md, Tests #7) are named in 35.15's "Out" scope but were not assigned: coverage → Story 35.16, `FSTDEP023` → Story 35.18. `FSTDEP023` closed by Story 35.18 (2027-01-01): `app.ts` passes a `LogController` instead of the deprecated top-level `disableRequestLogging`.

## Deferred from: dev of 35-18-documentation-refresh (2027-01-01)

- Runtime strings still name stories (the guard `scripts/repo/comment-markers.test.ts` reads only comments since the 35.18 code review, so they need no allow-list): MCP tool/argument descriptions in `operations/attach-to-entity.ts`, `create-attachment.ts`, `create-conclusion.ts`, `create-evidence.ts`, `update-source-regions.ts` (agents read them; changing them changes the pinned `tools-list.json` snapshot), user-visible tooltips in `FactsTab.tsx` ("Editing facts arrives in Story 12.5"), `HeirloomsTab.tsx`, `StagedWritesBanner.tsx`, placeholder copy in `PersonView.tsx`, and perf report text in `scripts/perf/`. The tooltips are stale user-facing copy; rewrite them in a UI story (with the snapshot update for the tool descriptions).
- The comment guard catches `Story N.N` / `Stories N.N` / `Story-N.N`, `Review N.N`, `AC n`, "review patch" and bare `(N.N)` (also split over two comment lines), not free-form references such as "the 11.4 token" or review-local finding ids ("H5", "P14"); those were left where they carry meaning.

## Deferred from: code review of 35-18-documentation-refresh (2027-01-01)

- `Epic N` mentions (62 comments in server/web/scripts, e.g. `operations/photos.ts`, `quality/mcp.ts`, `operations/index.ts` "// Epic 24") and free-form story references ("per 27.3", "29.9's allowlist", "made before 29.5", "(…, 35.6)") are not caught by the guard. Many carry meaning ("future Epic 10", "branches made before 29.5"); a rule for them needs a decision on which stay. Out of AC 8's marker list.
- The guard covers `packages/server/src`, `packages/web/src` and `scripts` only. `docker/` (Dockerfile, `entrypoint.mjs`, `healthcheck.mjs`, `smoke.sh`, `backup-appdata.sh`, compose, the Unraid template), `packages/schema/src/index.ts` and `.sql`/`.sh`/`.yml` files still carry `Story 28.4`-style markers. Clean them and widen the guard (with a `#`-comment reader for shell/YAML/Dockerfile) in a later pass.
- Test infrastructure skipped by the guard still carries markers: `packages/server/src/mcp-tools/test-harness.ts` ("Story 26.4"), `packages/web/playwright.config.ts` ("Story 35.15", "Review:"). Lane A / Story 35.16 owns those files.
- User-visible copy and MCP tool descriptions that name stories ("Editing facts arrives in Story 12.5", "Delete wiring arrives in Story 12.7 (modals)", PersonView placeholders, `Story 13.5 — …` tool descriptions): agents and users still see them. Same item as the dev deferral above; rewrite with the `tools-list.json` snapshot update.
- `zod ^4.6.7` is listed in `packages/server/package.json` but no source file imports it (it is a peer dependency of `@modelcontextprotocol/sdk`, which also lists it as a dependency). Decide whether the direct entry stays (dependency hygiene).
- The Docker base is a floating tag (`node:24-trixie-slim`) with no pinned digest, so a published `:latest` can't be rebuilt byte-for-byte from the same base; Dependabot already refuses Node majors (`dependency-hygiene.test.ts`). Pinning a digest is an image-policy decision, not a doc fix.

- A CI coverage step and the Fastify `FSTDEP023` deprecation warning (architecture-review-2027-01-01.md, Tests #7) are named in 35.15's "Out" scope but were not assigned: coverage → Story 35.16, `FSTDEP023` → Story 35.18.

## Deferred from: 35-16-test-speed-and-shape (2027-01-01)

These replace the 35.15 review's routing of per-spec seeding, more Playwright workers and the CI coverage step to Story 35.16 (above): 35.16 assessed them and left them open. No story is assigned yet.

- A CI coverage step: `@vitest/coverage-v8` is not installed and 35.16 added no dependencies. One devDependency plus `npx vitest --run --coverage` in ci.yml (core's vitest config already names the v8 provider).
- More than one Playwright worker for the `@narrow` checks: `workers` is global, so the stateful serial flows of one project (branches, snapshots, merges into main) would run next to another project's route checks on the one shared archive, bringing back the order dependence 35.15 removed. The suite takes 3.6 min, inside the e2e step's 20 min.
- Per-spec seeding, one server per project: five server starts and seeds instead of one, to remove a dependence 35.15 already removed with run-unique names. Revisit if a spec needs an archive state others would disturb.
- Moving the remaining web tests onto `renderWithProviders`/`mockFetch` (about 150 files build their own QueryClient, about 110 stub fetch by hand, 60+ `vi.mock` the app's own `api/*`): file by file when a test is touched; a lint rule could later forbid `vi.mock('…/api/…')`.
- Typechecking test files: they are excluded from every package's `tsc`, so the 92 `as never` casts and hand-written shapes are never checked. A `tsconfig.test.json` per package would surface many errors at once; its own story.
- Templates for the next slowest files (blob-migration 9.4 s, branch-work, blob-audit, branch-merge, archive-history, workspaces): blob-audit keeps a blob store and outbox outside the repo, and branch-work, branch-merge and workspaces open branch worktrees whose links are absolute, so each needs its own copy rules (`copyTemplate`'s `fix` and its leftover-path check help).

## Deferred from: code review of 35-16-test-speed-and-shape (2027-01-01)

- The full Vitest wall time did not go down (282 s before, 292 s after, under different machine load): with `--maxWorkers=2` it is set by per-file start-up across about 500 files (Vitest's breakdown: tests 65 %, import 19 %, jsdom environment 12 %), not by the git fixtures 35.16 sped up (those files went 78.6 s → 46.6 s). The levers change how every web test runs: a cheaper web environment (`happy-dom`, a new dependency), `isolate: false` for the web project (module state shared between files), or fewer, larger web test files. Needs the owner's call and its own story.
- The client/server contract tests (`packages/server/src/contract/web-client.contract.test.ts`) run in local mode only. Shapes that change with auth on (health and settings auth fields, `branches[].yours`, `decided_by`, 401/403 problem details, the session cookie and CSRF header) and upload clients (FormData bodies; the bridge now refuses them instead of dropping them) are not covered. Needs an auth-mode app with a session carried by the bridge.
- `mockFetch`'s `reply<T>` checks the body only when the author writes `<T>`; a handler map typed by route (e.g. `RouteMap['GET /api/settings/mcp']`) would enforce it. Only worth doing together with typechecking test files (above), since test files are not typechecked today. Likewise the contract tests' field tables are hand-written from the web types rather than derived from them.

## Deferred from: code review of 37-1-uploads-answer-from-local-outbox (2027-01-02)

- Orphan multipart parts: a shutdown in the middle of a large S3 upload with the network down can leave parts in the bucket when `AbortMultipartUpload` can't reach R2 within the 2 s settle window. Nothing records the upload id for a cleanup on the next start. The usual fix is a bucket lifecycle rule ("abort incomplete multipart uploads after N days"); document it in `docs/operating/blob-store.md` and the R2 setup steps, or record upload ids in the meta file and abort them at start.
- Local disk failures while sending (`ENOSPC`/`EDQUOT` in `os.tmpdir()` for the S3 driver's small-put scratch copy, up to ~1 GiB at concurrency 16) count as failed sends, so a full `/tmp` makes blobs "stuck: failed 10 times" with advice to fix keys or the bucket policy. Classify local filesystem codes in `recordFailure` as "this server's disk" (no attempt counted, a clear status line), or stream small puts without a scratch file.
- The shutdown bound is exactly the server's 12 s (`stopWaitMs` 5 s + abort settle 2 s + close wait 5 s). Background cache fills and derived uploads take no `AbortSignal`, so a hung one uses the last 5 s; the process still exits (index.ts times out), but "aborts in-flight sends" covers blob sends only.
- AC 10 renders 420×320 PNGs (~0.5 MB); real 2–12 MP camera JPEGs cost more to thumbnail. Add a few full-size JPEGs to the slow-remote thumbnail test (it would also exercise EXIF on real files).
- The "status equals a scan of the outbox folder" test is one fixed sequence; the test plan asked for random queue/promote/park/delete sequences (a seeded property test).
- Untested branches: `attach_to_entity` on a queued blob (AC 3; `create_attachment` and bulk approve are covered), and the abort path of the real S3 driver (AC 8; needs the MinIO container the S3 tests use when available).
- The 507 "disk full" log is throttled to once a minute by a module-level timestamp; there is no test for the throttle.
- Stuck-list names come from a git-history lookup plus an index query per stuck file (at most 50) on `GET /api/blob_queue?names=1`; the owner has yet to confirm this optional parameter (AC 14 said "route unchanged"). It now applies the `canReadAttachment` hook and falls back to the file name when the index can't answer.

## Deferred from: code review of 36-1-branch-status-map-banner-count-changemark-and-preference (2027-01-02)

- Local-mode `preferences.json` (`packages/core/src/auth/preferences.ts`) does a read-modify-write with no cross-process lock; two server processes on one state folder could drop a key. Single-process writes are synchronous; revisit if more than one process may write the state folder.
- auth.db migration 4 (`user_preferences`) makes an older image refuse the newer schema on the same state volume (dev → latest rollback on Unraid). Name it in the release notes of the version that ships Story 36.1.
- The branch status map (`DiffSummary.status`) is sent whole on every first page and on every throttled refresh; no cap, no ETag / conditional request. A branch of tens of thousands of records gives multi-MB answers. Needs a payload cap or a status-only endpoint with conditional GET.
- A failed status read (`branch/branch-status.tsx`, `retry: false`) hides the banner count and the markers with no message and no retry until the next live event, Update from main or remount. Needs error wording (and maybe a retry) decided with the owner.
- `routes/preferences.ts` captures `LocalPreferencesFile(ctx.dataRepoRoot)` on first use; a data repo changed at run time without a restart keeps writing to the old state folder.
- Icon-only `ChangeMark`: the tooltip (the phrase) can't be reached by keyboard and needs a long press on touch. Story 36.2 places icon-only marks on screens and should make the phrase reachable (focusable wrapper or visible text at 360 px).
- Display preferences changed on another device appear only after the next load (sign-in or reload): no refetch on focus and no live event. Cross-device live sync needs a live `preferences` event or a focus refetch.
- An empty `kinds` list (MCP `kinds: []`) means "everything", like `types` today. Whether an empty filter should mean "nothing" or be refused is an API decision for both.


## Deferred from: code review of 33-0-rename-to-otlet (2027-01-02)

- The Settings panel's MCP snippet uses the label `otlet`, so a client relabelled (or added again next to an existing `ancestry` entry) gets tools named `mcp__otlet__*`; saved permission allowlists and skills keyed on `mcp__ancestry__*` stop matching, and a second entry duplicates every tool. Explained on `docs/operating/moving-to-otlet.md` (MCP clients); a hint in the panel itself ("already added as `ancestry`? keep that label") would need a UI story.
- The env fallback copies every `ANCESTRY_<X>` to `OTLET_<X>` with a warning, including variables the app never read (a shell's unrelated `ANCESTRY_*`). Noise only, and the fallback is removed with task 12 of 33.0; an allowlist built from the names in cee4ac1^ would risk dropping a real one.
- The old-names guard (`scripts/repo/old-names.test.ts`) allowlists whole files (`ci.yml`, `docker-compose.yml`, `smoke.sh`, `run.sh`, `.gitignore`, `backup-appdata.sh`), so a new old-name line in them goes unnoticed. Line-level allowlists (or a per-file list of expected names) would close it; revisit when the fallbacks are removed (33.0 task 12), when most of these entries go anyway.
- The state-folder rename's "older version still running" check uses the pid (and Linux start time) from the old `server.lock`, which only works in the same pid namespace: an old server in another container is not seen. Documented (stop the old container first). A fix would record the hostname or container id in the lock and treat a foreign holder as unknown (refuse unless the lock is old); it touches the server lock format, so it belongs with a lock change, not the rename.

## Deferred from: code review of 36-2-markers-in-place (2027-01-02)

- **Owner decision**: the approved `Record` mockup's banner sentence "Anna Keller was changed on this branch: 2 fields" is not built (it needs a per-record diff read, e.g. a field count from the compare endpoint). Build it in 36.3 or later, or accept dropping it.
- Event (`E-`) and attachment (`AT-`) changes don't roll up to their person or source: the status map is keyed by file, so a branch that changed a marriage or a transcript shows nothing on the person / source (tree card, header, rows, banner). Needs a parent map on the server.
- An attachment search hit is marked for the attachment (AT-) but opens its parent, whose page may show no marker. Goes with the roll-up above.
- Printed pages: the visually hidden " on this branch" and the chip grounds don't print, so a printed chip reads as a bare "New" / "Changed". No print styles in the app yet.
- Tree at 40 % zoom: the 2 px dashed outline draws at 0.8 px and blurs into a line, so only colour separates new from changed. Needs a zoom-aware outline (thicker dash or a corner glyph below a zoom threshold); design decision.
- Folder rows (albums, collections) don't count new or changed children ("· 2 new" in the UX spec): 36.3's library rows.
- Markers go stale after your own direct write while live updates are down: the status map refreshes on live `changed` events, focus after 30 s, or Update from main. Invalidating `['branch-changes', branch]` from write mutations is a cross-cutting change.
- The phrase can change after first paint ("on this branch" → "on this hypothesis") while the branch list loads, for a hypothesis or workspace whose name lacks the prefix; screen-reader labels change with it. Needs the branch kind in the status answer or a loading hold.
- Epic 36 text vs Story 36.2: table lists put the chip after the name (epic: first in a status area) and ⌘K marks are icon-only at every width (epic: chip, icon-only below 600 px). Written reasons are in the story; the owner confirms, then the epic text follows.
- Screens left unmarked with no written reason: `AttachmentSearchResultItem`, the tree's own search list (`TreeSearch`), family and relation panels on the person page, people lists on sources. One later story.

## Deferred from: code review of 36-3-changed-on-this-branch-views-and-deleted-records (2027-01-02)

- **Owner decision**: the approved `PhoneDeleted` mockup's "On main: born 1856, Bremen · 1 source · 2 relations" line is not on the deleted record page (it needs a main-side read per record type). Build it, or accept leaving it out.
- **Owner decision**: deleted people, albums and collections are reached only through History (the banner's and the tree strip's "deleted" links), not through a library's Changed view; the UX spec names deleted people in "the Changed view". A People (and Albums / Collections) Changed view is its own piece of work.
- **Owner decision** (carried from 36.2): the per-record banner sentence "was changed on this branch: 2 fields" still needs a per-record diff read.
- The ghost tile's name sits on a `--surface` pill, not the wall's gradient caption of the approved `Album` mockup (the gradient is unreadable over a faded tile in dark). Owner confirms the deviation.
- Deleted source rows, ghost tiles and "Other records deleted here" links have no `IdCopy`, like the library's own rows and tiles; decide for every library row at once (ui-rules §3.2).
- Screenshots of the Changed views and the deleted page are looked at by hand, not kept or asserted; no screenshot-assertion setup exists (a visual-regression story).
- With more than 200 deleted records of one library, the Changed view's filter judges only the 200 listed (and counts only those); a complete answer needs field filters on `/api/branches/changes`.
- Tree: pressing Back within the cards' 260 ms move animation after a re-centre can leave the view on the later person while the URL shows the earlier one (the router's transition for the push is held back by the animation and then folded into the Back). The URL sync effect keys on the rendered location; a fix (navigate with `flushSync`, or re-check the handled key after commit) changes the tree's URL model. Found while fixing the TreeExplorer test race.
- A deleted page opened from a Changed view makes its own two requests (the record and "Other records deleted here") instead of reusing the view's 200-item list. Info only.

## Deferred from: code review of 33-1-plugin-skeleton-mcp-core-skill (2027-01-02)

- Real `/plugin install` of the Otlet plugin not yet run end to end (the `${user_config.url}` / `${user_config.token}` substitution in an HTTP server's `url` and `headers` is documented by Claude Code but unexercised here). Owner to install once from `joezilla/otlet#dev` (or `/plugin marketplace add ./`, or `claude --plugin-dir ./plugins/otlet`), enter address and token, and check `/mcp` shows `plugin:otlet:otlet` connected. If `url` is not substituted, the wiring needs another design.
- Server tolerance for an address entered with a trailing slash or ending in `/mcp` (the plugin then calls `…//mcp` or `…/mcp/mcp` and gets 404). Documented in the plugin option, README and guide troubleshooting instead. A fix is either Fastify `ignoreTrailingSlash`/`ignoreDuplicateSlashes` (global: every route, re-check `auth/local-mode-routes.txt` and the route/permission pins) or an alias route `/mcp/mcp` (a new route to list in `permissions.ts` and the local-mode route list).

## Deferred from: code review of 33-2-records-skills (2027-01-02)

- **Staging accepts a DateValue without `surety` that apply refuses** (verified on a throwaway server): `update_source_metadata` `document_date` `{precision, value}` is staged, and the approval fails 400 ("must have required property 'surety'") after the researcher said yes. The operation's validator (core `validateDateValue`) treats `surety` as optional while `date-value.schema.json` requires it. Fix: reject at staging (or make apply fill nothing and the schema optional, a schema decision). The skills now always send `surety`. Check other DateValue inputs (`create_conclusion` `value`, `value_patch`) for the same gap.
- **A read tool for attachments**: no MCP tool returns an image or PDF, so photo backs and scans work only from files the researcher hands Claude. An attachment read tool (MCP image content, size-capped) would close this.
- **Large uploads over MCP**: `upload_attachment` carries base64 inside the call; an agent can emit tens of KB, not real scans. Options: an upload-from-URL or chunked tool, or a plugin helper that uploads a local path through the HTTP route with the plugin's token (touches the "never call the HTTP API" rule; owner decision). Also: `upload_attachment` is not idempotent (no `_request_id`; a retry stores a second file).
- **Re-runs that should answer `unchanged` or `already_proposed`** (verified): an identical `update_source_metadata`, `update_attachment_transcription` or `update_photo` is staged again; two identical pending proposals are both staged; `people_add` of a person already tagged adds a second face when applied; `create_album` with an existing title creates a second album (no `exists`). The server instructions' "All of them are safe to re-run" is too broad until then.
- **A place on vital facts over MCP**: `born`/`baptized`/`married`/`died`/`buried` take only a DateValue; a place in it and `value_patch` are refused. The skills put the place in the evidence and ask the researcher to set it in the app.
- **New ids in create answers**: `create_person`, `create_photo` (answers the album as `target_entity`) and `create_album` don't return the new id; `create_collection` does. Returning it would spare the search after approval.
- **`ancestry_source_id` is not searchable**: `create_source` writes `ancestry_source_id`, but `query` filters only `ancestry_record_id` (a person's GEDCOM xref) and the index doesn't hold the source field, so an agent can't find an Ancestry record it filed before. Index it (and accept it in `query` or `search`). Path B prompt 3 (`docs/operating/path-b-operating-kit/path-b-prompts.md`) still uses `attach_to_entity` arguments the server refuses (`target_id`, `attachment_kind`); update it or mark it historical.
- **Plugin version bump**: the two records skills reach installed plugins only when the plugin version moves (CLAUDE.md Plugin rule); bump at the next release (3.0.1 or the next minor).

## Deferred from: code review of 33-3-tree-health-skills (2027-01-02)

- **A person merge**: Otlet has no tool (MCP or app) that merges two person records. The `tree-maintenance` skill marks likely duplicates `candidate_same` with a `duplicate` to-do and, when asked, consolidates facts onto the record to keep; the other record stays. A merge story (relations, citations, photo tags and to-do refs moved, the old record kept as a redirect or removed) would close this.
- **`already_proposed` / `unchanged` for the record writes** (verified on a throwaway server): an identical `update_conclusion` or `create_source` (even with the same minted `source_id`) is staged again. Only collections and `create_artifact` have an `existing` check. Candidates: `update_conclusion`, `create_conclusion`, `create_source`, `create_evidence`, `attach_to_entity`, `delete_conclusion`, `mark_disambiguation_relation`, `update_person_relations`. Also: a pending `create_source` row has no `target_entity`, so `list_staged_writes { target_entity: <source> }` can't find it. The skills check `list_staged_writes` before each write meanwhile.
- **Workspace users over MCP**: for a workspace user's token the server stages record writes on main but refuses to-dos and approvals (403 `workspace_only`), so an agent learns it is in a workspace only halfway through. A server-side answer (a field in `list_branches` or `/api/health`, or staging a workspace user's main writes onto their workspace) would let it choose the branch before the first write. The skills check `list_branches` and ask meanwhile.
- **Retire the owner's personal person-review skill** (outside the repo) once `/otlet:person-review` covers it: Story 33.5, with the owner's OK. The plugin README and guide warn that a same-named skill may trigger alongside.

## Deferred from: code review of 33-4-desktop-and-claude-ai (2027-01-02)

- **Retry Claude Desktop's *Connect* against the new server** (owner): the OAuth probes, `/authorize`, `/token` and `/register` now answer a JSON 404 in every mode, and the MCP SDK's own client ends with "Otlet has no OAuth sign-in. Give the client your Otlet token instead: …". Desktop itself wasn't retried; record its exact error in the guide's troubleshooting row (claude-plugin.md 8) and the CHANGELOG entry.
- **claude.ai end to end** (owner, needs a public HTTPS address): the custom connector with an API-key token, the Caddy rule that forwards only `/mcp` and the OAuth probe paths, and the skills from the account's plugins page or the zips are all written from Anthropic's docs and not yet tried. Also re-check whether a single uploaded skill has limits of its own (the script applies the plugin limits, 5,000 files and 200 MB, to every zip).

## Deferred from: code review of 33-5-docs-wrap-up (2027-01-02)

- **MCP status for non-owners**: the plugin block on Personal tokens can't tell an editor or viewer whether MCP over HTTP is on, because `GET /api/settings/mcp` is owner-only; it says the owner switches it on. A read-only `mcp_http` flag in `/api/health` or the session would let the block say "MCP over HTTP is off; ask the owner".
