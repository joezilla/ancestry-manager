# Story 35.11: Core git utilities

Status: done

<!-- Created 2027-01-01 by bmad-create-story in lane C (worktree ~/src/am-lane-c, branch lane/c from dev at 42247f4; other lanes work in parallel on server routes 35.10, web 35.13, deps 35.19). Conservative choices recorded instead of stopping to ask. Source: epics.md Story 35.11 ("One module for the git helpers repeated across packages/core/src/git/; merge.ts split; 'Review 29.x' comment archaeology removed repo-wide"; C-3, C-4); architecture-review-2027-01-01.md C-3, C-4 and the 35.11 row; deferred-work.md (35.6 review: pre-existing 100-character caps). Surveyed at 42247f4. -->

## Story

As the developer who maintains the branch and sync code,
I want the git helpers that are copied across `packages/core/src/git/` in one place, `merge.ts` split by job, and comments that say why instead of which review said so,
so that a fix to one helper fixes every caller, the merge code can be read a part at a time, and 35.17 (sync and index performance, next in this lane) builds on one set of primitives.

## Scope

**In:** two new leaf modules in `packages/core/src/git/` — `refs-util.ts` (git plumbing helpers and commit-message helpers) and `ref-names.ts` (branch-name and snapshot-slug rules) — and every copy in `git/` switched to them; `merge.ts` split into plan / ledger / message / apply files with the public API unchanged; the 100-character cap on *existing* branch names (deferred from the 35.6 review) lifted where the branch already exists; story/review markers stripped from comments in `packages/core/src` (non-test source), keeping the why.

**Out:** behaviour changes beyond the one in AC 6; `with-transaction.ts` `runTransaction` split (named in C-3's sentence but not in the epic's story line; a later story); 35.17's work (index-head on own commits, batched branch-list calls, bounded blob audit); `log.ts` `parseCommitMeta` and `staging/history.ts` streaming parsers (they parse other fields line by line with different block-end rules; switching them changes parsed output for edge messages); `staging/update-payload.ts` `oneLine` (keeps non-ASCII whitespace on purpose: different rule, not a git helper); the comment clean-up in `packages/server`, `packages/web` and `scripts` (see Dev Notes: lanes A and B edit those trees right now; a follow-up after they merge); new dependencies, routes, tools or settings.

## Evidence (verified against the code at 42247f4)

