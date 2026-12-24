# Story 26.8: Full export and import (verified backup and restore)

Status: done

<!-- Created 2026-12-23 by bmad-create-story. Epic 26 (v1.5 Platform; this story is v1.0 scope per SCP 2026-12-22 §3). Sprint plan S2: built first ("backup before anything risky"), 26.1 written alongside. -->

## Story

As the owner of the archive,
I want one command that writes a complete, self-verifying export of my data repo, and one command that restores it into a fresh location and proves it is intact,
so that I have a restore-tested backup before any blob or layout migration (Epic 26) touches my data, and Epic 10's encrypted backup has a solid format to encrypt.

## Context

- **What has to be backed up today.** The data repo `~/src/jto-ancestry-tree-data`:
  - **Git history: `.git` is 2.9 GB, the whole archive.** It has 53k tracked files, binaries included (`attachments/<kind>/…`, tracked directly, no LFS).
  - Two local branches (`main`, `Dec22-2026`), one tag, and an `origin` remote on GitHub.
  - Working tree clean at the time of analysis.
- **`.ancestry-manager-state/` is git-ignored** (its `.gitignore` is `*`) and holds:
  - `index.db` plus WAL/SHM: derived, rebuilt from the canonical files;
  - `thumbs/`: derived thumbnails;
  - `server.lock`: runtime;
  - `mcp-http.json` (mode 0600): **MCP bearer-token settings, a secret.**
  
  Nothing in it is canonical (NFR10: the archive restores "from a fresh clone of the user's data git repository alone, with no application-side state required").
- **There are no blobs outside git yet.** The BlobStore arrives in 26.2 and the migration in 26.7. The proposal says "export works on today's `attachments/` folder or the local driver" (SCP §3, v1.0 carry): today `attachments/` is inside the git bundle. The export format still reserves a **blob section** with a narrow source/sink interface, so 26.2 plugs its drivers in without changing the format. In this story the section is empty in real use and exercised only by tests.
- **Downstream users of this format:**
  - Epic 10: 10.2 encrypts this export (AES-256-GCM + Argon2id); 10.3 decrypts it, then runs this import, and its integrity check covers every blob's sha256 (SCP §4.8 Epic 10).
  - 26.7: the migration needs "a verified full export and the restore round-trip pass" first (SCP §5).
  - The `/backup` UI page (Export / Import buttons) is later work, not this story.
- **Owner decisions (2026-12-23):**
  - text attachments stay in git;
  - fresh GitHub repo after the rewrite;
  - one-week trial;
  - **this story first.**

## Acceptance Criteria

1. **Export writes a complete, self-describing directory.** `exportArchive({ repoRoot, outDir })` writes `outDir` with:
   - `repo.bundle`: `git bundle create` of **all local branches, all tags and HEAD**. Remote-tracking refs (`refs/remotes/*`) and stash are excluded.
   - `blobs/<aa>/<bb>/<sha256>`: every blob the configured `BlobSource` lists (see AC 6). It is empty, and the folder still exists, when there is no source.
   - `manifest.json`, written **last** (its presence marks a finished export), containing:
     - `format: "ancestry-manager-export"`, `format_version: 1`, `created_at`, `app_version`, `git_version`;
     - `head`: the symbolic ref, or a detached SHA;
     - `refs`: name → SHA for everything in the bundle;
     - `bundle`: `{ file, sha256, size }`;
     - `blobs`: `[{ sha256, size }]`, sorted;
     - `entity_counts`: per entity type, `.md` files **at HEAD**, counted by the index's rule (as corrected in review; since Story 26.6, `countEntityRelPaths`: flat and bucket folders, each id once), so 26.6's hash buckets don't break it;
     - `staging_count` and `tracked_files`.
   - **No secrets or derived state** in the export: no `.ancestry-manager-state/` content (not the index, not thumbnails, not `mcp-http.json`), no remote URLs (they can embed credentials).
   - Remote **names** are recorded as `remotes: ["origin"]`, without URLs, so the restore notes can tell the owner which remotes to re-add.
