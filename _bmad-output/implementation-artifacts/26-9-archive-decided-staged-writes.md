# Story 26.9: Archive decided proposals out of `staging/`

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §7; architecture.md ADR-P2 ("Decided proposals leave staging/"). Prepares 26.7 stage D (the one-time archive commit). Before writing, every reader of staging files and of `staged_writes.file_path` was surveyed, along with read-only counts and timings on the real data repo. -->

## Story

As the owner,
I want `staging/` to hold only open proposals,
so that it stays small and fast to walk, while the full review history (decided rows, their reasoning and edits) stays available from git.

## Context

- **Today:** every AI proposal is a file `staging/<batch_id>/<request_id>.md` (`stagingFilePath`, `staging/types.ts:75`). A decision (approve, reject, bulk) **rewrites the file** with `status: approved|rejected`, `human_decision`, `human_reasoning`, `updated` and, for an edit-approve, the edited `payload`. The file then stays forever.
- **Real repo (read-only count, 2026-12-24):**
  - 36,493 staging files in 485 batch folders, 143 MB;
  - statuses: 36,259 approved, 233 rejected, **1 proposed**;
  - 13,112 commits; `git log --name-only -- staging/` takes 0.5 s;
  - reading every staging blob at HEAD with one `git cat-file --batch` takes 0.5 s;
  - **no staging file has ever been deleted** (`git log --diff-filter=D -- staging/` is empty).
- **The index** `staged_writes` (`index-db/schema.sql:122`) holds one row per proposal: request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path, surety. The review queue lists rows from the index only (`staging/list.ts`). `rebuild()` (`staging/rebuild.ts`) truncates the table and reloads it **from the files on disk**: after this story that would lose every decided row.
- **Code that reads a staging file through `row.file_path`.** Each would break, or give the wrong answer, once decided files are gone:
  - `loadStagingFile` (`staging/load-staging-file.ts`): used by core `approve`, `reject`, `bulkApprove` and `bulkReject`, and by server `approve.ts:395,429`, `bulk-approve.ts:181`, `update-staged-payload.ts:199` and `get-staged-write.ts:68`. Each **checks for a terminal status by reading the file**. With the file gone, an "already approved" 409 turns into a 404 or an ENOENT message.
  - `get_staged_write` (`server/src/routes/get-staged-write.ts`): feeds the review detail page (`web/.../StagedWriteProvenancePanel.tsx:114-123` shows the decision and the reasoning). For a decided proposal it must now read **from git**.
  - `findStagedPayloadInBatch` (`staging/find-staged.ts:105`): already filters `status = 'proposed'`. Unaffected.
  - Server `bulk-reject.ts:197,380` pre-scan: reads the files of the ids passed in. A decided id would log `bulk_reject_prescan_failed`; it should be skipped quietly.
  - The blob audit's `stagedReferences` (`attachments/audit.ts:122-146`): walks `staging/` and keeps only `proposed` create_attachment files. It gets **faster**; its result does not change.
