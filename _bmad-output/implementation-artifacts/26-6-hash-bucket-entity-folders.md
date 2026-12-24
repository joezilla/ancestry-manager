# Story 26.6: Hash-bucket entity folders and path resolver

Status: done

<!-- Created 2026-12-24 by bmad-create-story. Epic 26. Contract: docs/design/blob-storage-spec.md §6; architecture.md ADR-P2 (hash buckets). Prepares 26.7 stage C (the reshard commit) and keeps 26.8's countAtRev in step. No data moves in this story. A read-only survey of every entity-path reader and writer was done before writing. -->

## Story

As the owner,
I want one path resolver that knows both entity-folder layouts (flat today, 32 hash buckets after the reshard),
so that the repo stays browsable and fast as it grows, and moving the files in 26.7 is a single safe commit.

## Context

- **Today:** entity files live flat at `<type-dir>/<ID>.md`, across 11 types (`ENTITY_DIRECTORIES` in `core/src/canonical-store/paths.ts`). Folder sizes: `todos/` 5,014, `sources/` 3,223, `attachment-records/` 2,443, `people/` 2,295, `places/` 1,159. `staging/` is separate and is **not bucketed** (ADR-P2; 26.9 empties it).
- **Target (ADR-P2):** `<type-dir>/<c>/<ID>.md`, with `<c>` the last character of the ULID part, uppercase Crockford base32 (32 values, safe on case-insensitive disks).
- **Path logic is scattered.** `entityFilePath` is used by `withTransaction`, `readEntity`, `writeEntityFile`, quality `loadSource` and tree `loadPerson`. Other code bypasses it with its own flat `readdir`. After a reshard, that code would silently see **nothing**:
  - `rebuildIndex` (`index-db/rebuild.ts:49-84`): would index 0 entities with 0 errors;
  - GEDCOM 7 export (`gedcom/emitter-7.ts:354-378`);
  - the attachment audit (`attachments/audit.ts:82-100`): its records feed blob GC, so unseen records would make live blobs look unreferenced;
  - extraction resume (`server/src/attachments/extraction-resume.ts:55-90`);
  - the 2026-05-18 migration;
  - `countAtRev` (`backup/repo-facts.ts:25-43`), which counts `<dir>/<name>.md` at depth 1 only.
- **Backup import** checks that `countAtRev` matches `rebuildIndex.indexed` (`backup/import.ts:284-305`), so **the two counting rules must stay identical.** Comments in `backup/manifest.ts:28` and the 26.8 story wrongly say the count is recursive today.
- **`gitRevert`** (`git/log.ts:105-120`) has no production caller yet (FR55 is not wired). It runs `git revert --no-edit <sha>`.
- **No layout marker exists yet.** `.ancestry-manager-state/` is local and gitignored, so it can't record a layout that has to travel with clones and exports.
- **Hot read paths** (`readEntity`, quality and tree `stat`s for about 5.5k people and sources per recompute) must not double their syscalls after the reshard.

## Scope

**In scope:**
- The resolver.
- A tracked layout marker.
- Every reader and writer moved onto the resolver.
- One shared counting rule for `rebuildIndex`, `listEntityFiles` and `countAtRev`.
- Duplicate detection (the same id in both layouts).
- The `gitRevert` refusal.
- Tests running in both layouts.
- SPEC.md §2.

**Out of scope:**
- Moving any data. That is 26.7 stage C, which writes the marker in the same commit as the move.
- `staging/` (it stays flat).
- Per-entity history across layouts (`gitLog({path})` has no caller; noted for Epic 29).

## Acceptance Criteria