2. **Consistent and safe to run while the server is running.**
   - Export reads only committed git state, through `git bundle` and `git ls-tree`. It never takes the server lock.
   - It refuses when the working tree has uncommitted changes to tracked or untracked non-ignored files, listing up to 20 paths and the total count, unless `allowDirty: true`. With the flag it proceeds and records `dirty_at_export: { count }` in the manifest; the uncommitted changes are not exported.
   - It refuses, each with a clear error naming the problem: a shallow repo, a repo with no commits, an `outDir` that already exists and is not empty, and less free space on the target filesystem than about 1.1 × (pack size + blob bytes) (`fs.statfs`).
   - Everything is written to `<outDir>.partial` and renamed to `outDir` only after the manifest is written. On any failure the partial directory is removed.
3. **Import verifies before it writes.** `importArchive({ exportDir, targetDir, blobSink? })`:
   - Before creating anything, it checks that `manifest.json` exists, has a known `format`, and `format_version` ≤ 1; that the bundle's sha256 and size match the manifest; that `git bundle verify` passes; and that every listed blob exists with a matching sha256 and size.
   - Any mismatch fails with an error naming the file, and **`targetDir` is not created**.
   - `targetDir` must not exist, or must be an empty directory.
4. **Import restores an identical repo.**
   - It initialises `targetDir` and fetches every ref from the bundle, so that **every ref name and SHA equals `manifest.refs`**.
   - It checks out `manifest.head`; a detached head is restored as detached.
   - **No remote is configured.** The result lists `manifest.remotes` so the owner can re-add them (with the fresh-repo decision, origin will change anyway).
   - It writes the blobs to the `blobSink`. If the manifest lists blobs and no sink is given, it fails before checkout, with an error saying a blob store must be configured; in that case the target is removed.
   - On any failure after `targetDir` was created, the half-made target is removed. A target that existed empty before is emptied again, not deleted.
5. **Import proves the restore.** After checkout, import:
   - recounts entity files per type at HEAD and checks them against `manifest.entity_counts` and `staging_count`;
   - builds the index in the target's `.ancestry-manager-state/`, with `rebuildIndex` for entities and the staging `rebuild`, as `perf:prepare` does, and requires 0 index errors and `indexed` equal to the sum of the entity counts;
   - runs `git fsck --connectivity-only` with exit 0.
   
   It returns, and the CLI prints, a JSON verification report: refs matched, counts per type expected vs found, index entities, timings for each phase, and remotes to re-add. Any mismatch fails the import; the target is left in place so it can be inspected, and the report says so.
6. **Blob section interface, ready for 26.2.** In core:
   - `interface BlobSource { list(): AsyncIterable<{ sha256: string; size: number }>; open(sha256): Promise<Readable> }`
   - `interface BlobSink { has(sha256): Promise<boolean>; write(sha256, size, stream): Promise<void> }`
   
   Export hashes every blob while copying and fails if a blob's bytes don't match its name. Import writes each blob only after its hash check, and skips blobs the sink already has. The key scheme `blobs/<aa>/<bb>/<sha256>` is the one in SCP §4.2 / 26.1. Tests use an in-memory or tmpdir fake source and sink; no driver ships in this story.
7. **CLI.** `pnpm backup:export --repo <path> --out <dir> [--allow-dirty]` and `pnpm backup:import --from <dir> --to <path>`, in `scripts/backup/`:
   - they print progress lines to stderr and the final JSON result to stdout;
   - exit code is 0 on success, 1 on a verification or usage error;
   - `~` in paths is expanded (reuse `expandHome` from `scripts/perf/safety.ts`, moved to `scripts/shared.ts` if needed);
   - import **refuses a `--to` that resolves to the source repo**, or to a path inside it.
8. **Round-trip test (real git, synthetic data).** A core test builds a tmpdir data repo with synthetic entities across several types, staging files, a binary file under `attachments/`, two branches, a tag and a detached or second-branch commit. It then exports and imports and asserts:
   - identical refs;
   - identical `git ls-tree -r HEAD` output;
   - byte-identical binary file;
   - matching counts;
   - index entities equal to the expected count.
   
   Negative cases:
   - a flipped byte in `repo.bundle`, a missing or altered blob, unknown `format_version` → import refuses and creates no target;
   - a non-empty target → refuses;
   - a dirty source without the flag → refuses, and with the flag → succeeds and records `dirty_at_export`;
   - an empty repo → refuses;
   - a failure mid-export leaves no `outDir` and no `.partial`.
   
   With a fake blob source and sink: blobs round-trip, a corrupted blob is refused, and import refuses when blobs are listed but no sink is given.
