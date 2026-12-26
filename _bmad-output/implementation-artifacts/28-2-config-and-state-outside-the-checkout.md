# Story 28.2: Config and state outside the checkout

Status: done

<!-- Created 2026-12-25 by bmad-create-story (overnight run on the owner's instruction). Epic 28, after ADR-P5 (Accepted). Contract: docs/design/server-deployment-spec.md §2–§5. -->

## Story

As the owner,
I want settings and app state kept apart from the git checkout, behind one resolver each,
so that a container can mount `/config`, `/state` and `/data` separately, the checkout holds only the archive, and the wizard (28.6) can write settings without touching my hand-edited toml.

## Acceptance Criteria

1. **Config folder.** `configDir(env, fallback)` in `core/src/config/paths.ts` returns `ANCESTRY_CONFIG_DIR` if set, else `fallback` (default `process.cwd()`).
   - The variable must be absolute; otherwise a clear `ConfigPathError`.
   - Every read of `.ancestry-manager.toml` goes through `readConfigToml()`:
     - in the server: `context.ts` (`data_repo_root`, `git_identity_*`, the whole text for `[blob_store]`) and `index.ts` (`[auth]`);
     - in the scripts: `shared.ts`, and the `APP_ROOT`-based readers in `backup/cli`, `blobs/{smoke,store-cli}`, `migrate/{blobs,verify-rewrite}`, with their old folder kept as the fallback.
   - With the variable unset, every caller reads exactly the file it read before.
2. **State folder.** `stateDir(dataRepoRoot, env)` returns `ANCESTRY_STATE_DIR`, or `<repo>/.ancestry-manager-state` (today).
   - When the variable is set, it must be absolute, must not equal or contain the repo root, and if inside the repo must be under `<repo>/.ancestry-manager-state`. A violation throws `StatePathError`, naming the rule.
   - **Every** state path goes through it:
     - `index.db` (`indexDatabasePath`), `auth.db`, `server.lock`, `mcp-http.json`;
     - `blob-cache` / `blob-outbox` and their overlap checks;
     - `blob-uploads.log`, `tmp/`, `upload-tmp/`, `thumbs/`, `thumbs-retired`;
     - the blob-GC fallback report, the migration marker and its reports folder;
     - backup import's state setup;
     - the scripts' lock checks (`staging/archive`, `blobs/store-cli`, `perf/baseline`).
3. **Grep guard.** A test fails if the literal `.ancestry-manager-state` appears in non-test source under `packages/*/src` or `scripts/` outside an allowlist: the resolver itself, plus places that must name the legacy folder, such as the perf sandbox's git-exclude line and comments.
4. **App-written settings.** `core/src/config/app-settings.ts` provides:
   - `readAppSettings(configDir)` / `readSecrets(configDir)` and `writeAppSettings` / `writeSecrets`:
     - written atomically at mode 0600 (temp file in the same folder, fsync, rename, then fsync the folder);
     - schema version 1 (spec §4);
     - unknown keys ignored with a warning callback;
     - invalid JSON or an unknown version throws an error naming the file, never its content.
   - `resolveSetting()` / `resolveSettings()` return `{ value, source: 'env' | 'toml' | 'app' | 'default', locked }` for each wizard field in spec §3.
   - Precedence: env > toml > app > default.
5. **Precedence wired in.**
   - **Data repo root:** `ANCESTRY_DATA_REPO_ROOT` > toml `data_repo_root` > app `data_repo_root`.
   - **Git identity:** `ANCESTRY_GIT_NAME` / `ANCESTRY_GIT_EMAIL` (new) > toml `git_identity_*` > app.
   - **Blob store:** `loadBlobStoreConfig(env, tomlText, app?)` takes the app values (`blob_store.*` plus the secrets) as the lowest layer, below env and toml.
   - `push_interval_minutes` is resolved for 28.5 (env `ANCESTRY_PUSH_INTERVAL_MINUTES`, 1–1440, default 15).
6. **`pnpm state:move --to <abs dir> [--data-repo <path>]`** (`scripts/state/move.ts`), as spec §5:
   - refuses while `server.lock` names a live process, or when the target is non-empty;
   - copies the SQLite databases with `VACUUM INTO` and the other files as they are;
   - verifies with `integrity_check` and byte counts;
   - renames the old folder to `.ancestry-manager-state.moved-<stamp>` (never deletes it);
   - prints the variable to set.
   - Tests use temp repos.
7. **Local mode unchanged.** With no new variable set, every existing test passes unchanged, and the owner's `:3000` server behaves the same after the fast-forward.
8. **Tests:**
   - resolver rules;
   - each state user follows `ANCESTRY_STATE_DIR` (index, auth, lock, MCP settings, blob cache/outbox, ledger, thumbnails), checked with a context built on a temp repo plus a separate state folder: nothing is created under `<repo>/.ancestry-manager-state`;
   - settings precedence and locked fields;
   - atomic 0600 writes;
   - the grep guard;
   - `state:move`.

## Tasks / Subtasks

- [x] T1. `core/src/config/paths.ts`: `configDir`, `stateDir`, the errors, `CONFIG_FILE_NAME`, `LEGACY_STATE_DIR_NAME`; export from `core/src/config/index.ts` (AC 1, 2).
- [x] T2. `core/src/config/settings.ts`: `readConfigToml(env, fallback)`, `readTomlTopString(text, key)` (today's flat-key semantics), `resolveSettings` (AC 1, 4, 5).
- [x] T3. `core/src/config/app-settings.ts`: the JSON files, atomic write, validation (AC 4).
- [x] T4. Switch every state path to `stateDir` (core, then server, then scripts) (AC 2).
- [x] T5. Switch every toml read to `readConfigToml`; wire in the precedence (AC 1, 5).
- [x] T6. `scripts/state/move.ts` plus the root `package.json` script (AC 6).
- [x] T7. Tests (AC 3, 8); full suite, typecheck, lint (AC 7).
- [x] T8. Docs: `docs/operating/running-natively.md` (new variables, `state:move`); spec cross-check.

## Dev Notes

- **Contract:** `docs/design/server-deployment-spec.md` §2 (volume map), §3 (settings table), §4 (JSON files), §5 (resolution). ADR-P5 decisions 3–5.
- **Do not change semantics with the variables unset.** The flat-key toml reader today matches `^key\s*=\s*"value"$` on any line; keep exactly that.
- **Cross-device moves:**
  - `upload-attachment.ts` already falls back to `copyFile` on `EXDEV` (state and repo on different mounts);
  - `blobs/cached.ts:363` handles `EXDEV` too;
  - check any other `rename` from a state temp folder into the repo.
- **Perf scripts** spawn a server on a sandbox and look for `server.lock` under the sandbox. Strip `ANCESTRY_STATE_DIR` from the child env so a global setting can't redirect a sandbox run.
- **`backup:import`** writes the state `.gitignore` and opens the index at `indexDatabasePath(target)`. With a state-dir override, import would write into the override, which may hold the live server's index. Import already refuses a running server (lock); keep using `stateDir(target)` consistently, and document that the override applies.
- **No new dependency.**
- **Secrets:** errors and logs name keys and files, never values.

### References

- `docs/design/server-deployment-spec.md` §2–§5; `architecture.md` ADR-P5
- The code list: see the 28.1 story "Every user of the state folder", plus `core/src/attachments/content.ts:52–54`, `core/src/attachments/audit.ts:380`, `core/src/migrations/blob-migration.ts:70,151`, `server/src/attachments/render-pdf-thumbnail.ts:120`

### Review Findings

Code review 2026-12-25 (three layers: Blind Hunter, Edge Case Hunter, Acceptance Auditor). Recommendations were accepted on the owner's standing instruction for the overnight run.

**Decisions (recommended option taken):**
- [x] [Review][Decision] Where the single-writer lock lives. Chosen: always in the repo's own folder (`serverLockPath`), whatever `ANCESTRY_STATE_DIR` says. A server and a CLI with different environments must still see each other. The ADR's "server.lock in /state" is corrected in spec §2.
- [x] [Review][Decision] A global `ANCESTRY_STATE_DIR` touching another repo. Chosen: the state folder records its owner (`state-owner.json`) on first use and refuses another repo.
- [x] [Review][Decision] Mixing the app-written blob store with env or toml values. Chosen: the app layer is used as a unit, and is off as soon as env or toml sets any blob-store setting (all blob fields locked).
- [x] [Review][Decision] A corrupt `server-settings.json` / `secrets.json` stops the start (kept: fail loudly rather than guess). An empty `ANCESTRY_DATA_REPO_ROOT` now counts as unset (intended, documented).

**Patches applied:**
- [x] [Review][Patch] `state:move` into a folder inside the current one recursed into itself. Refused now, both directions, compared by realpath [state-move.ts]
- [x] [Review][Patch] `state:move` held no lock. It holds the repo's server lock for the whole move [state-move.ts]
- [x] [Review][Patch] `state:move` left a half-filled target on failure. What it created is removed, and the lock is released [state-move.ts]
- [x] [Review][Patch] `state:move` rename failure after a full copy (mount point). Reported as a warning with guidance; no raw error [state-move.ts, scripts/state/move.ts]
- [x] [Review][Patch] SQLite files are found by header, not by the `.db` name. Files are copied into a 0600 file before getting their real mode [state-move.ts]
- [x] [Review][Patch] `isInsideOrEqual` treated a child named `..state` as outside. Fixed with segment-wise matching [paths.ts]
- [x] [Review][Patch] The path rules ignored symlinks and case. `realpathDeepSync`, plus case folding on macOS and Windows [paths.ts]
- [x] [Review][Patch] `readConfigToml` swallowed EACCES/EISDIR, so `[auth]` failed open. Only ENOENT means "no toml" now [settings.ts]
- [x] [Review][Patch] Relative paths: the app files require absolute paths; a relative toml `data_repo_root` resolves against `ANCESTRY_CONFIG_DIR` when set [app-settings.ts, settings.ts]
- [x] [Review][Patch] Concurrent settings saves could drop a change. Writes are serialized per file [app-settings.ts]
- [x] [Review][Patch] The perf sandbox now clears `ANCESTRY_CONFIG_DIR`, and `perf:prepare` builds the sandbox index in the sandbox's own folder [perf/baseline.ts, perf/prepare.ts]
- [x] [Review][Patch] The push interval parser silently defaulted on bad values. Strict now: digits only, quoted or bare, with an optional comment; a present but bad value throws [settings.ts]
- [x] [Review][Patch] `describeWizardFields` hid a broken `[blob_store]`. The blob fields are locked and carry `error` [settings.ts]
- [x] [Review][Patch] `Resolved<T>` gained `locked`; whitespace-only env values count as unset [settings.ts]
- [x] [Review][Patch] The read-only error code is `config-read-only` (spec §4); `state:move` takes `--repo` (`--data-repo` still accepted) [app-settings.ts, scripts/state/move.ts]
- [x] [Review][Patch] The blob migration no longer creates the repo's state folder when the state lives elsewhere [blob-migration.ts]
- [x] [Review][Patch] The grep guard also flags the `LEGACY_STATE_DIR_NAME` / `STATE_DIR_NAME` constants outside the allowlist [state-path-guard.test.ts]
- [x] [Review][Patch] Tests added: blob cache/outbox and thumbnails under `ANCESTRY_STATE_DIR`; lock seen across environments; symlink refusal; owner stamp; nested and failed move; strict interval; unreadable toml; relative toml path; serialized saves [tests]

**Deferred:**
- [x] [Review][Defer] Rewrites drop unknown keys in the app files (a newer version's keys). An unknown `version` is refused anyway; revisit if the files gain a version 2.
- [x] [Review][Defer] `state:move` doesn't preserve file ownership (run it as the user the server runs as; documented in 28.7's runbook).
- [x] [Review][Defer] AC 4 named `resolveSetting()` / `resolveSettings()`; the API is the per-setting resolvers plus `describeWizardFields` (AC wording amended here).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Full suite: 402 files passed, 2 skipped; 3577 tests passed, 33 skipped.
- Typecheck exit 0. Lint: no new errors in the changed files (counts compared with HEAD).
- Mutation checks:
  - the upload ledger built with the literal folder name → the grep guard and the state-dir test fail;
  - env and toml precedence swapped → the settings test fails.

### Completion Notes List

- `core/src/config/paths.ts`: `configDir`, `configFilePath`, `stateDir`, `statePath`, with `ConfigPathError` and `StatePathError` (rules as spec §5).
- `core/src/config/app-settings.ts`: `server-settings.json` and `secrets.json`, version 1, validated, atomic 0600 writes, errors without content, a `read-only` code.
- `core/src/config/settings.ts`:
  - `loadSettingsSnapshot`, `readConfigToml`, `readTomlTopString` (historical semantics);
  - `resolveDataRepoRoot`, `resolveGitIdentity` (new `ANCESTRY_GIT_NAME` / `ANCESTRY_GIT_EMAIL`), `resolvePushIntervalMinutes` (default 15);
  - `blobStoreAppLayer`, `describeWizardFields` (source, locked, `set` for secrets).
- `loadBlobStoreConfig(env, toml, app?)` takes the app layer as the lowest source. `loadBlobStoreConfigFromSettings()` is for the CLIs.
- Every state path now goes through `stateDir()`:
  - in core: index, auth, the blob cache/outbox and overlap checks, ledger, `tmp`/`upload-tmp`, the GC fallback report, the migration marker;
  - in the server: lock, MCP settings, thumbnails, retired marker, upload spool;
  - in the scripts: lock checks in `staging/archive` and `blobs/store-cli`, migration details.
- `backup:import` verifies a restore with a scratch index in the restored repo's **own** state folder, never in `ANCESTRY_STATE_DIR`, which could be a live server's.
- The blob migration's clean-tree check keeps using the repo's own ignored folder.
- The perf baseline clears `ANCESTRY_STATE_DIR` and `ANCESTRY_SERVER_MODE` for its sandbox server.
- Every toml read goes through `readConfigToml`, `loadSettingsSnapshot` or `configFilePath`: server `context.ts` and `index.ts`; scripts `shared.ts`, `backup/cli`, `blobs/{smoke,store-cli}`, `migrate/{blobs,verify-rewrite}`, `perf/safety` (which now also protects a repo set in the app-written settings).
- `pnpm state:move` (`scripts/state/move.ts` → core `moveStateDir`):
  - refuses while the lock is live, or for a non-empty, relative or committed target;
  - uses `VACUUM INTO` plus `integrity_check`, copies other files with their mode and checks sizes;
  - skips the lock and SQLite sidecar files;
  - renames the old folder aside.
- Tests:
  - `core/config/{paths,app-settings,settings,state-move,state-path-guard}.test.ts` (30 tests);
  - `server/state-dir-28-2.test.ts` (3 tests).
- Docs: `docs/operating/running-natively.md` (settings precedence, new variables, moving the state folder).

### File List

- packages/core/src/config/paths.ts (new)
- packages/core/src/config/app-settings.ts (new)
- packages/core/src/config/settings.ts (new)
- packages/core/src/config/state-move.ts (new)
- packages/core/src/config/index.ts
- packages/core/src/config/{paths,app-settings,settings,state-move,state-path-guard}.test.ts (new)
- packages/core/src/blobs/config.ts, packages/core/src/blobs/index.ts
- packages/core/src/index-db/database.ts
- packages/core/src/auth/store.ts
- packages/core/src/attachments/{content,audit,upload-ledger,index}.ts
- packages/core/src/migrations/blob-migration.ts
- packages/core/src/backup/import.ts
- packages/server/src/context.ts, packages/server/src/index.ts
- packages/server/src/settings/mcp-http-settings.ts
- packages/server/src/attachments/render-pdf-thumbnail.ts
- packages/server/src/routes/upload-attachment.ts
- packages/server/src/state-dir-28-2.test.ts (new)
- scripts/state/move.ts (new), scripts/package.json, package.json
- scripts/shared.ts, scripts/backup/cli.ts, scripts/blobs/{smoke,store-cli}.ts, scripts/migrate/{blobs,verify-rewrite}.ts, scripts/staging/archive.ts, scripts/perf/{baseline,safety}.ts
- docs/operating/running-natively.md

## Change Log

- 2026-12-25: Story created (ready-for-dev).
- 2026-12-25: Implemented; status review.
- 2026-12-25: Code review: 4 decisions (recommended), 18 patches, 3 deferred; status done.
