# Story 26.6: Hash-bucket entity folders and path resolver

Status: ready-for-dev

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

- [ ] T1 Resolver and marker (AC 1, 2): `paths.ts` (`bucketOf`, `entityRelPath`, `entityFilePath`, `resolveEntityPath`, `listEntityFiles`, `isEntityRelPath`), `layout.ts` (`repoLayout`, `refreshRepoLayout`, `layoutAtRev`, `writeRepoLayout`), exported `ULID_BODY_PATTERN` or a Crockford helper from `ids/`; unit tests.
- [ ] T2 Writers (AC 3): `writeEntityFile`, `withTransaction` (write, delete, intended paths, snapshot); tests in both layouts.
- [ ] T3 Readers (AC 4): `readEntity`, quality `loadSource`, tree `loadPerson`, `rebuildIndex`, GEDCOM emitter, audit, extraction resume, migration; tests.
- [ ] T4 Counting (AC 5): `countAtRev` on `isEntityRelPath` with dedupe; duplicate reporting in `rebuildIndex`; backup tests in both layouts; comment fixes.
- [ ] T5 `gitRevert` refusal (AC 6) with tests.
- [ ] T6 Guard test (AC 4) and the `readdir(people)` test helpers (AC 7).
- [ ] T7 SPEC.md §2 (AC 8); spec §6 and ADR-P2 "as built" notes.
- [ ] T8 Verification (AC 9, 10): full suite; the real-data dry run on a scratch copy (record counts and timings only, never names); mutation checks on `bucketOf`, the counting predicate, the dedupe, the write-moves-flat rule and the revert refusal.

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

### Questions for the owner (defaults in bold; the story is written to the defaults)

1. **Layout marker:** a small tracked file at the data repo root, `.ancestry-layout.json` (written by 26.7 together with the move), so every clone and export knows the layout, and old revisions can be read in theirs. **Default: yes.**
2. **New, empty repos:** start flat until 26.7's tool reshards (same as today), rather than starting bucketed. **Default: flat** (one switch point, in 26.7).
3. **Reverting a commit from before the reshard:** refuse it with a clear message, rather than translating its paths to the new layout. Nothing in the app reverts commits yet. **Default: refuse.**

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-24 — Story created (bmad-create-story) from a read-only survey of every entity-path reader and writer.