9. **Real-data rehearsal, the owner's first restore test.** Run the CLI against the real data repo, read-only: export to a scratch location outside both repos, then import to another scratch location. Record in `_bmad-output/implementation-artifacts/backup/26-8-rehearsal-<date>.md`:
   - export and import durations, export size, bundle size;
   - ref count, counts per type matched, index entities and time;
   - **no entity IDs, names, paths under the home directory or remote URLs** (checked with the privacy grep used for the perf reports).
   
   Delete the scratch copies afterwards; they hold the whole archive. The real repo must be byte-for-byte untouched: same `git status`, refs and HEAD before and after.
10. **No regressions.** The full suite, typecheck and lint pass. No server, API or schema change.

## Tasks / Subtasks

- [x] **T1 — Core `backup/` module skeleton** (AC 1, 6): `packages/core/src/backup/{manifest.ts,blob-io.ts,export.ts,import.ts,index.ts}`; export from `core/src/index.ts`.
  - [x] `manifest.ts`: the `ExportManifest` type, `FORMAT`, `FORMAT_VERSION = 1`, `parseManifest(json)` validation (hand-written guard; no new dependency), and `blobKey(sha256)` → `blobs/<aa>/<bb>/<sha256>`.
  - [x] `blob-io.ts`: `BlobSource` and `BlobSink`, plus `sha256File(path)` and `sha256Stream`, streamed (the bundle is about 2.8 GB; never `readFile` it).
- [x] **T2 — Export** (AC 1, 2):
  - [x] Preconditions: commits exist, not shallow (`git rev-parse --is-shallow-repository`), clean (`git status --porcelain=v1 -z`, bounded listing), `outDir` free, free space (`statfs`; pack size from `git count-objects -v`, `size-pack` in KiB).
  - [x] Bundle: `git bundle create <partial>/repo.bundle --branches --tags HEAD`.
  - [x] Refs: `git for-each-ref refs/heads refs/tags`. HEAD: `git symbolic-ref -q HEAD`, or `rev-parse HEAD` when detached.
  - [x] Counts: `git ls-tree -r --name-only -z HEAD`, `.md` files per `ENTITY_DIRECTORIES` folder (top level as built; Story 26.6 moved this to the shared counting rule), plus `staging/`.
  - [x] Blobs: copy and verify from the source.
  - [x] Write the manifest last, then rename; remove the partial directory on error.
  - [x] All git calls go through core's `git()` helper (direct git outside core is forbidden; project-context lines 173–175).
- [x] **T3 — Import** (AC 3, 4, 5):
  - [x] Verify everything first (manifest, sha256 checks, `git bundle verify <bundle>`, run from any cwd).
  - [x] Restore:
    - `git init <target>`, then `git fetch <bundle> 'refs/heads/*:refs/heads/*' 'refs/tags/*:refs/tags/*'`. Use `--update-head-ok` if needed; `init.defaultBranch` must not matter.
    - Then `git checkout`, or `symbolic-ref` plus `reset`, onto `manifest.head`.
    - Assert every ref equals `manifest.refs` exactly, with no extras.
  - [x] Blobs go to the sink.
  - [x] Verify the restore: recount, index build (open `IndexDatabase` at `indexDatabasePath(target)`, run `rebuildIndex` and the staging `rebuild`, close), `git fsck --connectivity-only`.
  - [x] Cleanup rules from AC 4 and 5.
- [x] **T4 — CLI** (AC 7): `scripts/backup/export.ts` and `scripts/backup/import.ts`, plus the `backup:export` / `backup:import` package scripts.
  - [x] Write to stdout/stderr with `process.stdout.write` / `process.stderr.write`, like the perf CLIs (no `console.log`).
  - [x] Refuse an import target that resolves (realpath) to the source repo, or to a path inside it.
