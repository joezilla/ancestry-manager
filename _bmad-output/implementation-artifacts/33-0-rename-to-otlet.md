# Story 33.0: Rename the app to Otlet: surface, repo, tools and settings

Status: review

## Story

As the owner of this app,
I want it to be called Otlet everywhere a person, an operator or an agent meets it, including its settings and package names,
so that the Claude plugin (Epic 33) and the docs site (Epic 34) ship under the final name and nothing has to be renamed twice.

## Decisions

| # | Decision | By |
|---|---|---|
| D1 | The product name is **Otlet**. In text "Otlet", in identifiers `otlet`. | Owner, 2026-12-31 |
| D2 | The docs website runs on **getotlet.com**, registered by the owner at Namecheap. The site itself is Story 34.1. | Owner, 2026-12-31 |
| D3 | Repo `joezilla/otlet`, image `ghcr.io/joezilla/otlet`, MCP server name `otlet`, plugin `plugins/otlet/`. | Follows from D1 |
| D4 | **Replaced 2027-01-02.** Rename the variables too: "I don't mind renaming variables, right now I am the only one using this software and we can change the local .env files and the Unraid setup as needed." So `ANCESTRY_*` → `OTLET_*`, `.ancestry-manager-state/` → `.otlet-state/`, `@ancestry-manager/*` → `@otlet/*`. | Owner, 2027-01-02 |
| D5 | **Replaced 2027-01-02.** Old names keep working for one release: `ANCESTRY_*` is read as a fallback with one warning per name at start (names only, never values); the old state folder is renamed once on start (refused when both exist, or while an older version runs on it); the old settings file is read when there is no new one. | Owner, 2027-01-02 |
| D6 | Still kept: the owner's data repos and the `-archive` repo, record id formats, stored data formats and format ids, MCP tool names, and the items in "Keep" below. | Owner, 2027-01-02 |
| D7 | CI publishes both `ghcr.io/joezilla/otlet` and `ghcr.io/joezilla/ancestry-manager` for now. | Owner, 2027-01-02 |
| D8 | The GitHub repo rename is done by the owner in GitHub settings, **before** `dev` with this story is merged to `main` (see task 9). | Dev, 2027-01-02: the new URLs then work the moment they reach `main`, and old URLs redirect after the rename |
| D9 | Design-system Vite aliases become `@otlet-design/*` (not `@otlet/*`): `@otlet/*` is now the package scope. | Dev, 2027-01-02 |

## Acceptance Criteria

1. **App.** No screen, dialog, tab title, accessible label or message says Rootline, ancestry-manager or ancestry_manager. The logo wordmark reads Otlet; the mark itself is unchanged.
2. **Preferences survive.** Dark mode, hidden side panels (albums, sources, history), the hidden saved-views column and the lineage anchor are still set after the update: each new `otlet.*` key takes over the old key's value once (and the old key is removed).
3. **MCP.** The server introduces itself as `otlet` with the app's real version, and its instructions say Otlet. Tool names don't change. A client already connected under another label keeps working. The branch header is `X-Otlet-Branch`; `X-Rootline-Branch` is still read.
4. **Exports.** GEDCOM files name Otlet as the source software, and default export file names start with `otlet-`. Backups made before the rename still import, and new ones keep the same format id.
5. **Image.** A push to `dev` or `main`, and a version tag, publishes the same build as `ghcr.io/joezilla/otlet` and `ghcr.io/joezilla/ancestry-manager`, each with a provenance attestation. The old name is published for at least two releases, and the CHANGELOG says when it stops.
6. **Existing servers.** A container on the old image, updated to the new one with the same folders and env file (old `ANCESTRY_*` names), starts with its users, tokens, settings and index intact. Nobody is signed out. Each old env name gets one warning in the log (no values).
7. **Env variables.** Every `ANCESTRY_<X>` is `OTLET_<X>`. Old names are copied to the new ones at start when the new one is unset (the new one wins when both are set, and the old one is reported as ignored). The mapping is documented.
8. **State folder.** On start, `<data repo>/.ancestry-manager-state/` is renamed to `.otlet-state/` in one step when only the old one exists (branch worktrees inside are repaired); with both, or while an older version's live pid holds the old lock, the server refuses with a clear message and moves nothing. Covered by tests.
9. **Settings file.** `.otlet.toml`; `.ancestry-manager.toml` is read (never renamed) when there is no new file; both present is refused.
10. **Packages.** The scope is `@otlet/*` in every package.json, import, vitest project, CI filter and the lockfile (no new dependencies).
11. **Repo.** Everything is prepared for `joezilla/otlet` (docs, template, CI); the owner's steps are in this story and in `docs/operating/moving-to-otlet.md`.
12. **Unraid.** `docker/unraid/otlet.xml` installs from the new image, with all six URLs updated. The old template file stays, pointing to the new image and template.
13. **Docs.** README, `docs/operating/*`, `docs/ui/*`, `docs/how-it-works.md`, `design/README.md` use the new name; `docs/operating/moving-to-otlet.md` explains moving from the old names. CLAUDE.md and the BMAD overrides: proposed as diffs (the owner edits them).
14. **Guard.** A test fails when an old name appears outside an explicit allowlist (CHANGELOG history, planning history, the fallback/migration code and its tests, the kept identifiers).

