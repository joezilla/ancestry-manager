# CLAUDE.md

Guidance for Claude Code (claude.ai/code) in this repository.

## What this is

**Otlet** (called ancestry-manager and Rootline before the rename; repo `joezilla/otlet`): a personal genealogy archive. People, sources with evidence, places, artifacts, photos, albums and collections are plain Markdown files with YAML frontmatter in a separate **data repo** (a git repository). This app reads and writes them, keeps a derived SQLite index for search and lists, and lets AI agents work in the archive over **MCP** as research peers. Agent writes to main are staged for human review; on a branch they apply at once and the branch is reviewed when merged (ADR-P6). The user's own edits in the web app apply at once.

The planning side is a BMad Method workspace (`_bmad/`, `_bmad-output/`), see the end of this file.

## Layout

pnpm monorepo (`pnpm@9.15.9`, Node 24 from `.nvmrc`):

| Package | What |
|---|---|
| `packages/schema` | JSON Schemas for every record type (`spec/json-schema/`) and the data spec `spec/SPEC.md` |
| `packages/core` | Data access: canonical store (read/write entity files), `withTransaction`, staging (propose/approve/reject), git, derived SQLite index (`src/index-db/`, `schema.sql`), blob store (R2/S3, local), auth store, config |
| `packages/server` | Fastify 5 HTTP API and the MCP server (stdio and streamable HTTP at `/mcp`); operations registry (`src/operations/`), routes (`src/routes/`), permissions (`src/auth/permissions.ts`) |
| `packages/web` | React 19 + MUI 9 single-page app (Vite), served by the server from `packages/web/dist` |
| `scripts` | CLIs: index rebuild, backup export/import, blob migration, auth users and tokens |
| `docker/` | Image, compose file, smoke test, Unraid template |
| `plugins/otlet` | Claude plugin: MCP wiring (`.mcp.json`, address and token from the user's plugin settings) and skills; marketplace at `.claude-plugin/marketplace.json` (`docs/operating/claude-plugin.md`) |
| `docs/` | Operating guides (`docs/operating/`), design specs (`docs/design/`), UI conventions (`docs/ui/`) |

## Commands

Always on Node 24: `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use` (better-sqlite3 is native; another Node ABI breaks it).

```bash
pnpm install --frozen-lockfile
pnpm build                          # every package (core must be built for server/web to typecheck)
pnpm typecheck                      # silent on failure: judge it by the exit code
pnpm lint                           # CI gates on it
npx vitest --run --maxWorkers=4     # full suite; one file: npx vitest --run path/to/file.test.ts
./run.sh                            # build, then server (tsx --watch) + web (vite build --watch) on :3000
```

`run.sh` points at the owner's data repo and loads `.env` (blob store keys; never committed) or the file in `OTLET_ENV_FILE`. Environment variables are `OTLET_*`; the old `ANCESTRY_*` names, `.ancestry-manager.toml` and `.ancestry-manager-state/` are still read for one release (`docs/operating/moving-to-otlet.md`); don't add new uses of them (`scripts/repo/old-names.test.ts` fails on old names outside its allowlist). After changing `packages/core`, rebuild it (`cd packages/core && npx tsc -b`) before running server code. Web builds (run.sh's watch build, Docker, CI) emit no source maps; `OTLET_SOURCEMAP=1` turns them on for debugging.

CI (`.github/workflows/ci.yml`) runs install, build, typecheck, lint and tests on every push and pull request; pushes to `dev`, `main` and `v*` tags also build, smoke-test and publish the Docker image to GHCR (`docs/operating/ci-cd.md`).

## How changes are made

- **Record types**: one schema per type, an ID prefix (`P-`, `S-`, `AR-`, `PL-`, `AT-`, `AL-`, `PH-`, `CL-`, …, see `packages/core/src/ids/`), a folder (`canonical-store/paths.ts`) and a validator entry. Schema changes are additive where possible; new optional fields get **no `default`** (AJV `useDefaults` would add them to every file on its next write).
- **Writes** go through the operations registry: `parseArgs` → `validateAsync` → optional `existing` (answers `unchanged`/`exists`/`already_proposed` instead of staging a duplicate) → `buildPayload` → `apply` inside a transaction (one write lock per checkout, ADR-P3). Over MCP a registry write is staged on main and applied at once on a branch; to-dos, uploads, batch start/end and the export are never staged. MCP tools are entries in `src/mcp-tools/tool-table.ts`. The web app sends `direct_execute: true` on routes registered with `allowDirect`. A personal token's `direct_execute` applies only if the token can `approve`; a write-only token's is staged, like its MCP writes (Story 35.2, `auth/direct-write-policy.ts`). Every write carries provenance, and a token's writes (direct, staged, approvals, to-dos) are recorded as the token (agent + user, `Via-Token`), never as a person. Deleting records is web-only (no delete tools over MCP; `delete_conclusion` only removes one fact from a person and is staged like any write); over HTTP a token needs `approve` to delete. The write path step by step: `architecture.md` § Write pipeline (as built).
- **Index**: derived tables are rebuilt from the files (`pnpm index:rebuild`); new tables go in `schema.sql` (`CREATE TABLE IF NOT EXISTS`), are filled by `upsert.ts` and cleared in `rebuild.ts`.
- **Routes and MCP tools** must be listed in `src/auth/permissions.ts`, and (unless they only read) in the branch-write policy's table (`src/auth/branch-write-policy.ts`: which ref they act on and how they change main; the one place branch, workspace and read-only rules are decided); tests pin the full MCP tool list (`server.integration.test.ts`) and the local-mode route list (`auth/local-mode-routes.txt`).
- **Plugin**: skills name MCP tools by their bare names; renaming or removing a tool, or changing its arguments, means updating `plugins/otlet/skills` in the same change (`mcp-tools/claude-plugin.test.ts` fails otherwise). The plugin version moves with the app version; a plugin-only fix between releases needs a patch bump, or installed copies never update. Skills approve, reject or merge only when the user asks.
- **UI**: every screen follows `docs/ui/ui-rules.md` (one menu per destination; URL state through `useUrlState`, push vs replace; names first with the ID behind `IdCopy`; works from 360 px; tokens and Material Symbols only). Lint checks what it can (as errors); Playwright checks phone widths. BMAD story, dev and review runs load the file.
- **Comments** explain why, not history: no story or review markers (`Story 12.3`, `Review 35.2`, `AC4`) in non-test source comments; guarded by `packages/core/src/comment-markers.test.ts` and `scripts/repo/comment-markers.test.ts`.
- **Privacy**: the data repo holds real family data. Never print names or file contents from it in logs, commits or tests; ids appear only as short codes (the logger prints `P-#3f9a1c2b`, see `packages/core/src/redact/`), never raw. Use invented names in fixtures.

## Branches

- `main`: released; CI publishes `ghcr.io/joezilla/otlet:latest` (and, for now, the same image as `ghcr.io/joezilla/ancestry-manager`). Protected by a GitHub ruleset: changes land only through a pull request with the `Test` check green; direct pushes and force pushes are rejected.
- `dev` (worktree `~/src/ancestry_manager-dev`): v1.5 platform work; publishes `:dev`. To release, open a PR from `dev` to `main` (`gh pr create --base main --head dev`) and merge it with **Create a merge commit** (not rebase or squash, which rewrite the SHAs and make `dev` diverge). Then in `~/src/ancestry_manager` run `git pull`, `pnpm install --frozen-lockfile`, rebuild core, and check `curl localhost:3000/api/health`.

## BMad planning workspace

`_bmad/` holds the BMad Method v6 scaffolding (workflows exposed as skills in `.claude/skills/`, e.g. `/bmad-help`, `/bmad-create-story`, `/bmad-dev-story`, `/bmad-code-review`). Planning artifacts live in `_bmad-output/planning-artifacts/` (PRD, architecture, `epics.md`), stories and `sprint-status.yaml` (gitignored) in `_bmad-output/implementation-artifacts/`, and the rules digest in `_bmad-output/project-context.md`. Only edit config under `_bmad/custom/`; everything else in `_bmad/` is regenerated by the installer. For "what next" questions, run `/bmad-help`.