- [x] **T5 — Tests** (AC 8): `packages/core/src/backup/backup.test.ts` with real tmpdir git repos and synthetic fixtures. Add a CLI argument test in `scripts/backup/cli.test.ts` (target-inside-source refusal, unknown flags).
- [x] **T6 — Real-data rehearsal** (AC 9):
  - [x] Snapshot the real repo's `git status --porcelain`, `for-each-ref` and HEAD before and after.
  - [x] Use scratch directories under the session scratchpad. Check free space first: the export plus the restore need about 6 GB.
  - [x] Write the rehearsal report, run the privacy grep, delete the scratch copies.
- [x] **T7 — Docs and verify** (AC 10):
  - [x] A short `docs/operating/backup-restore-procedure.md` (create the folder): the commands, what is and isn't in an export (secrets, derived state, remotes), and how to re-add a remote. Epic 10.3 extends this file.
  - [x] Full suite, typecheck, lint.

### Review Findings

<!-- Code review 2026-12-23 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 decision-needed, 16 patch, 3 defer, 2 dismissed. -->

- [x] [Review][Patch] **Restore report and proof phase are unreliable.**
  - `fsck: 'ok'` is hard-coded even when fsck fails.
  - The JSON has no `problems` and no "target kept" field.
  - Skipped staging rows are not a failure.
  - Exceptions while proving the restore (state folder, counts, index open or rebuild) escape as raw errors with no report.
  - A refs mismatch deletes the target, although a failed check should keep it.
  
  Fix: `fsck: 'ok'|'failed'`; `problems` and `target_kept` in the report; skipped staging rows count as a problem; the whole proof phase is wrapped and turned into a `RestoreVerificationError`; the refs check moves into the proof phase (target kept). [import.ts]
- [x] [Review][Patch] **Blobs are written to the store before the restore is proven, are not re-hashed while writing, and leak streams.** Fix:
  - write blobs only **after** the repo proof passes;
  - pipe each blob through `hashingStream` while writing to the sink, failing on a mismatch;
  - `pipeline` and destroy the streams on error;
  - list written and already-present blobs in the report;
  - state in the `BlobSink` contract that writes must be atomic and `has()` must mean "complete and verified".
  
  [import.ts, blob-io.ts]
- [x] [Review][Patch] **Cross-check the manifest before restoring.** Fix: `parseManifest` requires `refs[head.ref] === head.sha`; `verifyExport` compares `manifest.refs` (and HEAD) with `git bundle list-heads`, so a mismatched manifest fails before any target exists. [manifest.ts, import.ts]
- [x] [Review][Patch] **A detached HEAD on a commit no branch or tag reaches restores only because the fetch unpacks the whole pack** (checked by test). Fix: fetch the HEAD SHA from the bundle explicitly; add a test with an unreachable detached HEAD. [import.ts, backup.test.ts]
- [x] [Review][Patch] **Export durability.** The bundle and manifest are not fsynced before the folder is renamed to "finished", so after a power loss or pulled drive the manifest can exist with a truncated bundle. Fix: fsync the bundle, the blobs, the manifest and the folder before the rename. [export.ts]
- [x] [Review][Patch] **Concurrent runs and cleanup safety.**
  - Two exports to one `--out` share a `.partial`, and the loser deletes the winner's.
  - Two imports to one target delete each other's work.
  - A failing cleanup replaces the original error.
  - Parent folders created by import are left behind.
  - A killed import leaves a target that later reads only as "not empty".
  
  Fix: claim the `.partial` folder and the target exclusively (`mkdir` without `recursive`) and only remove what this run created; attach cleanup failures as the error's `cause`; remove the first folder import created; write an `.ancestry-import-in-progress` marker, removed on success, that the "not empty" error mentions. [export.ts, import.ts]
- [x] [Review][Patch] **Path checks.**
  - The export's "outside the repo" check uses `path.resolve`: a symlink into the repo, a case difference on macOS, or a child folder named `..backup` all bypass it.
  - `--repo` can be a subfolder (counts then cover only that subfolder) or a bare repo (raw error).
  
  Fix:
  - realpath both paths, resolving the deepest existing parent;
  - compare case-insensitively on darwin and win32;
  - use a proper `..` + separator test;
  - require `--repo` to be the work-tree top level and not bare.
  
  [export.ts]