1. **The resolver** (`core/src/canonical-store/paths.ts`, the only path logic):
   - `bucketOf(id)`: the last character of the part after the first `-`, uppercased.
     - Must be a Crockford base32 character. Crockford's decoding aliases apply to non-ULID test ids (`I`/`L` → `1`, `O` → `0`).
     - Anything else (for example `U`, punctuation, or no `-`) throws `InvalidEntityIdError`.
     - Prefix-agnostic (handles `A-` and `AR-`).
   - `entityRelPath(type, id, layout)`: `'<dir>/<id>.md'` (flat) or `'<dir>/<c>/<id>.md'` (bucketed), POSIX separators.
   - `entityFilePath(root, type, id)`: the **write** path for the repo's current layout (synchronous; the layout is cached per root).
   - `resolveEntityPath(root, type, id)`: the path where the entity **exists**, or null.
     - Probes the current layout first, then the other one, so a resharded repo costs one probe on a hit.
     - Used by every reader that opens or stats an entity file.
   - `listEntityFiles(root, type)`: an async iterable of `{ id, absPath, relPath, layout }` for `<dir>/*.md` and `<dir>/<c>/*.md`.
     - `<c>` must be one Crockford character; anything deeper is ignored, so `people/notes/README.md` stays uncounted.
     - Where a bucketed file's bucket doesn't match `bucketOf(id)`, it is reported as misplaced.
   - `isEntityRelPath(relPath)`: the **one counting predicate**, a pure function over a POSIX rel path, used by `listEntityFiles` and `countAtRev`. It returns `{ type, id, layout }` or null.
   - `entityTypeFromPath` is rewritten on top of `isEntityRelPath`. It has no production caller.
2. **Layout marker:**
   - A tracked file at the data repo root, `.ancestry-layout.json`: `{ "entity_layout": "bucketed-v1", "since": "<ISO>" }`.
   - Absent means `flat`.
   - `repoLayout(root)` reads it once per root (cached); `refreshRepoLayout(root)` re-reads it (26.7 calls this after stage C).
   - `layoutAtRev(repo, rev)` reads it at a git revision (`git cat-file -p <rev>:.ancestry-layout.json`, absent means flat).
   - An unknown `entity_layout` value is an error at startup (never a silent guess).
   - The marker is written only by 26.7. This story adds `writeRepoLayout(root, layout)` for 26.7 and for tests, plus owner question 2.
3. **Writers:**
   - `writeEntityFile` and `withTransaction` write to `entityFilePath` (the current layout).
   - If the entity also exists in the other layout, the same transaction deletes that copy. Both paths go into the snapshot/rollback and commit paths, so an entity is never left in two places.
   - `deleteEntity` removes the file wherever it exists (both layouts if, by error, both exist).
   - Bucket folders are created on demand.
4. **Readers use the resolver:**
   - `readEntity` and the server's quality `loadSource` and tree `loadPerson` use `resolveEntityPath`. Their mtime caches key on the resolved path; ENOENT still means deleted.
   - These use `listEntityFiles`: `rebuildIndex`, GEDCOM export, the attachment audit, extraction resume and the 2026-05-18 migration (or it refuses a bucketed repo with a clear message; pick one and say which).
   - No production code outside `paths.ts` builds `<dir>/<id>.md` or `readdir`s an entity folder. A guard test enforces this, like the 26.4 `local_path` guard, with a reasoned allowlist.