- **Work commits ahead (3 copies).** `branches.ts` `counts()` (`git log --format=%s main..b` + `countWorkSubjects`), `branch-open.ts` `changesAhead()` (the same call), `readBranchMeta()` (the same subject rule inline over its own log). Plus left/right counts twice: `sync.ts` private `aheadBehind(repo, local, remote)` (`rev-list --left-right --count`, parseInt) and `upstream.ts` exported `aheadBehind(repo, upstream)` (same call, strict parse, wraps errors in `UpstreamFetchError`).
- **rev-parse wrappers (3).** `sync.ts` `revParse` (exported via index; `--verify --quiet ref^{commit}`, any hash length), `diff.ts` `revParseCommit` (`--end-of-options`, 40-hex check), and `migrateDiscardedRefs`' raw `rev-parse <ref>`. branch-open, snapshots, branches and branch-context import `revParse` from `sync.ts`, which pulls the whole sync/index module graph into ref code.
- **Temp message files (5).** `commit.ts` `withCommitMessageFile` (0600, utf8, yields `['-F', file]`), `branch-open.ts` and `merge.ts` private `withMessageFile` (one with 0600, one without), `snapshots.ts` `createSnapshot` inline mkdtemp, `branches.ts` `discardBranch` inline mkdtemp. **Order matters in `discardBranch`:** the temp dir is made *before* `opts.forget(name)` (35.4 review: everything that can fail is tried before anything changes).
- **`oneLine` (3 copies, different rules).** `branch-open.ts` and `snapshots.ts`: `/\s+/g → ' '`; `branches.ts`: `/[\s\x00-\x1F\x7F]+/g → ' '` (also control characters). `provenanceLines` is written twice (`branch-open.ts` function, `snapshots.ts` `messageOf` inline), identical output. Indented block writers: `branch-open.ts` `block` and `snapshots.ts` strip trailing whitespace per line; `branches.ts` discard does not.
- **Indented `key: |` block parsers (4).** `branch-open.ts` `readBlock` (first `key: |`; `''` lines kept; `|| null`), `snapshots.ts` `parseBody` (same collection inside its loop; a later `reasoning: |` wins; `''` stays `''`), `branches.ts` `readDiscardMessage` (same, continues at the line after the block for `key: value` fields), `merge.ts` `parseMergeMessage` (every indented line after the header anywhere below it, empty lines only when an indented one follows). For messages the app writes (reasoning last, then at most a blank line and a `Via-Token:` trailer) all four give the same text.
- **`isAncestor` (2), `candidatePaths` (2).** `sync.ts` and `merge.ts` `merge-base --is-ancestor` → boolean; `diff.ts` and `merge.ts` identical `candidatePaths(type, id)` (flat + bucketed-v1).
- **Name rules copied into `sync-refs.ts`** "to dodge an import cycle" (`snapshots.ts` → `sync.ts` → `sync-refs.ts`): `SNAPSHOT_SLUG` (= `SNAPSHOT_SLUG_PATTERN`), `RESERVED_BRANCH` (= `branches.ts` `RESERVED` and branch-open's inline `/^(snap|discarded|merged)\//`), `acceptedBranchName` (= `validBranchName` without the git call).
- **`merge.ts` is 1,251 lines**: errors and reasoning checks, deltas/plan (~330 lines), ledger (`replayOf`), decisions/trailers/message file, `mergeBranch` (~190), `updateBranchFromMain` (~125), message parsing/`listMerges`, `undoMerge`. Only `core/src/index.ts` and `merge.test.ts` import `./merge.js`.
- **Comment archaeology.** 912 `Story NN.N` / `Review NN.N` markers in 192 files of `packages/core/src` (merge.ts 31, with-transaction.ts 29, branch-open.ts 28, upsert.ts 25, branches.ts 24 …); server 1,458, web 1,773, scripts 79.
- **Deferred (35.6 review):** `validBranchName` caps at 100 characters and refuses any Unicode whitespace; it gates *existing* branches in `diff.ts` `resolveDiffRef`/`resolveBranchTip`, `snapshots.ts` (`at`), `branches.ts` `listDiscardedBranches({tag})`, and `sync-refs.ts` `acceptedBranchName` (push). A branch over 100 characters made outside the app can be opened, merged and discarded (`isBranchNameShape`, 1024) but not diffed, snapshotted, looked up as discarded or pushed.

## Acceptance Criteria

1. **`git/refs-util.ts`** (imports only `exec.ts`, `canonical-store/paths.ts`, types and node): `revParse(repo, ref)` (unchanged behaviour), `revParseCommit(repo, rev)` (unchanged: `--end-of-options`, full 40-hex check), `isAncestor(repo, a, b)`, `leftRightCounts(repo, left, right)` (`rev-list --left-right --count left...right` → `{ ahead, behind }`, NaN when git's output can't be read; git errors propagate), `isWorkSubject(subject)` / `countWorkSubjects(subjects)` / `workCommitsAhead(repo, name)` (main..name, open/review/update subjects left out, 0 for main and on error), `candidatePaths(type, id)`, `withScratchMessage(fn)` / `withMessageFile(text, fn)` (private mkdtemp dir, file mode 0600 utf8, always removed; `withScratchMessage` creates the dir first and hands `write(text) → path`, so a caller can do work between the two), `oneLine(text)`, `indentBlock(text, { trimEnd })`, `provenanceLines(p)`, `readIndentedBlock(lines, at)` / `findIndentedBlock(lines, key)`, `readKeyLine(lines, key)`.
2. **Every copy switched:** sync.ts (`revParse` re-exported from refs-util; `isAncestor`; `aheadBehind` → `leftRightCounts`), upstream.ts (`aheadBehind` keeps its signature, errors and strict check, built on `leftRightCounts`), diff.ts (`revParseCommit` re-exported; `candidatePaths`), branches.ts (`counts` → `workCommitsAhead`; `countWorkSubjects` re-exported; discard uses `withScratchMessage` with the dir still made before `forget`; `oneLine`; `readIndentedBlock`), branch-open.ts (`changesAhead` → `workCommitsAhead`; `readBranchMeta` uses `isWorkSubject`; `withMessageFile`; `oneLine`/`indentBlock`/`provenanceLines`/`findIndentedBlock`/`readKeyLine`; `revParse` from refs-util), snapshots.ts (`withMessageFile`, `provenanceLines`, `oneLine`, `indentBlock`, `readIndentedBlock`, `revParse` from refs-util), merge (`isAncestor`, `candidatePaths`, `withMessageFile`, `findIndentedBlock`), commit.ts (`withCommitMessageFile` = thin wrapper over `withMessageFile`, same export), branch-context.ts (`revParse` from refs-util). The public exports of `git/index.ts` and `core/src/index.ts` are unchanged (names, signatures).
3. **`git/ref-names.ts`** (no imports from other git modules): `RESERVED_BRANCH_PREFIX` (`snap/`, `discarded/`, `merged/`), `SNAPSHOT_SLUG_PATTERN`, `BRANCH_NAME_MAX` (100, names the app *makes*), `BRANCH_NAME_INPUT_MAX` (1024), `isBranchNameShape`, `isNewBranchNameBasic` (the pure part of `validBranchName`). `branches.ts`, `branch-open.ts`, `snapshots.ts` and `sync-refs.ts` import them; the copies in `sync-refs.ts` and branch-open's inline reserved regex are gone; `branches.ts`/`snapshots.ts` re-export what they exported before.
4. **`merge.ts` split** into `merge-plan.ts` (deltas, plan, refs, `planMerge`, reasoning checks, `MergeError`), `merge-ledger.ts` (`replayOf`), `merge-message.ts` (`decisionTrailers`, `parseMergeMessage`, `listMerges`, subject prefixes), and `merge.ts` (apply: `mergeBranch`, `updateBranchFromMain`, `undoMerge`), which re-exports the public names so `./merge.js` imports keep working. No function body changes beyond the helper switches.
5. **Behaviour identical** except AC 6: lock order and 35.4 ordering (discard: temp dir before `forget`, tip read after; update/merge ledger replay), 35.6 redaction (`GitError`, no argv in messages), error codes and messages, commit/tag message bytes for app inputs. Proven by the existing git, branch, merge, sync, snapshot and server suites unchanged, plus unit tests for each new utility (temp repos and local bare remotes only).
6. **Existing branches over 100 characters (deferred 35.6):** `existingBranchName(name)` (= `isBranchNameShape`, pure) gates names that must already exist — `resolveDiffRef`/`resolveBranchTip`, snapshot `at`, `listDiscardedBranches({tag})` and the push filter in `sync-refs.ts` — so a long branch made outside the app can be diffed, snapshotted, found as discarded and pushed. Names the app creates (`createBranch`, `openBranch`) keep `validBranchName` (100, no whitespace, `check-ref-format`). Tests: a 150-character branch diffs and pushes; creating one is still refused.
7. **Comments:** story/review markers (`Story 29.6 —`, `Review 35.4 —`, `(review 29.10: …)`, `Story 26.9 review —`) are removed from comments in non-test source under `packages/core/src`; the sentence that explains behaviour stays, and references to spec sections, ADRs and finding ids (I-5, §9.5) stay. Test names and test comments are left alone.
8. **Verification:** `pnpm -s build`, `pnpm -s typecheck` exit 0, `pnpm lint` 0 errors, full vitest, full Playwright on `E2E_PORT=3994`. No new dependencies; `permissions.ts`, `local-mode-routes.txt` and the MCP tool pin unchanged.

## Tasks / Subtasks

- [x] T1 `ref-names.ts` + tests; branches/branch-open/snapshots/sync-refs switched (AC 3)
- [x] T2 `refs-util.ts` + tests (each helper; temp repos) (AC 1)
- [x] T3 switch the copies: sync, upstream, diff, branches, branch-open, snapshots, commit, branch-context (AC 2, 5)
- [x] T4 split `merge.ts` (AC 4)
- [x] T5 existing-branch rule + tests (AC 6)
- [x] T6 comment markers in core source (AC 7)
- [x] T7 verification (AC 8)
- [x] T8 dead code lane A left in `git/` (coordinator, 2027-01-01): `changesAhead`, `gitRevert`/`RevertRefusedError`, `gitResetHard`, `BRANCH_OPERATION` and their test-only uses removed (nothing else referenced them)

### Review Findings

Code review 2027-01-01 (Blind Hunter 11, Edge Case Hunter 6, Acceptance Auditor 8 → 18 after merging duplicates): 12 patch, 5 defer, 1 dismissed. Would-be decisions resolved by the review's priorities (behaviour identical except the 1,024-character change, which must not break anything downstream): the merge reasoning reader, `oneLine`, the branch-list counts and the sync counts were put back to their old behaviour; the 1,024 change was narrowed where a downstream path could fail (parts over 255 bytes; the refs backup to 255 bytes) and widened where it left tags behind (the tag bound); T8's removal was kept (coordinator request, no caller anywhere) and the planning docs that still name `gitRevert` were deferred.

- [x] [Review][Patch] Discarded and merged tags of branches over ~990 characters could not be looked up or diffed (the 1,024 bound was applied to the whole tag): `TAG_NAME_INPUT_MAX` (1,024 + 64), `isTagNameShape`, `existingDiscardedTagName`; `assertSafeRef` and `listDiscardedBranches({tag})` use them [packages/core/src/git/ref-names.ts, diff.ts:110, branches.ts:274]
- [x] [Review][Patch] The 1,024 change opened merge/update/plan and the refs made under a branch name (`merged/<name>/…`, a pushed copy) to names whose `/` parts exceed the 255-byte file-name limit: `existingBranchName` now also requires each part ≤ 255 UTF-8 bytes past 100 characters (names up to 100 keep the old rule); a long branch still plans (test). The merge lock is in-memory (keyed by path), so no ENAMETOOLONG there [packages/core/src/git/ref-names.ts]
- [x] [Review][Patch] The refs backup pushed every name git accepts, so a branch the remote refuses would count as `failed` on every run and keep the refs step backing off: `pushableBranchName` (≤ 255 bytes), longer names reported once as `conflicted`; `NAME_MESSAGE` no longer blames git for names git stored [packages/core/src/git/sync-refs.ts:93, :400]
- [x] [Review][Patch] `parseMergeMessage` read `reasoning:` with the shared block rule, changing `listMerges` text for existing merge commits with indented lines after a key line: the old reader restored in merge-message.ts (pinned by a test) [packages/core/src/git/merge-message.ts:75]
- [x] [Review][Patch] `oneLine` in branch-open and snapshots also folded control characters, so a retried open or review request after the upgrade could stop matching the commit it wrote: `oneLine(text, { controls })`, whitespace-only by default; the discard tag passes `controls: true` [packages/core/src/git/refs-util.ts, branches.ts:214, :218]
- [x] [Review][Patch] `leftRightCounts` NaN reached `SyncResult.ahead`/`behind` where sync used to fall back to 0 (and the Dev Notes said it still did): `countsOrZero` at the three sync call sites [packages/core/src/git/sync.ts:300, :327, :357]
- [x] [Review][Patch] `counts()` changed its error handling (a failing log no longer zeroed both counts) and refs-util hard-coded `'main'`: `countWorkCommitsAhead` (throws) used by the branch list, `workCommitsAhead` keeps its 0-on-error wrapper; `MAIN_BRANCH` now lives in ref-names.ts (branches.ts re-exports it) [packages/core/src/git/branches.ts:60, refs-util.ts]
- [x] [Review][Patch] refs-util.ts imported `SnapshotProvenance` from snapshots.ts (a type-level cycle, against its leaf contract): the type moved to refs-util.ts, snapshots.ts re-exports it; a test pins refs-util's imports [packages/core/src/git/refs-util.ts:7]
- [x] [Review][Patch] 32 story/review markers were left in core comments (`NN.N review:`, `(NN.N review)`, `Review fix:`, `Review of 29.3`, `Review fixes (26.4b)`): stripped in 18 files, the why kept; checked comment-only (transpiled output and directive comments identical); `comment-markers.test.ts` keeps it that way (runtime strings allow-listed) [packages/core/src]
- [x] [Review][Patch] `readBranchMeta` kept the work-subject rule inline: it uses `isWorkSubject` now, which became prefix-only (`countWorkSubjects` drops the empty log lines itself), so both count exactly as before [packages/core/src/git/branch-open.ts:358, refs-util.ts]
- [x] [Review][Patch] sync-refs.ts kept its own `merge-base --is-ancestor` copy: uses `isAncestor`. (`migrateDiscardedRefs`' raw `rev-parse <ref>` stays: `revParse` peels to the commit, which would change what is kept for a non-commit ref.) [packages/core/src/git/sync-refs.ts:448]
- [x] [Review][Patch] deferred-work.md called the 35.6 caps "resolved" although the MCP schemas still cap at 200/250 and snapshot `at` still refuses `@` and whitespace: the note now says exactly what changed [_bmad-output/implementation-artifacts/deferred-work.md]
- [x] [Review][Defer] MCP tool schemas cap branch/ref names at 200/250 while core takes 1,024 [packages/server/src/mcp-tools/register.ts:399] — deferred, server is lane A's (35.10) now
- [x] [Review][Defer] A packed-refs-only branch with a part over 255 bytes fails discard after `forget()` [packages/core/src/git/branches.ts discardBranch] — deferred, pre-existing
- [x] [Review][Defer] New branch names counted in UTF-16 units can exceed the 255-byte part limit (raw git error, not 400) [packages/core/src/git/ref-names.ts isNewBranchNameBasic] — deferred, pre-existing
- [x] [Review][Defer] `RESERVED_BRANCH_PREFIX` is case-sensitive; snapshot `at` keeps its own stricter rules [packages/core/src/git/ref-names.ts, snapshots.ts:103] — deferred, pre-existing
- [x] [Review][Defer] T8 removed `gitRevert` and friends; epics.md (Stories 1.3, 26.6) and the FR55 trace still name it [_bmad-output/planning-artifacts/epics.md] — deferred, planning docs
- Dismissed: `trailer` (merge messages) and `readKeyLine` read key lines differently (untrimmed, `''` vs trimmed, `null`): both keep the behaviour their callers had; no defect, only a hazard for a future dedupe.

## Dev Notes

### Current state and what changes

- `packages/core/src/git/` — 35 files, ~10.5k lines. `exec.ts` (35.6) owns `git`/`gitBytes`/`GitError`; every helper here goes through `git()`, so redaction is kept automatically. `refs-util.ts` must not import `sync.ts`, `branches.ts` or anything that imports them (the cycle the copies dodged).
- `revParse` stays exported from `sync.ts` (and `git/index.ts`) as a re-export: `server` imports it from `@ancestry-manager/core`.
- `upstream.ts` `aheadBehind(repo, upstream)` is public (index.ts); keep its signature and `UpstreamFetchError` wrapping.
- `sync.ts` `aheadBehind` used `Number.parseInt(..) ?? 0`: for git's real output (`"N\tM"`) the new helper gives the same numbers; the unreadable-output edge (never produced by git) maps to 0 in sync as before via `|| 0`-style guard.
- Temp message files: mode 0600 everywhere (branch-open and snapshots wrote 0644 under umask, inside a 0700 mkdtemp dir: not observable). The temp-dir prefix becomes `ancestry-msg-`; no test pins the prefixes.
- `oneLine`: one rule, the strictest (whitespace runs and ASCII control characters → one space). For branch-open/snapshots this adds control-character folding on `by`/provenance fields; those fields come from the server's principal and provenance (already free of control characters, schema/validation), so output is unchanged for app inputs. Recorded as a hardening, not a behaviour change.
- `indentBlock(text, { trimEnd: false })` keeps discard's lines exactly (trailing spaces kept in the tag message).
- `parseMergeMessage` → `findIndentedBlock`: same text for app-written messages (proved by existing merge tests + a unit test with a Via-Token trailer). A hand-edited merge message with indented lines *after* a non-indented line would no longer fold them into the reasoning (the old rule was the odd one out). Recorded.
- `snapshots.ts` `parseBody` keeps its loop (last `reasoning: |` wins, `''` stays `''`) by calling `readIndentedBlock(lines, i)`.

### Must preserve

- 35.4: discard order (message dir → `forget` → tip read → meta → tag → delete), update's commit-tree-then-ledger ordering and the replay rules in `replayOf`, `update-ref` with old values, refs never forced.
- 35.6: `GitError` messages without argv; `isBranchNameShape` semantics; `BRANCH_NAME_INPUT_MAX`.
- Lock names and order (`refs`, `review`, repo write lock).

### Comment clean-up scope (decision)

The epic says "repo-wide". Lanes A (server routes, 35.10) and B (web, 35.13) are editing `packages/server` and `packages/web` in parallel, and this lane must stay in `packages/core`. Stripping ~3,200 markers there now would collide with both. This story does `packages/core/src` (non-test source); server, web and scripts are a follow-up after lanes A/B land (added to deferred-work).

### Testing

- New: `refs-util.test.ts`, `ref-names.test.ts` (temp repos via `mkdtemp`, local bare remote for the push case; invented names only).
- Existing suites that prove behaviour: `git/*.test.ts` (branches, branch-open, branch-context, merge, merge-engine, diff, snapshots, sync, sync-refs, path-scoped, revert-layout), `transaction/*`, server branch/merge/snapshot/diff route tests, Playwright.
- Known flakes: blob-maintenance "the delete waits for an upload holding the gate"; TreeExplorer "re-centring … Back returns".

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.11, #Story 35.17]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md — C-3, C-4, 35.11 row]
- [Source: _bmad-output/implementation-artifacts/deferred-work.md — 35.6 review, 100-character caps]
- [Source: docs/design/git-refs-spec.md §9 (merge), §11 (open/review commits)]
- [Source: _bmad-output/implementation-artifacts/35-4-git-ref-and-ledger-races.md, 35-6-log-and-error-redaction.md]
- [Source: CLAUDE.md, _bmad-output/project-context.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (lane C, worktree ~/src/am-lane-c, branch lane/c from dev at 42247f4)

### Debug Log References

- The first git test run after the switch failed two tests that pinned the old 100-character rule (`diff.test.ts` `'x'.repeat(251)` refused, `sync-refs.test.ts` long branch not sent). That is AC 6's intended change: both tests updated (1025 characters is the refusal now; a 151-character branch is pushed; a new test sends nothing for `refs/heads/HEAD`, which git refuses).
- Comment pass checked mechanically: every changed file outside the refactored git files transpiles (TypeScript, comments removed) to byte-identical JS before and after, and `schema.sql` changed only in `--` comments.

### Completion Notes List

- **`git/refs-util.ts`** (leaf, imports only `exec.ts`, `canonical-store/paths.ts`, types): `revParse`, `revParseCommit`, `isAncestor`, `leftRightCounts`, `isWorkSubject`/`countWorkSubjects`/`workCommitsAhead`, `candidatePaths`, `withScratchMessage`/`withMessageFile`, `oneLine`, `indentBlock`, `provenanceLines`, `readIndentedBlock`/`findIndentedBlock`, `readKeyLine`.
- **`git/ref-names.ts`** (no git imports): `RESERVED_BRANCH_PREFIX`, `SNAPSHOT_SLUG_PATTERN`, `BRANCH_NAME_MAX`, `BRANCH_NAME_INPUT_MAX`, `isBranchNameShape`, `existingBranchName`, `isNewBranchNameBasic`.
- **Switched:** sync.ts (revParse re-exported, isAncestor, leftRightCounts), upstream.ts (`aheadBehind` keeps signature and `UpstreamFetchError`), diff.ts (revParseCommit re-exported, candidatePaths, existingBranchName), branches.ts (counts via workCommitsAhead, countWorkSubjects re-exported, discard via withScratchMessage with the folder still made before `forget`, oneLine, indentBlock `{ trimEnd: false }`, readIndentedBlock, ref-names), branch-open.ts (withMessageFile, oneLine/indentBlock/provenanceLines/findIndentedBlock/readKeyLine, revParse, reserved prefix), snapshots.ts (withMessageFile, provenanceLines, indentBlock, readIndentedBlock inside its loop, existingBranchName for `at`), sync-refs.ts (name rules from ref-names; its copies gone), commit.ts (`withCommitMessageFile` is a wrapper), branch-context.ts (revParse from refs-util), merge (isAncestor, candidatePaths, withMessageFile, findIndentedBlock). Public exports of `git/index.ts` / `core/src/index.ts` unchanged except the dead code removed (T8).
- **merge.ts split:** `merge-plan.ts` (384: MergeError, reasoning checks, deltas, plan, refs, `planMerge`), `merge-ledger.ts` (32: `replayOf`), `merge-message.ts` (159: prefixes, `decisionTrailers`, `parseMergeMessage`, `listMerges`), `merge.ts` (1,251 → ~600: merge, update, undo; re-exports the public names). Bodies moved verbatim (checked by a sorted-line diff) apart from the helper switches.
- **Behaviour:** identical for app inputs. Recorded edges: (a) `oneLine` in branch-open/snapshots now also folds ASCII control characters (the strictest of the three rules; server-supplied fields carry none); (b) `parseMergeMessage` reads the reasoning with the shared block rule (same text for every app-written message; a hand-edited message with indented lines after a non-indented one no longer folds them in); (c) message files are 0600 everywhere, temp prefix `ancestry-msg-`; (d) `leftRightCounts` gives NaN for output git never produces (sync used `?? 0`), (e) `branchStatus` `ahead` falls back to 0 on its own when only the log call fails (before: both counts 0); unreachable in practice.
- **AC 6 (intended change):** existing branches up to 1,024 characters can be diffed, snapshotted, found as discarded and pushed; creating keeps 100. `assertSafeRef` bound 250 → 1,024; `NAME_MESSAGE` reworded ("a branch whose name git does not accept was not sent; rename it").
- **AC 7:** 912 markers in 192 core files → 0 in comments of non-test source (~850 stripped by two scripted passes, ~45 rewritten by hand). Left on purpose: runtime strings (attachments migration reasoning/description, dual-write messages) and test names/comments. Server/web/scripts deferred (lanes A/B active) — deferred-work.md.
- **T8 (coordinator request from lane A):** removed `changesAhead` (branch-open), `gitRevert` + `RevertRefusedError` (log.ts), `gitResetHard` (commit.ts), `BRANCH_OPERATION` (branches.ts), their `git/index.ts` exports, `revert-layout.test.ts` and the two `index.test.ts` cases. No caller in core, server, web or scripts. `clearBatches`, `getAlbumRow`, `getPhotoRow`, `countOpenTodos`, `readLevel` not reintroduced.
- **Verification (final, after T8):** `pnpm -s build` 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); vitest 491 files passed / 2 skipped, 4,596 tests passed / 38 skipped, 0 failed (an earlier full run before T8 hit only the known blob-maintenance gate flake, green on rerun); Playwright on E2E_PORT=3994: 193 passed, 3 skipped.
- No server changes were needed (no signature changed). No new dependencies; permissions.ts, local-mode-routes.txt and the MCP pin untouched.
- **Code review (2027-01-01):** 12 patches applied (see Review Findings), 5 deferred, 1 dismissed. Behaviour back to identical where the refactor had drifted (merge reasoning reader, `oneLine` in branch-open/snapshots, branch-list counts, sync NaN counts); the 1,024 change narrowed where a downstream path could fail (`/` parts ≤ 255 bytes past 100 characters; push ≤ 255 bytes, longer reported once as a name to change) and widened for tags (`TAG_NAME_INPUT_MAX`). The 35.4 discard order (message folder → `forget` → tip read) is untouched. Remaining review markers stripped (comment-only, checked by transpiling). New exports from `git/` modules (not from `git/index.ts`): `MAIN_BRANCH`/`TAG_NAME_INPUT_MAX`/`PUSH_NAME_MAX_BYTES`/`isTagNameShape`/`existingDiscardedTagName`/`pushableBranchName` (ref-names), `countWorkCommitsAhead`/`countsOrZero`/`SnapshotProvenance` (refs-util).
- **Verification after review:** `pnpm -s build` 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings in scripts); vitest 491 files passed / 2 skipped, 4,606 tests passed / 38 skipped, 1 failed: the known blob-maintenance gate flake, 18/18 green rerun alone; Playwright on E2E_PORT=3994: 193 passed, 3 skipped.

### File List

New: `packages/core/src/git/refs-util.ts`, `refs-util.test.ts`, `ref-names.ts`, `ref-names.test.ts`, `merge-plan.ts`, `merge-ledger.ts`, `merge-message.ts`.
Deleted: `packages/core/src/git/revert-layout.test.ts`.
Modified (code): `packages/core/src/git/{merge,branches,branch-open,branch-context,snapshots,sync,sync-refs,upstream,diff,commit,log,index}.ts`, `git/{diff,sync-refs,index}.test.ts`, `staging/bulk-approve.test.ts` (comment).
Modified (comments only): 100 further files under `packages/core/src` (incl. `index-db/schema.sql`).
Docs: `_bmad-output/implementation-artifacts/deferred-work.md`, this story.
Code review: `packages/core/src/git/{ref-names,refs-util,branches,branch-open,snapshots,sync,sync-refs,diff,merge-message}.ts`, `git/{ref-names,refs-util,sync-refs,merge}.test.ts`, new `packages/core/src/comment-markers.test.ts`; comments only: `packages/core/src/{attachments/audit,attachments/content,auth/store,canonical-store/paths,canonical-store/read,config/app-settings,config/paths,config/settings,config/state-move,git/line-diff,git/prepare,git/upstream,index-db/rebuild,migrations/blob-migration,staging/decide-helpers,staging/history,transaction/with-transaction,util/map-limit}.ts`.

## Change Log

- 2027-01-01: story created (ready-for-dev).
- 2027-01-01: implemented (refs-util, ref-names, merge split, existing-branch rule, core comment pass, lane A dead code); status review.
- 2027-01-01: Code review: 12 patches applied, 5 deferred, 1 dismissed. Status → done.