- [x] [Review][Patch] **No guard in the library against restoring inside a repo.** Fix: `importArchive` refuses a target inside an existing git work tree, such as a nested repo in the data repo. The CLI's configured-repo guard stays. [import.ts]
- [x] [Review][Patch] **Git environment and config leak into backup git calls.** `GIT_DIR`, `GIT_WORK_TREE` and related variables set by a hook or IDE would point `init`, `fetch` or `read-tree` at the user's live repo. Global `core.autocrlf` or hooks would also change the restore. Fix:
  - core `git()` strips `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_COMMON_DIR` and `GIT_NAMESPACE` (every core call operates on its `cwd`);
  - restore calls pass `-c core.autocrlf=false -c core.hooksPath=/dev/null`.
  
  [git/exec.ts, import.ts]
- [x] [Review][Patch] **The object format is not carried over.** A sha256 repo, or a user with `init.defaultObjectFormat=sha256`, makes the fetch fail as "bundle_invalid". Fix: record `object_format` in the manifest (`git rev-parse --show-object-format`; missing means sha1) and use `git init --object-format=…`. [export.ts, import.ts, manifest.ts]
- [x] [Review][Patch] **Export counts and index use different rules.** `countAtRev` counts recursively, but `rebuildIndex` reads only the top level of each entity folder, so a nested `.md` (or 26.6's buckets) fails a correct restore. Fix: count with the index's rule (top-level `.md`), commented so 26.6 changes both together. [repo-facts.ts]
- [x] [Review][Patch] **Small correctness fixes:**
  - the parking branch name can collide with a real branch (pick one not in `refs`);
  - refs that differ only in case on a case-insensitive disk (detect up front, with a clear error);
  - a worktree-column rename in porcelain output inflates the dirty count;
  - `isCount` accepts values above 2^53;
  - duplicate blobs from a source abort the export (dedupe; fail only if the sizes differ);
  - import has no free-space check (add about 2.3 × bundle + blobs);
  - real read errors are reported as "missing";
  - `no_commits` is also used for unborn HEAD and safe.directory refusals (include git's message);
  - the fetch error is cut to 2 lines (keep it).
  
  [export.ts, import.ts, repo-facts.ts, manifest.ts]
- [x] [Review][Patch] **The state-folder `.gitignore` text is duplicated** between import and the server's settings code. Fix: one exported constant in core, used by both. [core, server/settings/mcp-http-settings.ts]
- [x] [Review][Patch] **CLI fixes:**
  - reject repeated flags and accept `--name=value`;
  - correct the exit-code comment;
  - add root `package.json` passthroughs, so `pnpm backup:export` / `pnpm backup:import` work as AC 7 names them.
  
  [scripts/backup/cli.ts, package.json]
- [x] [Review][Patch] **Docs and report claims.**
  - "Self-verifying export" should say the import verifies.
  - "An interrupted export leaves nothing behind" is true only for errors; Ctrl-C leaves `.partial` or the target marker.
  - "The whole git history" leaves out notes and replace refs, other custom refs, and ignored files.
  - The restore checks overstate independence: counts and fsck are consistency checks, and the content proof is pack verification during the fetch plus the index build.
  - The "refuses to restore into the data repo" guard is CLI and config based, plus the new in-repo guard.
  
  **My dates:** records I wrote today say 2026-12-24 (UTC had rolled over) where the local date is 2026-12-23. Correct them: rehearsal report name and title, story notes, sprint plan, epics, deferred-work, memory. Perf file names are UTC timestamps and stay.
  
  [docs, reports, planning files]
- [x] [Review][Patch] **Test gaps:**
  - a missing blob;
  - the corrupted-blob case also asserts no target;
  - refs mismatch (manifest vs bundle) refused before a target exists;
  - an unreachable detached HEAD;
  - staging skipped or proof failure gives a report with `target_kept`;
  - blobs not written to the store when the proof fails;
  - a symlinked or `..backup` `--out`, and a subfolder `--repo`;
  - an occupied `.partial` is not removed;
  - `GIT_DIR` in the environment is ignored;
  - duplicate blobs;
  - fix the test comment that credits `git bundle verify` (the fetch catches a broken pack).
  
  Re-run the real-data rehearsal on the fixed code and record the snapshot method and the privacy grep. [backup.test.ts, rehearsal]
- [x] [Review][Defer] The free-space estimate ignores objects borrowed through `objects/info/alternates`. Rare for a data repo; revisit if shared clones are used.
- [x] [Review][Defer] A huge untracked tree, or a much larger repo, can exceed `git()`'s 100 MB output buffer, giving a raw error. Needs a streaming git runner; not needed at 53k files.
- [x] [Review][Defer] Ctrl-C / SIGTERM handlers that clean up mid-run. The markers and clear errors from the concurrency patch cover recovery for now.
- [x] [Review][Dismiss] "`--to` is not `~`-expanded": `resolvePath` calls `expandHome` itself (checked in `scripts/perf/safety.ts`).
- [x] [Review][Dismiss] "The `has()` result is trusted blindly": addressed by the `BlobSink` contract (atomic writes, and `has` means verified) in the blob patch; repairing a store's existing objects is the store's job (26.2/26.4).

## Dev Notes

### Design decisions (made in this story; 26.1 may refine the blob part)

- **Directory, not a single archive file.** A plain directory with a bundle, blobs and a manifest needs no tar or zip dependency, can be inspected with standard tools, and lets 10.2 decide how to encrypt it (encrypting a stream of a tar of this directory is a 10.2 detail).
- **Bundle scope.** Local branches, tags and HEAD:
  - remote-tracking refs are stale caches of GitHub and would also confuse the fresh-repo plan;
  - stash is excluded on purpose;
  - `refs/notes/*` is not used by the app.
- **No remotes or URLs in the export.** A remote URL can contain a token, for example `https://user:token@…`. Only remote names are recorded.
- **Counts are taken at HEAD, not from the working tree or the index.** They are consistent with the bundle and need neither the running server nor its index.
- **Free space** uses `fs.statfs` (Node ≥ 18.15), with `bavail * bsize`.
- **Git version** is 2.56.1 on the owner's machine. `git bundle create --branches --tags HEAD` and `git bundle verify` are long-standing. When a ref name is passed and the repo is empty, `git bundle create` errors with "Refusing to create empty bundle"; check for commits first so the error message is ours.
- **Large files:** stream all hashing (`createReadStream` → `createHash('sha256')`). Never buffer the bundle. `git()` uses `execFile` with a `maxBuffer`; for ls-tree on 53k files, check that buffer, or add a streaming variant in core if needed.

### Code to reuse (read before writing)

- `packages/core/src/git/exec.ts`: `git(cwd, args, opts)`, the only sanctioned git runner; it adds the per-command `-c` performance arguments.
- `packages/core/src/canonical-store/paths.ts`: `ENTITY_DIRECTORIES` (the type → folder map, including attachment-records, saved-views, todos, albums and photos).
- `packages/core/src/index-db/rebuild.ts`: `rebuildIndex(idx, root)` → `{ indexed, errors }`. `packages/core/src/staging/rebuild.ts`: `rebuild` (staging rows).
- `scripts/perf/prepare.ts`: the exact sequence for building an index for a fresh clone (open `IndexDatabase` at `indexDatabasePath(root)`, run `rebuildIndex`, run the staging rebuild, close), and the pattern for removing a half-made target. `scripts/perf/safety.ts`: `expandHome`, and `protectedRepoPaths` for comparing against the real repo.
- `packages/server/src/context.ts`: `acquireServerLock`. **Don't** take it; export must work while the server runs (git bundle reads a consistent ref snapshot).

### What must be preserved

- The real data repo is **read-only** for this story: no `git gc`, no config writes, nothing new in `.git`. `git bundle create` only reads, as do `ls-tree`, `for-each-ref`, `status` and `count-objects`.
- `git status` refreshes the index stat cache, which is benign and is what the server does all the time.
- No server, MCP or schema changes. Epic 10 stories are **not** implemented here; they consume this.

### Testing standards

- Real ephemeral git repos in tmpdirs; never mock git (project-context line 140). Synthetic ancestors only (line 144).
- Clean up tmpdirs in `afterEach`.
- Configure the test repo's git identity with `-c user.name=… -c user.email=…`, as the stats test does.

### Previous story intelligence (Epic 25)

- Path-scoped git and the write lock mean commits from the server never leave a dirty tree for long. An export taken during an AI batch could still see uncommitted staging files: chunked commits flush every 10 writes, so refusing a dirty tree is right, and the error should suggest waiting for the batch or using `--allow-dirty`.
- Reports in `_bmad-output` must pass the privacy grep (`\b(P|S|CO|AT|PL|E|PH|AL|TD|TV|AR)-[0-9A-HJKMNP-TV-Z]{26}\b`, `/Users/`, `/private/`).
- Keep claims measured. Earlier stories had to correct numbers, so record durations from the actual run only.

### Project Structure Notes

- New: `packages/core/src/backup/*` (the architecture already names `core/backup/` for Epic 10's encrypt and decrypt, so this sits next to it), `scripts/backup/*`, `docs/operating/backup-restore-procedure.md`, `_bmad-output/implementation-artifacts/backup/`.
- The dependency graph is unchanged: scripts → core.

### References

- [Source: _bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md §3 (v1.0 carry), §4.2 (26.8), §4.8 (Epic 10 rebase), §5 (pre-migration gate)]
- [Source: _bmad-output/planning-artifacts/sprint-plan-v1.5-2026-12-23.md — S2, Storage decisions]
- [Source: _bmad-output/planning-artifacts/prd.md — FR56–58, NFR10, NFR12, NFR17, NFR21]
- [Source: _bmad-output/planning-artifacts/architecture.md — Backup encryption (core/backup), testing rules]
- [Source: _bmad-output/planning-artifacts/epics.md — Epic 10 stories 10.2/10.3 (downstream consumers)]
- [Source: _bmad-output/project-context.md — lines 103, 140, 144, 173–175]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).
- **Core** (`packages/core/src/backup/`):
  - `exportArchive` and `importArchive`, plus `verifyExport`, the manifest with a hand-written validator, `BlobSource`/`BlobSink`, streamed sha256, and repo facts (counts at a revision, dirty paths, free space, bundle heads).
  - All git calls go through core's `git()` helper.
- **Deviations and findings during implementation:**
  - **`git bundle verify` does not check the pack data.** A truncated bundle whose checksum had been updated to match passed it. Pack integrity is checked by the restore's `git fetch` (index-pack verifies every object): a failure there is reported as `bundle_invalid` and the target is removed. The sha256 in the manifest still catches any corruption that happens after export. A test covers this path.
  - **Manifest refs come from `git bundle list-heads`**, which is what the bundle actually holds, not a separate `for-each-ref`, so a commit landing during the export can't make the manifest disagree with the bundle. The HEAD branch's SHA is taken from the bundle too.
  - **Import writes `.ancestry-manager-state/.gitignore`**, the same content the server writes. Without it the restored tree shows the state folder as untracked, and a later export of the restored repo would be refused as dirty.
  - **Export also refuses an `--out` inside the repo being exported** (`usage`). Such an export would make the tree dirty and include itself.
  - **The CLI guard reuses `scripts/perf/safety.ts`** (`resolvePath`, `overlaps`, `protectedRepoPaths`) instead of moving `expandHome`. It refuses targets that are, contain or sit inside any configured data repo.
- **Tests:**
  - `backup.test.ts`, 10 tests on real ephemeral git repos with synthetic data:
    - a round trip of refs, tree, binary bytes, counts, index, no remote and a clean tree;
    - a detached HEAD;
    - a corrupted bundle, a broken bundle with a matching checksum, a newer format and invalid JSON, each refused with no target created;
    - a non-empty target refused and an empty one accepted;
    - a count mismatch, where the target is kept;
    - a dirty tree, refused and then accepted with `allowDirty`;
    - an empty repo, an existing folder and a folder inside the repo;
    - no `.partial` left after a failure;
    - blob round trip, skipping blobs already present, no sink, a corrupted blob;
    - a blob whose bytes don't match its name.
  - `scripts/backup/cli.test.ts`, 3 tests: flag parsing, and the target guard against the env setting and the toml config.
- **Real-data rehearsal (AC 9)**, reported in `backup/26-8-rehearsal-2026-12-23.md` (re-run on the fixed code, same results):
  - **Export: 17.3 s, 2.99 GB bundle.**
  - **Import and verify: 39.1 s.** 3 of 3 refs, every count matched, index 14,139 entities with 0 errors, fsck ok.
  - Independent checks: identical refs and HEAD tree, a sample binary identical with `cmp`, a clean restored tree.
  - The real repo was unchanged. The scratch copies were deleted. The privacy grep is clean.
  - Peak memory of the process tree was 3.3 GB on export and 2.9 GB on import, mostly git mapping its packs.
- **Code review (2026-12-23): all 16 patches applied.**
  - **Import, restructured:**
    - verify everything, including the manifest against the bundle's heads, before claiming the target;
    - claim the target exclusively, with an in-progress marker;
    - restore (with the object format, autocrlf and hooks off, an explicit HEAD fetch);
    - prove (refs and HEAD, counts, index with skipped staging rows as a problem, fsck, every exception turned into a `RestoreVerificationError` that carries `ok`, `target_kept` and `problems`);
    - write blobs only after the proof, through a `verifyingStream` that errors before it ends.
  - **Export:** a real-path, case-aware outside-repo check; requires the top level and refuses bare repos; claims `.partial` exclusively; fsyncs files and folders; a completed export survives a failed rename; blobs deduped; `object_format` in the manifest.
  - **Core:** `git()` strips the git variables that redirect to another repo (`GIT_DIR` and others); one shared `STATE_DIR_GITIGNORE`.
  - **CLI:** `--name=value`, repeated flags refused, `--allow-inside-repo`, root `pnpm backup:*` scripts.
  - **Docs** rewritten to match.
  - **Dates I had written as 2026-12-24 corrected to 2026-12-23.**
  - **Mutation checks:** the `GIT_DIR` test fails with environment stripping off; the blobs-not-written test fails if blobs are written before the proof.
- **AC 10 (after review):** full suite 2912 passed / 3 skipped; `pnpm -r typecheck` exit 0; ESLint clean on touched files (one warning in the untouched `index-db/upsert.ts`, already there).
- **AC 10 (first pass):** full suite 2902 passed / 3 skipped; `pnpm -r typecheck` exit 0; ESLint clean on the new files; no server, API or schema change.
- **Docs:** `docs/operating/backup-restore-procedure.md` (new).

### File List

New:
- `packages/core/src/backup/manifest.ts`
- `packages/core/src/backup/blob-io.ts`
- `packages/core/src/backup/repo-facts.ts`
- `packages/core/src/backup/export.ts`
- `packages/core/src/backup/import.ts`
- `packages/core/src/backup/index.ts`
- `packages/core/src/backup/backup.test.ts`
- `scripts/backup/cli.ts`
- `scripts/backup/export.ts`
- `scripts/backup/import.ts`
- `scripts/backup/cli.test.ts`
- `docs/operating/backup-restore-procedure.md`
- `_bmad-output/implementation-artifacts/backup/26-8-rehearsal-2026-12-23.md`

Modified in code review:
- `packages/core/src/git/exec.ts` (git environment stripping)
- `packages/core/src/index-db/database.ts`, `packages/core/src/index-db/index.ts` (`STATE_DIR_GITIGNORE`)
- `packages/server/src/settings/mcp-http-settings.ts` (uses the shared constant)
- `package.json` (root `backup:export` / `backup:import`)
- `_bmad-output/planning-artifacts/{epics.md,sprint-plan-v1.5-2026-12-23.md}`, `_bmad-output/implementation-artifacts/{deferred-work.md,25-4-coalesce-live-events.md}` (date corrections)

Modified:
- `packages/core/src/index.ts` (exports `backup/`)
- `scripts/package.json` (`backup:export`, `backup:import`)
- `_bmad-output/implementation-artifacts/26-8-full-export-and-import.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (gitignored)

## Change Log

- 2026-12-23: Story created.
- 2026-12-23: Implemented the full export and import (core and CLI) with tests and a real-data rehearsal (pass). Status → review.
- 2026-12-23: Code review: 16 patches applied, 3 deferred, 2 dismissed. Rehearsal re-run on the fixed code (pass). Status → done.