5. **One counting rule:**
   - `countAtRev` counts `isEntityRelPath` matches in `git ls-tree -r` output, deduplicated by id per type.
   - `rebuildIndex` counts the same files.
   - Duplicates (the same id flat and bucketed) are reported:
     - `rebuildIndex` returns them as errors, indexes one copy (the current layout's) and says which;
     - `countAtRev` counts the id once.
   - Backup export and import stay consistent in both layouts.
   - The comments in `manifest.ts:28` and the 26.8 story are corrected.
6. **`gitRevert` refusal:**
   - When the repo is bucketed and the commit touches any **flat** entity path (`git diff-tree --no-commit-id -r --name-only -z [--root] <sha>`, matched with `isEntityRelPath(...).layout === 'flat'`), `gitRevert` throws `RevertAcrossReshardError`. The message names the commit and says why: it predates the reshard, and reverting it would recreate flat files.
   - Merge commits are refused with a clear message (no `-m` policy yet).
   - Reverts within one layout work as before.
7. **Tests in both layouts:**
   - Unit tests cover `bucketOf` (ULIDs, aliases, rejects), `entityRelPath`, `isEntityRelPath` (flat, bucketed, nested, wrong bucket, `staging/`), `resolveEntityPath` probe order and `listEntityFiles` (both layouts, misplaced, duplicates).
   - Writers: a write in a bucketed repo of an entity that is still flat moves it (one commit, both paths); deletes; rollback restores both.
   - `rebuildIndex`, `countAtRev`, backup export/import, GEDCOM export, attachment audit, extraction resume and quality/tree loads each run once with a flat repo and once with a bucketed one (the marker written, files placed bucketed). The counts must match.
   - `gitRevert`: refused across the reshard, allowed within a layout.
   - Existing tests that `readdir(<root>/people)` to find new ids switch to a helper (`listEntityFiles` or the index). Flat fixtures stay valid (flat is readable).
   - The guard test.
8. **SPEC.md §2** (`packages/schema/spec/SPEC.md:28-52`):
   - the layout section lists all 11 entity folders;
   - it states the bucket rule (`<dir>/<c>/<ID>.md`, `c` = last ULID character, uppercase Crockford), the marker file and its meaning, and that `staging/` is flat;
   - it says that external scripts must use the rule;
   - it fixes the wrong location of `.ancestry-manager.toml` (it lives in the app folder, not the data repo).
9. **No data moves:** a repo without the marker reads, writes and counts exactly as today. Writes stay flat, and the full suite passes unchanged apart from tests that hard-code a `readdir` of an entity folder (moved to the helper).
10. **Verification:**
    - full suite, typecheck, lint on changed files;
    - a real-data dry run on a **copy** of the owner's data repo in the scratchpad (never the real repo):
      1. run `rebuildIndex` and `countAtRev` flat;
      2. move the files into buckets in the copy with a throwaway script and write the marker;
      3. run `rebuildIndex` and `countAtRev` again: identical counts, no errors, timings reported;
      4. start the server against the bucketed copy and read a person, a source and an attachment.

## Tasks / Subtasks

- [x] T1 Resolver and marker (AC 1, 2): `paths.ts` (`bucketOf`, `entityRelPath`, `entityFilePath`, `resolveEntityPath`, `listEntityFiles`, `isEntityRelPath`), `layout.ts` (`repoLayout`, `refreshRepoLayout`, `layoutAtRev`, `writeRepoLayout`), exported `ULID_BODY_PATTERN` or a Crockford helper from `ids/`; unit tests.
- [x] T2 Writers (AC 3): `writeEntityFile`, `withTransaction` (write, delete, intended paths, snapshot); tests in both layouts.
- [x] T3 Readers (AC 4): `readEntity`, quality `loadSource`, tree `loadPerson`, `rebuildIndex`, GEDCOM emitter, audit, extraction resume, migration; tests.
- [x] T4 Counting (AC 5): `countAtRev` on `isEntityRelPath` with dedupe; duplicate reporting in `rebuildIndex`; backup tests in both layouts; comment fixes.
- [x] T5 `gitRevert` refusal (AC 6) with tests.
- [x] T6 Guard test (AC 4) and the `readdir(people)` test helpers (AC 7).
- [x] T7 SPEC.md §2 (AC 8); spec §6 and ADR-P2 "as built" notes.
- [x] T8 Verification (AC 9, 10): full suite; the real-data dry run on a scratch copy (record counts and timings only, never names); mutation checks on `bucketOf`, the counting predicate, the dedupe, the write-moves-flat rule and the revert refusal.

### Review Findings

Code review 2026-12-24 (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 3 decisions, 17 patches, 0 deferred, 7 dismissed.

- [x] [Review][Decision] (owner: B, warnings) Duplicate and misplaced files fail a backup import — `rebuildIndex` lists them as errors, and import refuses on any index error, although `countAtRev` and the index still agree. Option A: keep them as errors (import refuses a damaged repo). Option B: report them as warnings (`rebuildIndex` gets a separate `warnings` list and import shows them but still succeeds).
- [x] [Review][Decision] (owner: A, ID-shaped names only) Non-ID `.md` files directly in an entity folder (e.g. `people/README.md`) — today they count as entities, fail indexing with a type error, and make reverting an edit to them look like crossing the reshard. Option A: entity files must be ID-shaped (`<PREFIX>-<id>.md`), and other files are ignored by every rule. Option B: keep today's behaviour.
- [x] [Review][Decision] (owner: A, refuse with an accurate message) Reverting a post-reshard commit that removed an old flat copy is refused with the wrong reason ("predates the move"). Reverting it would bring the flat copy back as a duplicate. Option A: keep refusing, with an accurate message. Option B: allow it; the next write of that record removes the flat copy again.
- [x] [Review][Patch] Layout cache goes stale after a pull, reset or revert of the marker; writes then move records back and delete the real copy as a "stray". Fix: re-read the marker at the start of every transaction under the write lock; take the lock in `writeRepoLayout`; key the cache on the real path; `gitRevert` runs under the write lock and refreshes afterwards [layout.ts, with-transaction.ts, log.ts]
- [x] [Review][Patch] A non-bucketable ID throws `InvalidEntityIdError` from `readEntity` (it should be ENOENT) and from `withTransaction` (it should return `{ok:false}`); a delete must reach a flat copy [read.ts:26, with-transaction.ts:386]
- [x] [Review][Patch] The blob audit ignores the second copy of a duplicate (its blob becomes deletable) and counts an ID with both a correct and a misplaced copy twice [audit.ts:79]
- [x] [Review][Patch] An unknown or broken marker doesn't stop the server at startup (AC2); extraction resume swallows the error [context.ts, extraction-resume.ts]
- [x] [Review][Patch] `layoutAtRev` turns every git error into `flat`, which silently skips the revert guard [layout.ts:71]
- [x] [Review][Patch] `gitRevert`: an option-shaped sha goes unchecked; no reverse-direction check (HEAD flat, commit touches bucketed paths); no check that the working-tree marker matches HEAD [log.ts:131]
- [x] [Review][Patch] Marker written in place (a crash leaves broken JSON); a bad marker is re-read synchronously on every call [layout.ts]
- [x] [Review][Patch] Quality `loadSource` swallows every error as "deleted", including a bad marker [quality/compute.ts:79]
- [x] [Review][Patch] Extraction resume says nothing about misplaced or duplicate records [extraction-resume.ts:59]
- [x] [Review][Patch] A move removes the old copy concurrently with the new write, so a reader can briefly see neither; remove strays after the writes [with-transaction.ts]
- [x] [Review][Patch] The stray probe runs an unbounded `Promise.all` of `lstat` calls over every write; use `mapLimit` [with-transaction.ts]
- [x] [Review][Patch] Symlinks: `scanEntityFiles` skips symlinked files and folders (a regression for the audit), while `countAtRev` counts them and `readEntity` follows them; pick one rule (follow them) everywhere [paths.ts]
- [x] [Review][Patch] A lowercase bucket folder on a case-insensitive disk hides its files; report it as misplaced [paths.ts]
- [x] [Review][Patch] Test gaps: the "pre-reshard commit with no entity file" revert case actually runs after the reshard; audit, extraction resume and export/import aren't each run flat and bucketed (AC7) [revert-layout.test.ts, layout-26-6.test.ts, layout-readers.test.ts]
- [x] [Review][Patch] Guard test gaps: double quotes, a bare `join(`, `path.posix.join`, string concatenation `'/people/' +`, and a folder held in a variable after `;` [path-guard.test.ts]
- [x] [Review][Patch] SPEC §3's Attachment row still gives the flat record path [SPEC.md]
- [x] [Review][Patch] Decision 1B: `rebuildIndex` returns duplicate and misplaced files as `warnings`; import shows them without failing [rebuild.ts, import.ts]
- [x] [Review][Patch] Decision 2A: entity file names must be ID-shaped in `isEntityRelPath`; other `.md` files are ignored by every rule [paths.ts]
- [x] [Review][Patch] Decision 3A: an accurate revert message when a post-reshard commit removed an old flat copy [log.ts]
- [x] [Review][Patch] The AC10 record is missing the bucketed `countAtRev` timing and value [story Dev Agent Record]

Dismissed:
- the AC6 class name (`RevertRefusedError` with a `reason` instead of `RevertAcrossReshardError`; documented in spec §6);
- "stray removal loses an untracked file" (the snapshot holds its bytes and rollback restores them);
- `listEntityFiles` not listing misplaced files (`scanEntityFiles` reports them; documented);
- `resolveEntityPath` unused in production (the readers use the equivalent `readFile`/`stat` probe);
- the converted tests still being flat-only (flat fixtures by design; both layouts are covered by the new tests);
- flat repos also scanning bucket folders, plus one extra probe per write (needed to read both layouts before the reshard);
- the raw git error on an empty repo (pre-existing).

## Dev Notes

### Guardrails

- **Never touch the owner's real data repo.** The dry run uses a copy in the scratchpad; report counts and timings only (no names, ids or paths outside the scratchpad).
- No data moves and no marker is written to any real repo in this story.
- The counting rule lives in one function (`isEntityRelPath`). `rebuildIndex`, `listEntityFiles` and `countAtRev` all call it.
- Hot paths: one probe per read in the current layout; never `readdir` per request.
- `exactOptionalPropertyTypes`; no `console.log`; synthetic test data; real git in tests.

### Current state (from the survey)

- `paths.ts:7-48`: `ENTITY_DIRECTORIES` (11), `entityFilePath`, and `entityTypeFromPath` (loose: matches any path segment; unused in production).
- `ids/index.ts`: `ID_PREFIXES` :67-92 (artifact is still `'A'` though data uses `AR-`); `ULID_BODY_PATTERN` :95 (private); `isValidId` :102; `ulidBodyOf` :111.
- `read.ts:21-40` (pending overlay keyed by type:id: safe); `write.ts:22-55` (`writeEntityFile` mkdir -p; `initializeDataRepo` has no production caller).
- `with-transaction.ts:373-374` (intended rel paths), :409 write, :413 delete (`rm force`), :451 index `file_path`.
- `rebuild.ts:49-84` (flat readdir, type check, sequential reads); `emitter-7.ts:354-378`; `audit.ts:82-100` (and :145-154 `git log -- attachment-records/`, recursive: fine); `extraction-resume.ts:55-90`; `migrations/2026-05-18-attachments-as-entities.ts` :69-96, :128, :187-201, :250, :315, :439.
- `backup/repo-facts.ts:20-43` (countAtRev), callers `export.ts:236`, `import.ts:284`; `import.ts:302` (indexed equals the sum of counts).
- `quality/compute.ts:77` and :112-125; `tree-neighborhood.ts:51` and :82 (stat + mtime cache).
- `git/log.ts:105-120` (gitRevert), test `git/index.test.ts:236-264`.
- No change needed: staging paths, person-gallery and search (through `readEntity`), index `file_path` (informational), the web, `git/commit.ts` helpers.
- Tests that `readdir(<root>/people)`: `12-4-integration.test.ts`, `18-1-pedigree.integration.test.ts`, `create-person.test.ts`, `blob-attachments.test.ts`, `parser-551.test.ts`, `gedcom.integration.test.ts`. The nested-`.md` exclusion test is in `backup.test.ts:474-484`.

### Previous story intelligence

- From the 26.2–26.5 reviews: decide missing and duplicate cases explicitly, keep one rule in one place, and test both modes (store / no store there; flat / bucketed here).
- Pre-existing lint findings in touched files (`context.ts` `import()` types and others) are not this story's.

### References

- `docs/design/blob-storage-spec.md` §6; `_bmad-output/planning-artifacts/architecture.md` ADR-P2; epics.md Story 26.6; the 26.8 story (`countAtRev`); `packages/schema/spec/SPEC.md` §2.

### Owner answers (2026-12-24): all three defaults accepted — tracked `.ancestry-layout.json` marker; new repos start flat; reverting across the reshard is refused.

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Layout marker:** a small tracked file at the data repo root, `.ancestry-layout.json` (written by 26.7 together with the move), so every clone and export knows the layout, and old revisions can be read in theirs. **Default: yes.**
2. **New, empty repos:** start flat until 26.7's tool reshards (same as today), rather than starting bucketed. **Default: flat** (one switch point, in 26.7).
3. **Reverting a commit from before the reshard:** refuse it with a clear message, rather than translating its paths to the new layout. Nothing in the app reverts commits yet. **Default: refuse.**

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- A transaction test expected separate add and delete entries, but git reported the move as a rename (`R093`). The test now uses `git show --no-renames`.
- **Mutation M4 at first changed nothing** (`[] && x` still runs `x`) and so reported "survived"; with `strays = []; void …` it is caught.
- **M10 survived at first** because every misplaced file in the tests also had a correct copy, which the dedupe hid. Added a case where the only copy is in the wrong bucket.
- **Stale build after M9:** restoring the mutated file kept its old timestamp, so `tsc -b` didn't rebuild core and `dist` kept the mutation. One full-suite run failed because of it. Fixed with `tsc -b --force`; the source was always right. The dry run and server check don't call the audit, so they weren't affected.
- **Lint:** `eslint $FILES` in zsh passes the list as one argument; ran it through `xargs` instead.
- **Pre-existing lint findings in touched files, left as they were:** unused `readdir` in the migration test, unused `newRequestId` in `12-4-integration.test.ts`, and `import()` types in the migration.

### Completion Notes List

- **Owner decisions implemented:**
  - a tracked `.ancestry-layout.json` marker (absent = flat; `bucketed-v1`);
  - new repos start flat (26.7 is the one switch);
  - `gitRevert` across the reshard is refused.
- **Resolver** (`canonical-store/paths.ts`):
  - `bucketOf`: the last character of the ID, uppercase, prefix-agnostic. Crockford aliases I/L→1 and O→0 apply only to hand-made test ids; anything else throws `InvalidEntityIdError`.
  - `entityRelPath(type, id, layout)`.
  - `entityFilePath`: the write path for the repo's layout, so flat repos are unchanged.
  - `entityPathCandidates` / `resolveEntityPath` / `statEntity`: the current layout first, so one probe on a hit. A non-bucketable id can only be flat.
  - `isEntityRelPath` + `countEntityRelPaths`: THE counting rule.
  - `scanEntityFiles` / `listEntityFiles`: both layouts, one per id (the current layout's copy wins), duplicates and misplaced files reported.
  - `entityTypeFromPath`: rewritten on the counting rule, with an optional root, so a root containing an entity folder name no longer misleads it.
- **Layout** (`canonical-store/layout.ts`): `repoLayout` (cached per root), `refreshRepoLayout`, `layoutAtRev`, `writeRepoLayout`; `RepoLayoutError` for an unknown value or broken JSON.
- **Decision on misplaced files** (a bucketed file in the wrong bucket):
  - Readers can't find them by id, so they are **not entities**: not listed, indexed or counted.
  - `rebuildIndex` reports them as errors.
  - The blob audit still reads them and keeps their sha256 as a reference, reported in `invalid_records`, so GC can never delete a blob because of a misplaced record.
- **Writers:** `withTransaction` probes each written or deleted entity's other-layout path (one `lstat`). An existing copy is removed in the same transaction, with snapshot/rollback and the commit including both paths. So a write in a bucketed repo moves a still-flat file, and a delete removes both copies. `readEntity` tries the candidates with `readFile` (one read on a hit, as before).
- **Readers:**
  - `rebuildIndex`: `scanEntityFiles`; duplicates and misplaced files become errors.
  - GEDCOM 7 export: `listEntityFiles`.
  - Blob audit: `scanEntityFiles` plus misplaced files.
  - Extraction resume: `scanEntityFiles`.
  - Quality `loadSource` and tree `loadPerson`: `statEntity`; the cache entry keeps the path, so a moved file re-reads.
  - The 2026-05-18 migration **refuses** a bucketed repo (chosen over porting it: it only ever applies to pre-May-2026 flat repos).
- **Counting:** `countAtRev` = `countEntityRelPaths` over `git ls-tree -r`, the same rule as `rebuildIndex`. The `manifest.ts` comment and the 26.8 story text are corrected.
- **`gitRevert`:** `RevertRefusedError`:
  - `across_reshard`: HEAD's marker is bucketed and `git diff-tree --root` shows a flat entity path;
  - `merge_commit`: any merge.
  - Reverts within one layout, and pre-reshard commits that touch no entity file, still work.
- **Guard test** (`path-guard.test.ts`): scans core, server and scripts (excluding tests) for hand-built entity paths and folder listings, with a reasoned allowlist of 6 files; it also checks its own patterns.
- **Tests:**
  - Changed: the 6 test files that `readdir(people)` now use `scanEntityFiles`. Flat fixtures elsewhere are unchanged (flat stays readable).
  - Added: `paths-layout.test.ts` (resolver and marker), `transaction/layout.test.ts` (writers: move, delete, duplicate removal, rollback), `layout-readers.test.ts` (rebuild, count, export/import, GEDCOM; flat and bucketed; duplicates and misplaced), `revert-layout.test.ts`, `server/src/layout-26-6.test.ts` (audit, misplaced record, extraction resume, tree and quality loaders, writes after reshard), and a migration refusal test.
  - Test helper `reshardForTests` (not exported from the package index).
- **Docs:**
  - SPEC.md §2: all 11 folders, §2.1 on layouts, bucket rule, marker, staging flat, history and reverts, external scripts; `.ancestry-manager.toml` moved to the app folder.
  - Spec §6 "as built"; ADR-P2 "as built".
- **Verification:**
  - Full suite: 379 files passed / 2 skipped; 3203 tests passed / 33 skipped. Typecheck clean. Lint clean on changed files apart from the pre-existing findings.
  - Mutations: 11 of 11 caught (two after test fixes, see the debug log): bucket = first character, any one-character folder as a bucket, no dedupe in the count, no stray removal, no revert refusal, rebuild flat-only, `readEntity` current-layout-only, emitter flat-only, audit ignoring misplaced, misplaced counted, extraction resume flat-only.
  - **Real-data dry run** on a scratch clone of the owner's data repo; counts and timings only, the clone was deleted afterwards:
    - flat: 14,139 entities indexed, 0 errors; `countAtRev` 14,139; rebuild 6.4 s, count 0.06 s;
    - moving into buckets: 14,139 files in 1.3 s, commit 0.7 s, 0 flat files left;
    - bucketed: 14,139 indexed, 0 errors, identical per-type counts (`countAtRev` 14,139 in 0.07 s); rebuild 6.1 s; 165 bucket folders, the largest 188 files (was up to 5,014).
  - **Real server** on the bucketed clone (after building its index; the server never rebuilds an index at startup, whatever the layout):
    - `get_entity` for a person, a source and an attachment record (all bucketed): 200;
    - stats show 2,295 people / 3,223 sources / 2,443 attachments;
    - quality 200 (2,295 people); search 200; tree 200 (46 people from 5 bucketed ids);
    - no error lines in the log.

- **Code review fixes (2026-12-24):**
  - **Owner decisions:**
    - 1B: duplicates and misplaced files are `rebuildIndex` **warnings**; a backup import shows them and still succeeds.
    - 2A: only ID-shaped file names count. On the real data, 0 of 14,139 top-level entity files are affected.
    - 3A: a post-reshard commit that removed an old flat copy is refused, with an accurate message.
  - **Layout reads:**
    - Every transaction re-reads the marker under the write lock (fixes the stale cache that could move records back and delete the real copy).
    - `writeRepoLayout` is atomic and takes the lock.
    - The cache is keyed on the real path, and a broken marker is cached as its error.
    - The server reads the marker at startup and refuses a bad one; a real boot exits with code 1 and names the bad value.
  - **Odd IDs:** an ID that can't be bucketed reads as ENOENT (`readEntity` no longer calls `entityFilePath`), a write returns `{ok:false}`, and a delete reaches the flat copy.
  - **Writes:** other-layout copies are removed after all writes land; probes are bounded with `mapLimit`; each path is resolved once per transaction.
  - **Blob audit:** it reads the ignored copy of a duplicate directly (its blob stays protected), reports it, and counts each ID once.
  - **`gitRevert`:**
    - accepts only hex IDs and runs under the write lock;
    - refuses `layout_uncommitted` when the working-tree marker differs from HEAD's;
    - checks both directions;
    - refreshes the layout after the revert;
    - `layoutAtRev` returns flat only when the marker is absent.
  - **Smaller fixes:**
    - symlinks are followed everywhere;
    - lowercase bucket folders are reported as misplaced;
    - quality and extraction resume no longer swallow a bad marker, and extraction resume logs records it skips;
    - the guard test catches more patterns;
    - SPEC §2.1/§3 and spec §6 are updated;
    - AC10's bucketed `countAtRev` timing is recorded.
  - **Tests added:**
    - layout readers: flat-vs-bucketed export/import, a duplicate restores with a warning, README ignored, odd-ID read;
    - transactions: a pulled marker is honoured, odd-ID write and delete;
    - reverts: the pre-reshard no-entity case (now really before the reshard), post-reshard stray message, flat repo with bucket paths, uncommitted marker, non-hex sha, marker revert refresh;
    - server: audit flat equals bucketed, duplicate protects both blobs, extraction resume flat/bucketed/duplicate warning, startup refuses a bad marker;
    - resolver: cached error and atomic write, symlinked root, `layoutAtRev` errors, symlink and lowercase scan.
  - **Verification:**
    - full suite 379 files / 3218 tests passed (33 skipped); typecheck clean; lint clean apart from the older findings in `context.ts`;
    - mutations: 13 of 14 caught. The surviving one, the `InvalidEntityIdError` guard on writes, is equivalent: schema validation rejects such an ID first, so the guard is defence in depth.

### File List

- `_bmad-output/implementation-artifacts/26-6-hash-bucket-entity-folders.md`
- `_bmad-output/implementation-artifacts/26-8-full-export-and-import.md`
- `_bmad-output/planning-artifacts/architecture.md`
- `docs/design/blob-storage-spec.md`
- `packages/schema/spec/SPEC.md`
- `packages/core/src/canonical-store/layout.ts` (new)
- `packages/core/src/canonical-store/paths.ts`
- `packages/core/src/canonical-store/index.ts`
- `packages/core/src/canonical-store/read.ts`
- `packages/core/src/canonical-store/write.ts`
- `packages/core/src/canonical-store/reshard-for-tests.ts` (new, test helper)
- `packages/core/src/canonical-store/paths-layout.test.ts` (new)
- `packages/core/src/canonical-store/layout-readers.test.ts` (new)
- `packages/core/src/canonical-store/path-guard.test.ts` (new)
- `packages/core/src/transaction/with-transaction.ts`
- `packages/core/src/transaction/layout.test.ts` (new)
- `packages/core/src/index-db/rebuild.ts`
- `packages/core/src/backup/repo-facts.ts`
- `packages/core/src/backup/manifest.ts`
- `packages/core/src/gedcom/emitter-7.ts`
- `packages/core/src/gedcom/gedcom.integration.test.ts`
- `packages/core/src/gedcom/parser-551.test.ts`
- `packages/core/src/attachments/audit.ts`
- `packages/core/src/git/log.ts`
- `packages/core/src/git/index.ts`
- `packages/core/src/git/revert-layout.test.ts` (new)
- `packages/core/src/migrations/2026-05-18-attachments-as-entities.ts`
- `packages/core/src/migrations/2026-05-18-attachments-as-entities.test.ts`
- `packages/server/src/attachments/extraction-resume.ts`
- `packages/server/src/quality/compute.ts`
- `packages/server/src/routes/tree-neighborhood.ts`
- `packages/server/src/layout-26-6.test.ts` (new)
- `packages/server/src/operations/12-4-integration.test.ts`
- `packages/server/src/operations/18-1-pedigree.integration.test.ts`
- `packages/server/src/routes/create-person.test.ts`
- `packages/server/src/routes/blob-attachments.test.ts`

- `packages/core/src/backup/import.ts` (review)
- `packages/server/src/context.ts` (review)
- `scripts/backup/import.ts` (review)
## Change Log

- 2026-12-24 — Story created (bmad-create-story) from a read-only survey of every entity-path reader and writer.
- 2026-12-24 — Built (bmad-dev-story): resolver, tracked layout marker, writers and readers on the resolver, one counting rule, revert refusal, guard test, SPEC §2.1; real-data dry run matched (14,139 flat = 14,139 bucketed). Status → review.
- 2026-12-24 — Code review: 3 decisions (1B warnings, 2A ID-shaped names, 3A refuse with accurate message) and 20 patches applied, 7 dismissed. Status → done.