- **Proposals not yet committed.** With `flushStrategy: 'batched'` (Story 7.2, `staging/batch-commit-buffer.ts`), proposals sit **untracked** in the working tree until their chunk is flushed. Agents may approve over MCP, including whole batches (owner, 2026-12-19). If a decision deletes a file git has never seen, `committablePaths` (`git/commit.ts:182`) drops it, the proposal **never appears in history**, and a rebuild cannot recover the decided row.
- **Commit messages today:**
  - single decision: `formatCommitMessage` (`git/commit.ts`), header `approved(<op>): apply …` or `rejected(<op>): reject …`, `request_id:` (the decision's own id), `batch_id:`, and a multi-line `reasoning: |` holding `staged_request_id: <id>; <human reasoning>`;
  - bulk chunk: `buildBulkChunkCommitMessage` (`staging/bulk-approve.ts:144`), header `approve(bulk-chunk)` or `reject(bulk-chunk)`, single-line `reasoning:`, and `staged_request_ids: a, b, …`.
  - Neither format records an edited payload. Parsing the decision out of the free-text reasoning is fragile.
- **Who calls `rebuild()`:**
  - backup import (`backup/import.ts:300`): the restored repo is a git bundle with **full history**, so history recovery works there;
  - `scripts/perf/prepare.ts:89`;
  - tests.
  - The server does not rebuild staging at startup.
- **`countAtRev`** (`backup/repo-facts.ts:29`) counts staging files at HEAD; after this story that means open proposals only. Import compares `manifest.staging_count` with that count, so both sides stay consistent. The new rebuild row count (open + decided) is reported separately.
- **`gitRevert`** has no production caller. Reverting a decision commit restores the file at its pre-decision content (`status: proposed`), so the proposal is open again; that matches today's behaviour.

## Scope

**In scope:**
- Decisions remove the staged file in the decision commit.
- Proposals are committed before they are decided.
- Structured decision trailers in commit messages.
- History-aware `rebuild()`.
- Terminal checks driven by the index row.
- `get_staged_write` reads decided proposals from git.
- A one-time `archiveDecidedStagingFiles` function plus a CLI, for 26.7 stage D.
- The rebuild-equality test.
- The measurement on a scratch clone of the real repo.
- SPEC.md and blob-storage-spec §7 notes.

**Out of scope:**
- Running stage D on the owner's repo (that is 26.7).
- ADR-P2's fallback (`staging-archive/*.jsonl`): only if the measured budget fails, and then only with the owner's approval.
- Changes to the review UI beyond what the unchanged `get_staged_write` DTO already supports.
- Wiring `gitRevert` into the server.

## Acceptance Criteria

1. **A decision removes the file.**
   - `approve`, `reject`, `bulkApprove` and `bulkReject` delete `staging/<batch>/<req>.md` (via `tx.deleteFile`) **in the same commit** that records the decision. Approve's canonical writes land in that commit too.
   - The index row is updated to `approved` or `rejected` and **keeps its `file_path`** (the historical path).
   - An empty batch folder left behind is removed from disk. Git doesn't track folders, so this only matters for `readdir`.
   - After a decision, `git show HEAD --stat` lists the staging path as deleted. Nothing else in `staging/` changes.

2. **Proposals are committed before their decision.**
   - Under the repo write lock, a decision first checks which target staging files are not tracked at HEAD (`git ls-files`). It commits those first, in one commit: `stage(pre-decision): N proposal(s) committed before decision`, with `batch_id:` (or `(mixed)`) and `files: N`.
   - The server's `BatchCommitBuffer` drops those entries (a new `removePending(batchId, requestIds)`), so a later flush doesn't list them. A flush must also tolerate a path that has already been deleted, as it does today through `committablePaths`.
   - **Test:** stage with `flushStrategy: 'batched'`, approve before `end_batch`, delete the index, rebuild: the decided row comes back.

3. **Decision trailers.** Every decision commit carries machine-readable lines that the rebuild parses. The free-text reasoning is never parsed.
   - **Single decision:** `staged_decision: approve|reject` and `staged_request_id: <id>`. For an edit-approve, also `edited_payload: <JSON.stringify(payload)>`; JSON escapes newlines, so it stays on one line.
   - **Bulk chunk:** `staged_decision: approve|reject`. The existing `staged_request_ids:` line keeps listing only the ids this chunk actually decided.
   - Control characters in the reasoning are already stripped for bulk. The single-decision reasoning stays in its indented `reasoning: |` block, and a reasoning line can't forge a trailer: the parser reads trailers only **above** `reasoning:` (single) or by exact key (bulk). Write a test with a reasoning containing `\nstaged_decision: reject`.
   - `gitLog`'s existing parsing (`reasoning:` prefix) still works. Extend its tests.

4. **History-aware rebuild.** `rebuild(index, root)` builds rows from:
   - **(a) open files on disk**, as today (they win for their request_id); and
   - **(b) decided proposals recovered from history:**
     - run one `git log --diff-filter=D --no-renames --name-only --format=<sha + body marker> -- staging/` (newest first; the **newest** deletion of a path wins);
     - read every `<sha>^:<path>` blob through **one** `git cat-file --batch` process. Never one `git show` per file.
   - **The status of a recovered row:**
     - if the blob's frontmatter status is already terminal (files decided before this story; 26.7 stage D deletes them in one commit), use it;
     - otherwise use the deletion commit's `staged_decision` for that request_id;
     - for an edit-approve, `surety` comes from `edited_payload`.
   - A deletion with **no** decision for that id (a manual `git rm`, a cleanup) and a non-terminal blob is **skipped**, and reported in `skipped` with a reason. It never becomes a row.
   - A repo with no commits, or no `staging/` history, behaves as today.
   - Any git error **throws**. It is never read as "no history".
   - The rows are built before SQLite is touched, as today. `resyncStagedWriteRows` is unchanged for open files; a file that is missing **and** whose row is terminal is **not** deleted (only a missing file whose row is still `proposed` drops its row, as today).

5. **Required test (spec §7):**
   - In a fixture repo: proposals staged and committed, some approved (one with an edit), some rejected, a bulk approve and a bulk reject, and one batched proposal decided before its flush.
   - Snapshot `SELECT * FROM staged_writes ORDER BY request_id`.
   - Delete the index file, open a fresh one, `rebuild`.
   - The rows are **identical** (open and decided).
   - Run it in the flat and the bucketed layouts (26.6 helpers).

6. **Terminal checks come from the index row.**
   - `loadStagingFile` checks the row first. If the row's status is terminal it throws a typed `StagedWriteDecidedError` (exported) **before** touching disk.
   - Callers map it to the **same** responses as today's terminal check:
     - core approve and reject: `{ok:false, path:'/status', 'staging row is already approved; terminal'}`;
     - bulk: per-item `already_terminal` (or whatever status they use today);
     - `update_staged_payload`: 409 conflict, not 404. Server approve with `edit_payload`: the same 400 `/status … terminal` validation response as before (corrected in review: today's response was 400, not 409; kept unchanged).
   - A proposed row whose file is missing stays a 404 or validation error, as today.
   - Server bulk-reject's pre-scan skips ids whose row isn't `proposed`, without a warning.

7. **`get_staged_write` for a decided proposal.**
   - Same DTO as today. For a terminal row:
     - find the deletion commit with `git log -1 --diff-filter=D --no-renames --format=%H -- <file_path>`;
     - read `<sha>^:<file_path>`;
     - fill `status`, `human_decision`, `human_reasoning`, `updated` (the commit's author date) and `updated_by: {kind:'human'}` from the blob when it is already terminal, otherwise from the trailers. The reasoning is the trailer block's reasoning, without the `staged_request_id: …;` prefix. For an edit-approve, `payload` comes from `edited_payload`.
   - A terminal row with no deletion commit (the file is still on disk, i.e. not yet archived) is read from disk, as today.
   - Not found anywhere: 404 with a clear message.
   - The git work runs **outside** the repo write lock.
   - Measure one lookup on the scratch clone; it must be ≤ 1 s. If it isn't, add a small LRU or a `decided_commit` column, and say which in the Dev Agent Record.

8. **One-time archive for 26.7 stage D.**
   - `archiveDecidedStagingFiles({dataRepoRoot, index, identity?, dryRun?})` in core:
     - runs under the write lock;
     - requires a clean `staging/` (no untracked or modified files) and refuses otherwise;
     - finds every file at HEAD whose frontmatter status is terminal, then deletes them all in **one** commit: `archive(staging): N decided proposals moved to history` with `files: N`;
     - empties batch folders on disk;
     - leaves index rows untouched (their status is already terminal);
     - returns `{archived, kept_open, skipped:[{path, message}]}`. An unparseable file is **kept** and reported; never deleted.
   - CLI `scripts/staging/archive.ts` (`pnpm staging:archive [--dry-run] [--data <path>]`, wired like `backup:export`: a root script forwarding to `@ancestry-manager/scripts`): counts only, never names or ids.
   - **Exit check:** staged-writes rows are identical before and after a rebuild, and `countAtRev(HEAD).staging_count` equals the open rows.

9. **Measurement (spec §7, ADR-P2).**
   - On a **scratch clone** of the real data repo (never the owner's repo):
     - run the archive CLI;
     - delete the index;
     - time `rebuildIndex` + staging `rebuild`;
     - compare the rows with a pre-archive snapshot: they must be identical;
     - time one `get_staged_write` for a decided row.
   - Record the counts and timings in the Dev Agent Record.
   - **If the staging rebuild plus `rebuildIndex` exceeds the PRD budget (≤ 2 min, `prd.md:506`): stop**, report to the owner, and propose ADR-P2's fallback. Don't build it.
   - Delete the scratch clone afterwards.

10. **Docs.**
    - `packages/schema/spec/SPEC.md`: `staging/` holds open proposals only; decided proposals live in git history; the decision trailers.
    - `docs/design/blob-storage-spec.md` §7: an "As built" note.
    - ADR-P2: an "As built in 26.9" note.
    - The doc comments of `staging/index.ts`, `types.ts` and `rebuild.ts` are updated; the "terminal states are immutable" comment now says "and archived".

## Tasks / Subtasks

- [x] **T1 Decision trailers** (AC3)
  - [x] Extend `CommitMeta` with an optional `trailers?: Array<[key, value]>`, written above `reasoning:`, with values validated to a single line.
  - [x] `approve` and `reject` pass `staged_decision`, `staged_request_id` and, for an edit-approve, `edited_payload`.
  - [x] `buildBulkChunkCommitMessage` adds `staged_decision`.
  - [x] Add a parser `parseDecisionTrailers(message) → Map<requestId, {decision, editedPayload?, reasoning}>` with forgery tests.
- [x] **T2 Terminal checks from the row** (AC6)
  - [x] Add `StagedWriteDecidedError` in `load-staging-file.ts` and export it.
  - [x] Update core approve, reject, bulkApprove and bulkReject; server approve, update-staged-payload and the bulk-reject pre-scan.
  - [x] Tests: decided then edit gives 409; decided then approve gives the terminal error; the response bodies are unchanged.
- [x] **T3 Delete on decision** (AC1)
  - [x] Replace `tx.writeFile(updatedRaw)` with `tx.deleteFile(relativePath)` in the four core paths. Keep the row upsert with the terminal status.
  - [x] Remove empty batch folders after a successful commit.
  - [x] Confirm that a failed transaction restores the file (path snapshot) and test it.
  - [x] Bulk: `committablePaths` keeps the tracked deleted paths. Test.
- [x] **T4 Commit before deciding** (AC2)
  - [x] Add a shared helper `commitUntrackedProposals(root, relPaths)` under the lock, called by all four paths before their transaction.
  - [x] Add `BatchCommitBuffer.removePending`; the server calls it after core reports the pre-committed ids. A callback option or a returned list works; choose the simplest.
  - [x] Test with batched mode.
- [x] **T5 History-aware rebuild** (AC4, AC5)
  - [x] Add `decidedFromHistory(root)` in a new `staging/history.ts`: one `git log` plus one `cat-file --batch`, streaming and parsing.
  - [x] Merge it with the disk scan in `rebuild`; update the `resyncStagedWriteRows` missing-file rule.
  - [x] Write the equality test (flat and bucketed) and edge tests: restored-then-redecided (newest deletion wins), a manual `git rm` is skipped, no commits, a git error throws.
  - [x] Import report: `staging_rows` now includes decided rows. Make sure the import's checks don't compare it with `staging_count`.
- [x] **T6 `get_staged_write` from history** (AC7)
  - [x] Add a core helper `readDecidedStagedWrite(root, row)` returning frontmatter-shaped data; use it in the route.
  - [x] Tests: approved, edit-approved, rejected, bulk-approved, pre-archive (still on disk), missing.
- [x] **T7 Archive function + CLI** (AC8)
  - [x] Write `staging/archive.ts` and `scripts/staging/archive.ts`, plus the `package.json` script.
  - [x] Tests: dirty staging is refused; unparseable files are kept; rows are identical after a rebuild; `staging_count` equals the open rows; dry run changes nothing.
- [x] **T8 Measurement + docs** (AC9, AC10)
  - [x] Scratch-clone dry run: report counts and timings only.
  - [x] Update SPEC.md, spec §7, ADR-P2 and the comments.
  - [x] Run the full suite, typecheck and lint, then mutation-check the key guards: newest deletion wins, the manual-rm skip, the terminal-from-row check, the pre-decision commit, trailer forgery.

### Review Findings

Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 1 decision, 19 patches, 2 deferred, 9 dismissed.

- [x] [Review][Decision] Newest deletion without a decision hides an older decision — owner chose option 1 (2026-12-24): fall back to the newest deletion that recorded a decision; the row is kept and the fallback reported.
- [x] [Review][Patch] History falls back to the newest deletion of a path that recorded a decision (revert of a revert, manual `git rm` after a revert); the fallback is reported [packages/core/src/staging/history.ts:252]
- [x] [Review][Patch] Reasoning cut at the first blank line, and the `staged_request_id:` prefix not stripped for whitespace-only reasoning (git `-m` cleanup) — record the exact reasoning as a `reasoning_json` trailer (single and bulk); parser prefers it, block parser tolerates blank lines [packages/core/src/staging/history.ts:61]
- [x] [Review][Patch] Bulk reasoning flattened (control characters → spaces) in history — covered by the `reasoning_json` trailer [packages/core/src/staging/bulk-approve.ts:157]
- [x] [Review][Patch] Failed git commit leaves the row decided, so every retry says "already decided" (terminal check now reads the row) — approve/reject restore the original row when the transaction fails [packages/core/src/staging/approve.ts:198]
- [x] [Review][Patch] Crash between the index update and the commit: the uncommitted staging deletion is never recovered (startup recovery ignores `D`) — recovery restores tracked-deleted staging files from HEAD and resyncs their rows [packages/server/src/recovery.ts:57]
- [x] [Review][Patch] Bulk failure with a failed rollback drops a still-committed open proposal from the index — resync keeps a missing file's row as `proposed` when the path is still at HEAD [packages/core/src/staging/rebuild.ts:184]
- [x] [Review][Patch] Bulk pre-decision commit covers only prefetched items — pass every chunk item's row path [packages/core/src/staging/bulk-approve.ts:376]
- [x] [Review][Patch] "No commits" check swallows real git errors (history and archive; archive also wraps `ls-tree`) — distinguish an unborn HEAD from a git failure; throw otherwise [packages/core/src/staging/history.ts:206]
- [x] [Review][Patch] Archive deletes decided files the history reader never reads back (paths outside `staging/<batch>/<ULID>.md`); history ignores them silently — archive keeps and reports such files; history reports odd deleted staging paths in `skipped` [packages/core/src/staging/archive.ts:61]
- [x] [Review][Patch] Several decisions in one commit message (squash): first key wins — parse decision blocks (each `staged_decision` starts a record) [packages/core/src/staging/history.ts:81]
- [x] [Review][Patch] Shallow clone silently loses decided rows — history refuses a shallow repository with a clear message [packages/core/src/staging/history.ts:236]
- [x] [Review][Patch] Path-limited log may simplify merges, and ordering relies on commit dates — add `--full-history --topo-order` [packages/core/src/staging/history.ts:240]
- [x] [Review][Patch] Long commit messages (`edited_payload`) can exceed the per-argument limit (E2BIG on Linux) — `gitCommit` passes the message with `-F <file>` [packages/core/src/git/commit.ts:142]
- [x] [Review][Patch] `git status -z` rename entries carry an extra path field that is misread — skip it [packages/core/src/staging/decide-helpers.ts:30]
- [x] [Review][Patch] `readStagedWriteAnyStatus` reads any path and returns unvalidated frontmatter — apply the staging-path guard and shape validation to the disk branch [packages/core/src/staging/history.ts:260]
- [x] [Review][Patch] `catFileBatch` concatenates all output (2× memory) — parse incrementally as data arrives [packages/core/src/staging/history.ts:120]
- [x] [Review][Patch] Archive CLI can run beside a live server (lock is per process), and a commit that landed before an error is "restored" — CLI refuses while the server lock is held; archive checks HEAD moved before restoring [packages/core/src/staging/archive.ts:85]
- [x] [Review][Patch] Bulk `decided_at` computed after the transaction — compute once per chunk before it [packages/core/src/staging/bulk-approve.ts:503]
- [x] [Review][Patch] AC6 text says 409 for server approve with `edit_payload`; today's (and kept) response is 400 — correct the AC text and list it as a deviation [_bmad-output/implementation-artifacts/26-9-archive-decided-staged-writes.md]
- [x] [Review][Patch] Test gaps: `gitLog` with trailers; bulk-reject pre-scan logs no warning for a decided id; a decision commit touches no other staging path; AC5 with an on-disk index file deleted; bulk-approved detail over HTTP; a git failure inside a valid repo throws [packages/core/src/staging/archive-history.test.ts]
- [x] [Review][Defer] Detail route after a manual `git revert` without a resync shows the file's `proposed` status beside a terminal row [packages/server/src/routes/get-staged-write.ts:140] — deferred, `gitRevert` is not wired (FR55)
- [x] [Review][Defer] Data repo nested inside another git work tree: porcelain/log paths are relative to the outer top level [packages/core/src/staging/decide-helpers.ts:30] — deferred, data repos are standalone today

## Dev Notes

### Guardrails

- **Never parse free-text reasoning** for the status. Trailers only.
- **Reading history:** one `git log` and one `cat-file --batch`. Never spawn git once per file: 36k files would take minutes, the very problem 25.2 fixed (`rebuild.ts` comment on `resyncStagedWriteRows`).
- **`staging/` is not bucketed** (ADR-P2, 26.6). Don't use the entity resolver for staging paths; `stagingFilePath` stays the only builder.
- **Every decision path takes the repo write lock** (25.2). The pre-decision commit runs inside the same lock, before the transaction.
- **Bulk idempotency:** a cached bulk result replays without touching files. A replayed single approval returns its stored result **before** any terminal check (approve.ts:106-124 order). Keep that order.
- **Data privacy:** the dry run reports counts and timings only. No names, ids or reasoning text in logs or reports.
- **Never touch the owner's real data repo.** Use scratch clones only, deleted afterwards.
- **Coding rules:** `exactOptionalPropertyTypes`; no `console.log` (scripts use the existing CLI output helpers); synthetic test data; real git in tests.

### Current state (from the survey)

- `approve.ts:150-204`: builds `updatedFrontmatter` and `serializeStagingFile`, then calls `tx.writeFile(loaded.relativePath, updatedRaw)` and `tx.upsertStagedWrite({…status:'approved', file_path, surety: extractSuretyFromPayload(payload)})`. The edit-approve surety comes from the **edited** payload: the rebuild needs `edited_payload` to reproduce it.
- `reject.ts:108-150`: the same pattern, with `status:'rejected'`.
- `bulk-approve.ts` and `bulk-reject.ts`: chunks of `BULK_CHUNK_SIZE` run in `withTransaction` (skipGitCommit); then `committablePaths`, `gitAdd` and one commit with `buildBulkChunkCommitMessage`. On failure, recovery resyncs via `resyncStagedWriteRows(chunkPaths.filter(staging/))`. That resync must not drop terminal rows whose files are now gone (AC4).
- `rebuild.ts`: walks `staging/<batch>/*.md` on disk, validates with `validateStagedWriteFrontmatter`, truncates the table and inserts. `resyncStagedWriteRows` deletes the row when the file is missing (25.2 review).
- `with-transaction.ts:317`: `deleteFile` queues a deletion; the rollback snapshot covers written paths. Verify that it covers deleted ones too.
- `recovery.ts:57-70`: startup recovery ignores `D` entries under `staging/`. A decision deletion is committed in the same transaction, so recovery is unaffected; leave it as is.
- `backup/repo-facts.ts:29`: `staging_count` counts files at HEAD (open only after this story); `import.ts:291-315` checks it against the manifest.

### Previous story intelligence (26.6, 26.8, 25.2)

- **26.6:**
  - Cover both layouts in tests (`reshard-for-tests.ts`).
  - Rebuild warnings are non-fatal and carry repo-relative paths.
  - Mutation checks must really change behaviour: M4 at first changed nothing. Rebuild core with `npx tsc -b --force` after restoring a mutated file.
- **26.8:** import proves counts against the manifest. Keep `staging_count` (files at HEAD) and the rebuilt row count as separate facts.
- **25.2:** never `git add -A` (other batches' untracked files). Stage exactly the paths a chunk wrote. Expensive preparation runs outside the lock.

### References

- `docs/design/blob-storage-spec.md` §7 (contract), §8 stage D (the 26.7 entry and exit checks that use AC8).
- `_bmad-output/planning-artifacts/architecture.md` ADR-P2 (decision, budget, fallback).
- `_bmad-output/planning-artifacts/prd.md:506` (index rebuild ≤ 2 min at 5k entities).
- `_bmad-output/planning-artifacts/epics.md` Story 26.9.

### Owner answers (2026-12-24): all three defaults accepted — decision trailers in the commit; uncommitted proposals are committed automatically before a decision; the archive CLI ships in 26.9.

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Where does the decision live once the file is gone?** **(A) Structured trailers in the decision commit (`staged_decision`, `staged_request_id`, `edited_payload`)**, or (B) ADR-P2's fallback, per-batch archive files now.
2. **A decision on a proposal that isn't committed yet:** **(A) commit it first, automatically, in a `stage(pre-decision)` commit**, or (B) refuse with 409 until the batch is ended.
3. **Archive CLI:** **(A) ship `pnpm staging:archive` in 26.9 and test it; 26.7 stage D only calls it**, or (B) leave it all to 26.7.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `git ls-files` has no `--pathspec-from-file`: the pre-decision check uses `git status --porcelain -z -- <paths>` in slices of 100.
- JS regex `.` does not match U+2028: the trailer parser uses `[^\n]*`, and `encodeTrailerJson` also escapes U+2028/U+2029 and DEL.
- `rebuild()` now reads git history, so it throws outside a git repo; `rebuild.test.ts` now runs `gitInit`.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- **Owner decisions implemented:** decision trailers in the commit (1A); unrecorded proposals committed automatically before a decision (2A); the archive CLI ships here (3A).
- **Decisions delete the file** (`tx.deleteFile`) in approve, reject, bulkApprove and bulkReject. The row keeps `file_path`; empty batch folders are removed after the commit. A failed transaction restores the file (snapshot covers deletes; tested).
- **Trailers:** `CommitMeta.trailers` (keys `[a-z_]+`, single-line values, written above `reasoning:`). Single decisions add `staged_decision`, `staged_request_id`, `decided_at` and `edited_payload` (edit-approve); bulk chunks add `staged_decision` and `decided_at`. **Addition beyond the story:** `decided_at` makes the recovered `updated` exact (the commit date would differ). `parseDecisionTrailers` reads keys only at line start, outside the indented reasoning block, first occurrence wins; the bulk reasoning stays control-char-stripped. Forgery tests for both formats.
- **History reader** (`staging/history.ts`): one `git log --diff-filter=D --name-only -- staging/` plus one `git cat-file --batch` for every commit and `<sha>^:<path>` blob. Newest deletion wins; disk wins over history; a deletion with no decision is skipped and reported (`historySkipped`, a warning in backup import). `readDecidedStagedWrite` and `readStagedWriteAnyStatus` (disk, else history) serve the detail route.
- **Terminal checks:** `loadStagingFile` throws `StagedWriteDecidedError` from the row. Core approve/reject map it to the old `/status … terminal` error; server approve with `edit_payload` gives the same 400 as before; `update_staged_payload` gives the same 409; the bulk-reject pre-scan skips non-proposed rows.
- **Pre-decision commit** (`commitUntrackedProposals`), under the lock, before the transaction (single and per bulk chunk). **Deviation:** no `BatchCommitBuffer.removePending`; instead `flushBatchCommits` adds only what git can still add and commits (and names in its message) only the entries it actually records. Simpler, and it also covers any other path that commits a pending file.
- **`resyncStagedWriteRows`:** a missing file drops its row only when the row is still `proposed`. In the "rollback itself failed" recovery case, a deleted file that could not be restored now has no row (index and disk still agree; test updated).
- **Archive:** `archiveDecidedStagingFiles({dataRepoRoot, identity?, dryRun?})`. **Deviation:** no `index` parameter (unused); the CLI takes `--repo` like the backup CLIs (not `--data`). Refuses a dirty `staging/`, keeps unreadable files, one commit, puts files back if the commit fails. `pnpm staging:archive --repo <path> [--dry-run]` prints counts only (tested: no names, ids or reasoning).
- **A reader the survey missed:** `scripts/path-b-verify.ts` (the acceptance check) read approved rows' files; it now uses `readStagedWriteAnyStatus`.
- **Measurement (scratch clone of the real repo, deleted afterwards):** 36,493 proposals (36,259 approved, 233 rejected, 1 open). Staging rebuild before the archive 3.6 s. Archive 36,492 files in one commit, 21 s. Then `rebuildIndex` 7.0 s (14,139 entities, 0 errors) + staging rebuild 6.5 s = **13.5 s** (budget 2 min); 36,492 rows from history, **rows identical**, 0 skipped; `staging_count` at HEAD = 1. Detail lookups of decided rows 0.02–0.05 s (≤ 1 s; no cache or column needed). Real server on the archived clone: `get_staged_write` 200 for approved, rejected and open rows with decision and reasoning; the approved list total is unchanged; no error lines in the log.
- **Checks:** full suite 382 files passed / 2 skipped; 3,241 tests passed / 33 skipped (plus 1 test added after it, 19/19 in its file). Typecheck clean. Lint: only older findings in touched files (`bulk-approve.test.ts:100`, `approve.edit.test.ts:4`, server `bulk-reject.ts:34`, `path-b-verify.ts:69`). Mutations M1–M12 (newest deletion wins, no-decision skip, terminal-from-row, pre-decision commit, bulk reasoning stripping, resync rule, disk wins, edited payload, flush filter, dirty refusal, delete on decision, reasoning block): **12 of 12 caught**.

- **Code review (2026-12-24):** 3 reviewers; 1 decision (owner chose 1: fall back to the newest deletion that recorded a decision), 20 patches applied, 2 deferred, 9 dismissed.
  - **Exact reasoning:** a `reasoning_json` trailer (single and bulk) carries the reasoning exactly; the parser prefers it. For older messages the block parser keeps blank lines and strips the `staged_request_id:` prefix even when git trimmed its space.
  - **Stuck after a failed commit:** approve and reject put the original row back when the transaction fails, so a retry works. **Interrupted decisions:** startup recovery restores committed staging files found deleted but uncommitted, and resyncs their rows (the proposal reopens). **Resync** keeps a missing file's row as `proposed` while the path is still committed at HEAD.
  - **History reader:** each `staged_decision` starts a record (squashed messages give every decision); newest deletion first with fallback to an older deletion that recorded a decision (`historyWarnings`, shown as import warnings); `--full-history --topo-order`; a shallow clone is refused; odd deleted `.md` paths under `staging/` are reported; `repoHasCommits` tells an unborn HEAD from a broken one (throws); `cat-file --batch` output is parsed as it arrives.
  - **Archive:** checks HEAD first, keeps and reports paths the history reader would not read back, does not undo a commit that landed; the CLI refuses while a live server holds the repo lock (dry run allowed) and labels its errors `[staging]`.
  - **Smaller:** commit messages go through `-F <file>` (`withCommitMessageFile`; no per-argument limit); the bulk pre-decision commit covers every chunk item; bulk `decided_at` is taken before the transaction; `git status -z` rename fields are parsed; `readStagedWriteAnyStatus` only reads staging paths and validates the file; the AC6 text corrected (server approve with `edit_payload` keeps today's 400).
  - **Checks:** full suite 382 files passed / 2 skipped; 3,260 tests passed / 33 skipped. Typecheck clean; lint only the older `context.ts:85,92`. Mutations R1–R17 on the fixes: 17 of 17 caught (R12 after adding a test with an existing non-staging file). Re-measured on a fresh scratch clone: archive 21.9 s, full rebuild 12.8 s, rows identical, 0 skipped; a decided detail lookup 0.18–0.26 s (the topological order walks the whole history; still ≤ 1 s).

### File List

- `packages/core/src/staging/history.ts` (new)
- `packages/core/src/staging/decide-helpers.ts` (new)
- `packages/core/src/staging/archive.ts` (new)
- `packages/core/src/staging/archive-history.test.ts` (new)
- `packages/core/src/staging/approve.ts`, `reject.ts`, `bulk-approve.ts`, `bulk-reject.ts`
- `packages/core/src/staging/load-staging-file.ts`, `rebuild.ts`, `flush-batch-commits.ts`, `index.ts`, `types.ts`
- `packages/core/src/staging/approve.test.ts`, `reject.test.ts`, `bulk-approve.test.ts`, `bulk-reject.test.ts`, `concurrency.test.ts`, `rebuild.test.ts`, `staging.integration.test.ts`
- `packages/core/src/git/commit.ts`, `packages/core/src/git/exec.ts`
- `packages/core/src/backup/import.ts`
- `packages/server/src/routes/get-staged-write.ts`, `update-staged-payload.ts`
- `packages/server/src/operations/approve.ts`, `bulk-reject.ts`
- `packages/server/src/operations/approve.edit.test.ts`
- `packages/server/src/routes/staging-archive-26-9.test.ts` (new)
- `scripts/staging/archive.ts` (new), `scripts/staging/archive.test.ts` (new)
- `scripts/path-b-verify.ts`, `scripts/package.json`, `package.json`
- `packages/schema/spec/SPEC.md`, `docs/design/blob-storage-spec.md`, `_bmad-output/planning-artifacts/architecture.md`

## Change Log

- 2026-12-24: Story created (bmad-create-story).
- 2026-12-24: Implemented (bmad-dev-story); owner chose the three defaults. Status: review.
- 2026-12-24: Code review — owner decision 1; 20 patches applied; 2 deferred. Status: done.