## Inventory (re-checked against `dev` at bb9428d, 2027-01-02)

`git grep -il 'rootline\|ancestry[-_ ]manager\|ANCESTRY_'` outside `_bmad*`, CHANGELOG, CLAUDE.md and the design handoff folder: 650 files (about 1,850 lines): `packages/server/src` 234, `packages/web/src` 205, `packages/core/src` 65, `scripts` 40, `packages/schema` 23, `docs` 30, `design` 20, `docker` 8, `.github` 3, plus root files. About 45 `ANCESTRY_*` names (list in `docs/operating/moving-to-otlet.md`).

### Rename

| Where | Before | Now |
|---|---|---|
| App brand (shell, nav drawer, About, tree, upload modal, `index.html`, fixtures) | Rootline / ancestry_manager | Otlet; `RootlineShell` → `OtletShell` (file renamed) |
| Theme | `rootlineTheme.ts`, `buildRootlineTheme`, `rootline-tokens.test.ts` | `otletTheme.ts`, `buildOtletTheme`, `otlet-tokens.test.ts` |
| Design folder and aliases | `docs/design/rootline-app/`, `@rootline/css`, `-tree-v4-css`, `-shell-css`, `-assets` | `docs/design/otlet-app/`, `@otlet-design/*` (D9) |
| Browser storage | `rootline.colorMode`, `rootline.{albums,sources,history}.panelHidden`, `rootline.tree.savedViewsHidden`, `ancestry-manager:lineage-anchor`, session `rootline:stale-chunk-reload` | `otlet.*` / `otlet:*`, carried over by `web/src/storage-rename.ts` (listed in `sideEffects`) |
| Drag type | `application/x-rootline-album` | `application/x-otlet-album` |
| Logo SVGs | wordmark and labels | Otlet |
| MCP | name `ancestry-manager`, version fixed `2.0.2`, instructions "ancestry-manager:", realm `ancestry-manager-mcp` | `otlet`, `buildInfo().version`, "Otlet:", `otlet-mcp` |
| Branch header | `X-Rootline-Branch` | `X-Otlet-Branch` (old one read, `branchHeader()`) |
| Settings snippets | client label `ancestry` | `otlet` |
| GEDCOM | `SOUR ancestry_manager`, `exports/ancestry-manager-<ts>.ged` | `SOUR Otlet`, `exports/otlet-<ts>.ged` |
| Env variables | `ANCESTRY_*` (incl. compose/script-only `APPDATA`, `IMAGE`, `PORT`, `CONTAINER`, `ENV_FILE`, test-only `ANCESTRY_TEST_*`), `ROOTLINE_SOURCEMAP` | `OTLET_*`, `OTLET_SOURCEMAP` |
| Settings file / state folder | `.ancestry-manager.toml`, `.ancestry-manager-state/` | `.otlet.toml`, `.otlet-state/` (fallbacks, D5) |
| Packages | `ancestry-manager`, `@ancestry-manager/{schema,core,server,web,scripts}` | `otlet`, `@otlet/*` |
| CI | image `…/ancestry-manager`, title, `ancestry-manager:ci`, filters | both images, `otlet:ci`, `@otlet/web` |
| Docker | Dockerfile label and ENV, compose project/container/image, `stack.env.example`, `smoke.sh`, `backup-appdata.sh`, `entrypoint.mjs` (banner, passwd entry) | `otlet`; compose and scripts fall back to old env names |
| Unraid | `docker/unraid/ancestry-manager.xml` | `docker/unraid/otlet.xml`; old file kept as a pointer |
| README images | `banner.png` and the four screenshots showed Rootline | regenerated: banner from `banner.html`; screenshots by `packages/web/scripts/readme-screenshots.mjs` from an invented scratch archive (the Reppot family, invented letters, generated placeholder pictures) on port 3996, local mode, light mode |
| Docs | README, `docs/operating/*`, `docs/ui/*`, `docs/design/*`, `docs/how-it-works.md`, `design/*`, `packages/schema/{README,SPEC}.md`, package descriptions, `project-context.md` | Otlet; new `docs/operating/moving-to-otlet.md`; CHANGELOG "Unreleased" entry |

### Keep, and why

| Identifier | Why it stays |
|---|---|
| `https://ancestry-manager.dev/schemas/...` and `/errors/...` | Schema `$id`s and problem-type URIs that code and tests compare (about 250 references), and that appear in stored files and API answers. Revisit in 34.3, when getotlet.com can serve the schemas. |
| `ancestry-manager-export` (`core/src/backup/manifest.ts`) | Backup format id: the import refuses any other, so older backups must keep it. |
| `refs/rootline-gc/`, `refs/rootline-fetch/` | Git ref namespaces already present in data repos (stored data). |
| `.ancestry-layout.json`, `.ancestry-import-in-progress`, `refs/ancestry-setup/probe-*`, `__ancestry_restore__` | Files and refs in data repos or restores (stored or in-flight data); none names the product. |
| `ancestry_record_id`, `ancestry_source_id`, `ANCESTRY_RECORD_ID_MAX` | Ancestry.com ids (record format), not the app. |
| `amt_` token prefix, `amt_session` cookie | Changing the cookie signs everyone out; agents hold `amt_` tokens. |
| MCP tool names | D6. |
| CHANGELOG entries so far, `_bmad-output` history, `design/design_handoff_rootline_person_profile/`, "Otlet 2.0"/"2.0 UI" references to Epic 32 | History. |
| `joezilla/ancestry-manager-archive`, the data repos, local folders `~/src/ancestry_manager*` | Separate repos and the owner's folders. |
| Old names inside the fallback code, compose/scripts fallbacks, `.gitignore`/`.dockerignore`, the old Unraid template, the moving page | Needed to read the old names for one release (guard allowlist). |
| The old image name in CI and docs | D7. |

## Tasks / Subtasks

- [ ] **0. Before starting** (open: the owner's trademark search; the domain is 34.1's)
  - [x] Owner: D4/D5 replaced (2027-01-02)
  - [ ] Owner: register getotlet.com (34.1, not needed here)
  - [ ] Owner: search OTLET in TMview, WIPO Global Brand Database and UKIPO, classes 9, 41, 42, 45 (only the US register checked)
- [x] **1. App surface** (AC 1, 2): brand strings, title, logo, About; storage keys with carry-over; fixtures
- [x] **2. Design system names** (AC 1): theme, shell, aliases and `docs/design/otlet-app/`
- [x] **3. Tools** (AC 3, 4): MCP name, version, instructions, realm; branch header with fallback; Settings snippets; GEDCOM; log messages
- [x] **4. Settings and state** (AC 6–9): `OTLET_*` with `ANCESTRY_*` fallback (`core/src/config/env-names.ts`, loaded first by core's entry; the container entrypoint copies too); `.otlet.toml` fallback; state folder migration (`migrateStateFolderName` in `core/src/config/paths.ts`); tests
- [x] **5. Package scope** (AC 10): `@otlet/*`, lockfile via `pnpm install`
- [x] **6. Image and deployment** (AC 5, 6, 12): CI publishes and attests both names; compose, env example, backup script, smoke test (old state folder and env name carry over), Unraid template and pointer
- [x] **7. Docs** (AC 11, 13): README, banner, operating guides, moving page, CHANGELOG, project-context; CLAUDE.md and `_bmad/custom/` proposed as diffs
- [x] **8. Guard test** (AC 14): `scripts/repo/old-names.test.ts`
- [ ] **9. Owner steps** (AC 11), in order; also in `docs/operating/moving-to-otlet.md`
  - [ ] Rename the repo on GitHub (*Settings → General*) to `otlet` **before** merging `dev` to `main`; never create a new `ancestry-manager` repo afterwards
  - [ ] Check the `main` ruleset (PR + `Test` check) under *Settings → Rules*, Actions permissions, and the Claude GitHub App's repo access
  - [ ] On each machine: `git remote set-url origin git@github.com:joezilla/otlet.git`
  - [ ] Merge `dev` → `main` (merge commit). After the first publish: GHCR package `otlet` → *Change visibility* to public; *Manage Actions access*: the `otlet` repo has write
  - [ ] Check that `https://raw.githubusercontent.com/joezilla/otlet/main/docker/unraid/otlet.xml` and the icon URL load
  - [ ] Apply the proposed CLAUDE.md and `_bmad/custom/` diffs
- [ ] **10. Switch the owner's own setup**
  - [ ] Unraid: back up `state/`, then set the container's *Repository* to `ghcr.io/joezilla/otlet:latest` with the **same** paths and variables; rename the `ANCESTRY_` keys to `OTLET_` when convenient (the log lists them)
  - [ ] `.env` and `.ancestry-manager.toml` in the local checkouts: rename when convenient
  - [ ] Optional: relabel the MCP client in Claude Code/Desktop to `otlet` (the tool prefix becomes `mcp__otlet__…`: update saved permissions and skills that name tools, including the personal person-review skill)
  - [ ] Optional: retitle the "Rootline" design artifacts on claude.ai
- [x] **11. README images** (owner, 2027-01-02: not deferred): `packages/web/scripts/readme-screenshots.mjs` builds a scratch data repo, runs the built server on it (port 3996, local mode), seeds it through the API with invented records (Reppot family over three generations, letters in a collection with three sub-collections, a parish register with evidence, an album of generated placeholder pictures, four AI proposals) and captures `app.png` (1440×900), `review.png` (1440×480), `tree.png` (1280×720), `phones.png` (two 390 px phones on 1440×960) and `banner.png`. Each image checked by eye: invented content only.
- [ ] **12. Later** (the release after next): stop publishing the old image name; remove the old template, the env/settings/state/header/storage fallbacks and their guard allowlist entries; CHANGELOG note

## Dev Notes

- **Never create a new repo called `ancestry-manager`.** It would break GitHub's redirects.
- The env copy must run before any module reads the environment: `with-transaction.ts` reads `OTLET_TX_WRITE_CONCURRENCY` at load. ES modules evaluate imports in order before the importing module's body, so the copy lives in its own module (`config/apply-env-names.ts`) imported first by `core/src/index.ts`. A test reloads core and checks the setting. Server and scripts get it through `@otlet/core`; the container entrypoint does its own copy for the folder checks it makes before the server starts.
- Test runs clear both `OTLET_*` and `ANCESTRY_*` (`test-support/clean-env.ts`); otherwise the owner's shell or `.env` with old names would leak into tests through the copy.
- Compose: every setting falls back to its old name (`${OTLET_X:-${ANCESTRY_X:-}}`). `OTLET_APPDATA` cannot: compose evaluates a nested `:?` even when the outer variable is set, so the appdata line must be renamed (the error message names both).
- The state folder rename uses the old folder's `server.lock` (pid + start time) to refuse while an older version runs; a recycled pid in a new container counts as gone (same rule as the lock itself).
- Local folders (`~/src/ancestry_manager`, `-dev`) keep their names.

### References

- [Source: _bmad-output/planning-artifacts/epics.md, Epic 33 and Epic 34]
- [Source: docs/operating/moving-to-otlet.md; docs/operating/ci-cd.md; docs/operating/unraid.md]
- [GitHub Docs: Renaming a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (Claude Code), 2027-01-02.

### Debug Log References

- **Side effect on the owner's dev server (important).** The `run.sh` watchers for this worktree (`tsx --watch` server on :3000 and `vite build --watch`) run from `~/src/ancestry_manager-dev`, not from the main checkout. After core was rebuilt, tsx restarted the owner's dev server on the new code, and it renamed the owner's data repo state folder `.ancestry-manager-state/` → `.otlet-state/` (as designed: the old lock's pid was the previous, already stopped child). The server came up `ready` with the moved state (users, tokens, index intact). The main checkout's server (old code) holds no state files and no port. **Going back to old code on that data repo requires renaming the folder back while servers are stopped** (see the moving page).
- **The owner's `vite build --watch` keeps the Vite config it started with** (aliases `@rootline/*`), so after the alias rename its rebuilds of `packages/web/dist` left `@otlet-design/css` unresolved: a blank page on :3000 and in the e2e server. Fixed for now by one correct `vite build --bypass-lock` into `packages/web/dist`; **the owner must restart `run.sh`** (otherwise the next web source change rebuilds a broken dist again).
- The web production build drops a bare `import './x'` of a module not listed in `sideEffects`: `storage-rename.ts` was added there (caught by `bundle-split.test.ts`); the built entry chunk contains the carry-over.

### Completion Notes List

- Verification (2027-01-02): `pnpm install --frozen-lockfile` ok (lockfile only renames packages); `pnpm -s build` ok except the web step, blocked by the owner's watch lock, built with `vite build --bypass-lock` (ok); `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 old warnings); `CI=1 npx vitest --run --maxWorkers=3` 510 files passed, 3 skipped; 4836 tests passed, 1 expected fail, 39 skipped; Playwright (`E2E_PORT=3997`) 338 passed, 3 skipped; Docker image built and `docker/smoke.sh` passed on port 3998, including the old-names step.

- Refreshed the inventory at bb9428d (after Epic 35); D4/D5 replaced by the owner's decision of 2027-01-02; ACs 6–10 added for env, state folder, settings file and scope.
- Bulk rename with protected tokens for the kept identifiers, then hand review of prose (capitalisation) and of every behaviour change.
- Fallbacks: env names (core, entrypoint, compose, backup script, run.sh), settings file, state folder, branch header, browser keys; each covered by tests (`rename-fallbacks.test.ts`, `acting-branch.test.ts`, `storage-rename.test.ts`, MCP identity in `server.integration.test.ts`, and the smoke test's old-name step).
- Guard: `scripts/repo/old-names.test.ts` scans every tracked or new text file and every file name.
- README screenshots and banner regenerated from an invented archive with a script kept in the repo (task 11); `eslint.config.js` gives `packages/web/scripts/*.mjs` the Node globals.
- Code review fixes (2027-01-02, see Review Findings): the image no longer bakes `OTLET_*` defaults (the entrypoint runs core's own env copy, then sets `OTLET_SERVER_MODE/CONFIG_DIR/STATE_DIR/DATA_REPO_ROOT/APP_VERSION` where unset or empty, so an old `ANCESTRY_*` override still wins); an empty value counts as unset on both sides of the env copy; compose now passes every app setting under both names (no nested fallback) so the server warns per old name (this supersedes the Dev Notes' compose line); after the state-folder rename a text file is left at `.ancestry-manager-state` (in `.git/info/exclude`) so an older version fails instead of starting empty with its own lock, and the new code reads that file as "no old folder"; an `OTLET_STATE_DIR` inside the old folder is mapped to the same place under `.otlet-state/`; branch worktrees still placed under the old folder are repaired on any start; a stale-lock hint in the refusal; identical old/new settings files are read as the new one; settings errors name the file actually read; `backup-appdata.sh` detects `otlet` then `ancestry-manager`, refuses when it finds no container, and prunes with `nullglob`; `readme-screenshots.mjs --keep` refuses a non-empty folder; `ROOTLINE_SOURCEMAP` still read; the guard checks binary file names and tracked files only.
- Verification after the review fixes (2027-01-02): see Review Findings.

#### Proposed CLAUDE.md / _bmad custom changes (owner to apply)

Not applied (CLAUDE.md and `_bmad/` are the owner's). Apply with `git apply` from the repo root after the merge, or edit by hand.

CLAUDE.md:

````diff
--- a/CLAUDE.md	2027-01-02 00:05:05
+++ b/CLAUDE.md	2027-01-02 00:05:05
@@ -4,7 +4,7 @@
 
 ## What this is
 
-**ancestry-manager** (UI name "Rootline"): a personal genealogy archive. People, sources with evidence, places, artifacts, photos, albums and collections are plain Markdown files with YAML frontmatter in a separate **data repo** (a git repository). This app reads and writes them, keeps a derived SQLite index for search and lists, and lets AI agents work in the archive over **MCP** as research peers. Agent writes to main are staged for human review; on a branch they apply at once and the branch is reviewed when merged (ADR-P6). The user's own edits in the web app apply at once.
+**Otlet** (called ancestry-manager and Rootline before the rename; repo `joezilla/otlet`): a personal genealogy archive. People, sources with evidence, places, artifacts, photos, albums and collections are plain Markdown files with YAML frontmatter in a separate **data repo** (a git repository). This app reads and writes them, keeps a derived SQLite index for search and lists, and lets AI agents work in the archive over **MCP** as research peers. Agent writes to main are staged for human review; on a branch they apply at once and the branch is reviewed when merged (ADR-P6). The user's own edits in the web app apply at once.
 
 The planning side is a BMad Method workspace (`_bmad/`, `_bmad-output/`), see the end of this file.
 
@@ -35,7 +35,7 @@
 ./run.sh                            # build, then server (tsx --watch) + web (vite build --watch) on :3000
 ```
 
-`run.sh` points at the owner's data repo and loads `.env` (blob store keys; never committed) or the file in `ANCESTRY_ENV_FILE`. After changing `packages/core`, rebuild it (`cd packages/core && npx tsc -b`) before running server code. Web builds (run.sh's watch build, Docker, CI) emit no source maps; `ROOTLINE_SOURCEMAP=1` turns them on for debugging.
+`run.sh` points at the owner's data repo and loads `.env` (blob store keys; never committed) or the file in `OTLET_ENV_FILE`. Environment variables are `OTLET_*`; the old `ANCESTRY_*` names, `.ancestry-manager.toml` and `.ancestry-manager-state/` are still read for one release (`docs/operating/moving-to-otlet.md`); don't add new uses of them (`scripts/repo/old-names.test.ts` fails on old names outside its allowlist). After changing `packages/core`, rebuild it (`cd packages/core && npx tsc -b`) before running server code. Web builds (run.sh's watch build, Docker, CI) emit no source maps; `OTLET_SOURCEMAP=1` turns them on for debugging.
 
 CI (`.github/workflows/ci.yml`) runs install, build, typecheck, lint and tests on every push and pull request; pushes to `dev`, `main` and `v*` tags also build, smoke-test and publish the Docker image to GHCR (`docs/operating/ci-cd.md`).
 
@@ -51,7 +51,7 @@
 
 ## Branches
 
-- `main`: released; CI publishes `ghcr.io/joezilla/ancestry-manager:latest`. Protected by a GitHub ruleset: changes land only through a pull request with the `Test` check green; direct pushes and force pushes are rejected.
+- `main`: released; CI publishes `ghcr.io/joezilla/otlet:latest` (and, for now, the same image as `ghcr.io/joezilla/ancestry-manager`). Protected by a GitHub ruleset: changes land only through a pull request with the `Test` check green; direct pushes and force pushes are rejected.
 - `dev` (worktree `~/src/ancestry_manager-dev`): v1.5 platform work; publishes `:dev`. To release, open a PR from `dev` to `main` (`gh pr create --base main --head dev`) and merge it with **Create a merge commit** (not rebase or squash, which rewrite the SHAs and make `dev` diverge). Then in `~/src/ancestry_manager` run `git pull`, `pnpm install --frozen-lockfile`, rebuild core, and check `curl localhost:3000/api/health`.
 
 ## BMad planning workspace
````

`_bmad/custom/*.toml`:

````diff
diff --color -ru a/_bmad/custom/bmad-agent-ux-designer.toml b/_bmad/custom/bmad-agent-ux-designer.toml
--- a/_bmad/custom/bmad-agent-ux-designer.toml	2027-01-02 00:05:12
+++ b/_bmad/custom/bmad-agent-ux-designer.toml	2027-01-02 00:05:12
@@ -1,4 +1,4 @@
-# Team override (committed). Rootline 2.0, Story 32.1: every run loads the UI rules.
+# Team override (committed). Since the 2.0 UI (Story 32.1): every run loads the UI rules.
 # Arrays append to the skill defaults, so project-context.md stays loaded.
 
 [agent]
diff --color -ru a/_bmad/custom/bmad-code-review.toml b/_bmad/custom/bmad-code-review.toml
--- a/_bmad/custom/bmad-code-review.toml	2027-01-02 00:05:12
+++ b/_bmad/custom/bmad-code-review.toml	2027-01-02 00:05:12
@@ -1,4 +1,4 @@
-# Team override (committed). Rootline 2.0, Story 32.1: every run loads the UI rules.
+# Team override (committed). Since the 2.0 UI (Story 32.1): every run loads the UI rules.
 # Arrays append to the skill defaults, so project-context.md stays loaded.
 
 [workflow]
diff --color -ru a/_bmad/custom/bmad-create-story.toml b/_bmad/custom/bmad-create-story.toml
--- a/_bmad/custom/bmad-create-story.toml	2027-01-02 00:05:12
+++ b/_bmad/custom/bmad-create-story.toml	2027-01-02 00:05:12
@@ -1,4 +1,4 @@
-# Team override (committed). Rootline 2.0, Story 32.1: every run loads the UI rules.
+# Team override (committed). Since the 2.0 UI (Story 32.1): every run loads the UI rules.
 # Arrays append to the skill defaults, so project-context.md stays loaded.
 
 [workflow]
diff --color -ru a/_bmad/custom/bmad-dev-story.toml b/_bmad/custom/bmad-dev-story.toml
--- a/_bmad/custom/bmad-dev-story.toml	2027-01-02 00:05:12
+++ b/_bmad/custom/bmad-dev-story.toml	2027-01-02 00:05:12
@@ -1,4 +1,4 @@
-# Team override (committed). Rootline 2.0, Story 32.1: every run loads the UI rules.
+# Team override (committed). Since the 2.0 UI (Story 32.1): every run loads the UI rules.
 # Arrays append to the skill defaults, so project-context.md stays loaded.
 
 [workflow]
````

### File List

About 600 files; by area:

- **New:** `packages/core/src/config/env-names.ts`, `apply-env-names.ts`, `rename-fallbacks.test.ts`; `packages/server/src/branch/acting-branch.test.ts`; `packages/web/src/storage-rename.ts`, `storage-rename.test.ts`; `scripts/repo/old-names.test.ts`; `docs/operating/moving-to-otlet.md`; `packages/web/scripts/readme-screenshots.mjs`; `docker/unraid/otlet.xml` (from the old template).
- **Moved:** `web/src/shell/RootlineShell*` → `OtletShell*`; `web/src/theme/rootlineTheme*`, `rootline-tokens.test.ts` → `otletTheme*`, `otlet-tokens.test.ts`; `docs/design/rootline-app/` → `docs/design/otlet-app/`.
- **Behaviour:** `core/src/config/paths.ts`, `core/src/config/index.ts`, `core/src/index.ts`, `server/src/mcp.ts`, `server/src/mcp-text-format.ts`, `server/src/branch/acting-branch.ts`, `server/src/mcp-tools/register.ts`, `web/src/main.tsx`, `web/package.json` (`sideEffects`), `web/src/bundle-split.test.ts`, `web/src/features/settings/McpSettingsPanel.tsx`, `test-support/clean-env.ts`, `docker/entrypoint.mjs`, `docker/docker-compose.yml`, `docker/backup-appdata.sh`, `docker/smoke.sh`, `.github/workflows/ci.yml`, `run.sh`, `.gitignore`, `.dockerignore`.
- **Renames only (names, env variables, scope, comments):** `packages/{core,server,web,schema}/**`, `scripts/**`, `eslint.config.js`, the package.json files, `pnpm-lock.yaml`, `docker/Dockerfile`, `docker/stack.env.example`, `docker/unraid/ancestry-manager.xml` (now a pointer).
- **Docs and design:** README, CHANGELOG, `docs/**`, `design/**`, `.github/readme/*` (banner and four screenshots), `packages/schema/{README.md,spec/SPEC.md}`, `_bmad-output/project-context.md`.
- **Proposed, not applied:** CLAUDE.md and `_bmad/custom/*.toml` diffs (in Completion Notes above).
- **Also in the commit, not part of this story:** `_bmad-output/planning-artifacts/epics.md` (+46 lines, Epic 37 / Story 37.1 upload outbox planning).
- **Code review fixes:** `docker/Dockerfile`, `docker/entrypoint.mjs`, `docker/docker-compose.yml`, `docker/backup-appdata.sh`, `docker/smoke.sh`, `packages/core/src/config/{env-names.ts,paths.ts,settings.ts,rename-fallbacks.test.ts}`, `packages/web/scripts/readme-screenshots.mjs`, `packages/web/vite.config.ts`, `scripts/repo/old-names.test.ts`, `scripts/docker/backup-appdata.test.ts` (new), `docs/operating/{moving-to-otlet.md,unraid.md}`, `docs/design/server-deployment-spec.md`, `CHANGELOG.md`, `.gitignore`, `_bmad-output/project-context.md`.

## Change Log

- 2026-12-31: story created; replaces "Rename the public surface to Rootline".
- 2027-01-02: refreshed against bb9428d; D4/D5 replaced (rename variables, state folder and scope, with one-release fallbacks); implemented; status review.
- 2027-01-02: code review (blind, edge, acceptance): 26 findings after dedupe; 21 patched (2 with a deferred remainder) plus one smoke-test race found while verifying, 2 deferred, 3 dismissed (Review Findings).

### Review Findings

Code review of cee4ac1 (2027-01-02): Blind Hunter (`blind`), Edge Case Hunter (`edge`) and Acceptance Auditor (`audit`), deduplicated. The owner pre-approved applying all patches.

- [x] [Review][Patch] Backup retention `ls` of two globs fails under `set -euo pipefail` when one matches nothing, so every run exits non-zero after writing the archive [docker/backup-appdata.sh] (blind 1, edge 1). Globs expand with `nullglob` into an array; `ls -1t` only runs when there are more than `keep`. Test: `scripts/docker/backup-appdata.test.ts` (fails on the old script).
- [x] [Review][Patch] Default container name `otlet` misses an existing `ancestry-manager` container, and a missing container meant archiving a live database silently [docker/backup-appdata.sh] (blind 2, edge 8). Now `OTLET_CONTAINER`, else `otlet`, else `ancestry-manager` with a warning; no container found (or a named one missing) exits 2 without archiving. Tested with a stand-in `docker`.
- [x] [Review][Patch] Image-baked `OTLET_SERVER_MODE/CONFIG_DIR/STATE_DIR/DATA_REPO_ROOT/APP_VERSION` beat a user's `ANCESTRY_*` override [docker/Dockerfile, docker/entrypoint.mjs] (blind 3, edge 5, audit F1). No longer baked; the entrypoint runs core's `applyPreOtletEnvNames` and then applies those defaults where unset or empty (`IMAGE_APP_VERSION` carries the build version). Smoke: `-e OTLET_STATE_DIR= -e ANCESTRY_STATE_DIR=/state/old-name-probe` writes `auth.db` there and warns.
- [x] [Review][Patch] An empty `OTLET_X` blocked a set `ANCESTRY_X`, against the app's empty = unset rule; blank old names were copied and warned about (noise from the old Unraid template) [packages/core/src/config/env-names.ts, docker/entrypoint.mjs] (blind 4, edge 6, audit F12). Both sides treat empty or blank as unset; unit test.
- [x] [Review][Patch] `OTLET_STATE_DIR` inside `<repo>/.ancestry-manager-state/` was refused after the rename [packages/core/src/config/paths.ts] (blind 5, edge 4, audit F10). Mapped to the same place under `.otlet-state/` with one warning; unit test.
- [x] [Review][Patch] The "older version running" check cannot see a server in another container, and a pid-only stale lock whose pid was recycled refused forever [packages/core/src/config/paths.ts, docs/operating/moving-to-otlet.md] (blind 6, edge 9). The refusal now says to delete the old `server.lock` when no older version runs; the moving page documents the pid-namespace limit (stop the old container first). Remainder deferred (host or container id in the lock).
- [x] [Review][Patch] Split-brain after the rename: an older version started on the same repo created a fresh `.ancestry-manager-state/` with its own lock (and no users); rollback then "both folders" [packages/core/src/config/paths.ts] (blind 7, edge 2). After the rename a text file is left at the old path (and added to `.git/info/exclude`): an older version's `mkdir` of its state folder fails, so it cannot start. The new code treats that file as no old folder. Rollback steps on the moving page: delete the file, rename back, `git worktree repair`. Unit test (old code's `mkdirSync` throws; next start is not "both"); smoke checks the file.
- [x] [Review][Patch] `readme-screenshots.mjs --keep <folder>` deleted the folder recursively; `--keep` with no folder threw [packages/web/scripts/readme-screenshots.mjs] (blind 8, audit F11). A non-empty existing folder or a missing argument exits 2; the script never clears a folder it did not create. Checked by hand.
- [x] [Review][Patch] Race: a process seeing the old folder, then the new one (renamed in between by another) refused with "both" [packages/core/src/config/paths.ts] (blind 9). The old folder is re-checked after the new one.
- [x] [Review][Patch] Worktree repair ran only in the process that renamed; a rename by hand was never repaired [packages/core/src/config/paths.ts] (blind 12, edge 3). On the first state path per repo and process, worktrees whose git admin `gitdir` still names the old folder are repaired (no git call otherwise). Unit test with a hand-renamed folder (prunable before, clean after).
- [x] [Review][Patch] Both settings files present throws even for an identical copy (the rollback-safe upgrade) [packages/core/src/config/paths.ts] (blind 13, edge 11). Byte-identical files: the new one is read, one warning. Different files are still refused.
- [x] [Review][Patch] Settings errors named `.otlet.toml` when the old file was the one read [packages/core/src/config/settings.ts] (edge 10, audit F9). The snapshot records the file name read; unit test.
- [x] [Review][Patch] `ROOTLINE_SOURCEMAP` renamed with no fallback [packages/web/vite.config.ts] (edge 12). Read for one more release.
- [x] [Review][Patch] Stale names: `project-context.md` (`.ancestry-manager.toml`, `ROOTLINE_SOURCEMAP`, `ancestry_manager`), `.gitignore` comment naming a missing `docker/otlet.env.example` (edge 14). Fixed; CLAUDE.md is the owner's (proposal in Completion Notes).
- [x] [Review][Patch] Compose mapped old names silently, so compose users never saw the deprecation warning [docker/docker-compose.yml] (edge 7, audit F7). Every app setting is passed under both names; the server copies and warns. Checked with `docker compose config`.
- [x] [Review][Patch] Proposed CLAUDE.md and `_bmad/custom` diffs were only in a scratch folder (audit F3). Copied into Completion Notes (not applied).
- [x] [Review][Patch] CHANGELOG did not say when the old image name stops (audit F4). Now: published with this release and the next one, stops with the release after next (CHANGELOG and moving page).
- [x] [Review][Patch] Unrelated Epic 37 planning in the rename commit (audit F5). Named in the File List (the commit is not rewritten here).
- [x] [Review][Patch] Task 0 checked with open owner subtasks (audit F6). Unchecked.
- [x] [Review][Patch] Guard weaknesses: a binary file was skipped before its name was checked; untracked notes failed local runs [scripts/repo/old-names.test.ts] (audit F8 a, b). File names are checked first; only tracked files are scanned (what CI sees). Remainder (whole-file allowlists) deferred.
- [x] [Review][Patch] Moving page said `ANCESTRY_TEST_*` had no fallback (audit F9). Corrected (copied like the others); also documents empty = unset, the entrypoint defaults, the tombstone, rollback, compose warnings, backup detection and the duplicate MCP entry.
- [x] [Review][Patch] (found while verifying) `docker/smoke.sh` checked the log with `docker logs | grep -q`, which fails under `pipefail` when grep stops early (SIGPIPE); the warning now comes earlier in the log (entrypoint), which made it fail intermittently. The log is read into a variable first.
- [x] [Review][Defer] The Settings panel's MCP label `otlet` gives new tool names (`mcp__otlet__*`) that existing allowlists and skills keyed on `mcp__ancestry__*` don't match; re-running the command adds a second server (blind 14, edge 15). Explained on the moving page; no code change.
- [x] [Review][Defer] Every `ANCESTRY_*` variable is copied, including ones the app never read (edge 13). Noise only, and the fallback goes after one release; an allowlist from cee4ac1^ would risk missing a name.
- [x] [Review][Dismiss] Env copy runs only when core's entry loads (blind 10): the edge hunter checked the load order (apply-env-names is the entry's first import; server and scripts import the entry), and the container entrypoint now calls the same function.
- [x] [Review][Dismiss] Compose `OTLET_APPDATA` has no fallback (blind 11): compose evaluates a nested `${ANCESTRY_APPDATA:?…}` even when `OTLET_APPDATA` is set (checked with `docker compose config`), so the required check cannot sit inside a fallback. Documented in compose, env example and the moving page.
- [x] [Review][Dismiss] Process: the dev run migrated the owner's real data repo (audit F2): already recorded in the Debug Log. **Owner action:** that repo was renamed by the earlier build, so it has no note file at `.ancestry-manager-state`; until `main` has the rename, do not start the main checkout's server on it, or create the file by hand (`echo "renamed to .otlet-state" > <data repo>/.ancestry-manager-state`) so the old code refuses to start.

Verification after the fixes (lane-c worktree, 2027-01-02): `pnpm -s build` ok; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (the 4 old warnings); `CI=1 npx vitest --run --maxWorkers=3` 511 files passed, 3 skipped; 4844 tests passed, 1 expected fail, 43 skipped; Playwright (`E2E_PORT=3993`) 337 passed, 3 skipped, 1 failed under load (`code-split.spec.ts` stale-chunk reload timing; `code-split.spec.ts` alone then passed 32/32); Docker image built and `docker/smoke.sh` passed twice in a row on port 3992 (old-name step, the note file, and the new old-name-override step); `scripts/docker/backup-appdata.test.ts` 6 passed (5 of them fail against the script at cee4ac1).

