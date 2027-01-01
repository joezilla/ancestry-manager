# Story 33.0: Rename the app to Otlet: surface, repo and tools

Status: ready-for-dev

## Story

As the owner of this app,
I want it to be called Otlet everywhere a person, an operator or an agent meets it,
so that the Claude plugin (Epic 33) and the docs site (Epic 34) ship under the final name and nothing has to be renamed twice.

## Decisions

| # | Decision | By |
|---|---|---|
| D1 | The product name is **Otlet**. In text "Otlet", in identifiers `otlet`. | Owner, 2026-12-31 |
| D2 | The docs website runs on **getotlet.com**, registered by the owner at Namecheap. The site itself is Story 34.1. | Owner, 2026-12-31 |
| D3 | Repo `joezilla/otlet`, image `ghcr.io/joezilla/otlet`, MCP server name `otlet`, plugin `plugins/otlet/`. | Follows from D1 |
| D4 | `ANCESTRY_*` variables, `.ancestry-manager-state/`, the `@ancestry-manager/*` scope, the `-archive` repo and the data repos keep their names. | Carried over from the earlier 33.0 |
| D5 | The other identifiers under "Keep" below also stay. | Proposed, confirm before starting |

## Acceptance Criteria

1. **App.** No screen, dialog, tab title, accessible label or message says Rootline, ancestry-manager or ancestry_manager. The logo wordmark reads Otlet; the mark itself is unchanged.
2. **Preferences survive.** Dark mode, hidden side panels, the hidden saved-views column and the lineage anchor are still set after the update: each new `otlet.*` key takes over the old key's value once.
3. **MCP.** The server introduces itself as `otlet` with the app's real version, and its instructions say Otlet. Tool names don't change. A client already connected under another label keeps working without changes.
4. **Exports.** GEDCOM files name Otlet as the source software, and default export file names start with `otlet-`. Backups made before the rename still import, and new ones keep the same format id.
5. **Image.** A push to `dev` or `main`, and a version tag, publishes the same build as `ghcr.io/joezilla/otlet` and `ghcr.io/joezilla/ancestry-manager`. The new package is public. The old name is published for at least two releases, and the CHANGELOG says when it stops.
6. **Existing servers.** A container on the old image, updated to the new one with the same folders and env file, starts with its users, tokens, settings and index intact. Nobody is signed out.
7. **Repo.** `joezilla/otlet` is the repo. Old web and git URLs redirect, CI is green on `dev` and `main`, and the ruleset on `main` still applies.
8. **Unraid.** `docker/unraid/otlet.xml` installs from the new image, with all six URLs updated. The old template file stays, pointing to the new one.
9. **Docs.** README, `docs/operating/*`, `docs/ui/*`, `docs/how-it-works.md`, `design/README.md`, CLAUDE.md and the BMAD overrides use the new name. `docs/operating/` has a short page on moving from the old name.
10. **Guard.** A test fails when an old name appears outside an explicit allowlist (the "Keep" table, CHANGELOG history, planning history).

## Inventory (checked against `dev` at 020be58, 2026-12-31)

### Rename

| Where | Today | Becomes |
|---|---|---|
| `packages/web/index.html` | title `ancestry_manager` | `Otlet` |
| `web/src/shell/RootlineShell.tsx` (+ test, CSS, `__fixtures__/local-mode-*`), `NavDrawer.tsx` | brand text, aria-label, component name | `Otlet`, `OtletShell` |
| `web/src/features/about/AboutDialog.tsx` | "About Rootline", "ancestry-manager, a personal genealogy archive" | Otlet |
| `features/tree/TreeExplorer.tsx`, `features/person/modals/SourceUploadModal.tsx` | brand in text | Otlet |
| `web/src/theme/rootlineTheme.ts`, `rootline-tokens.test.ts` | `rootlineTheme`, `buildRootlineTheme` | `otletTheme`, `buildOtletTheme` |
| `vite.config.ts`, `vitest.config.ts` and importers | `@rootline/*` aliases | `@otlet/*` |
| `docs/design/rootline-app/` | folder; **the build imports `shell.css` and `tree-v4.css` from it** | `docs/design/otlet-app/` (move with the aliases) |
| `color-mode.ts`, `AlbumsPage.tsx`, `CollectionsPage.tsx`, `TreeExplorer.tsx`, `use-lineage-path.ts` | `rootline.*` and `ancestry-manager:lineage-anchor` storage keys | `otlet.*`, old value carried over (AC 2) |
| `features/albums/album-tree.ts` | drag type `application/x-rootline-album` | `application/x-otlet-album` |
| `design/assets/logo.svg`, `logo-mark.svg` | wordmark and labels | Otlet |
| `packages/server/src/mcp.ts` | name `ancestry-manager`, version fixed at `2.0.2` while the app is 2.1.0 | `otlet`, version from `appVersion()` |
| `server/src/mcp-text-format.ts` | instructions open with "ancestry-manager:" | Otlet |
| `server/src/transport/streamable-http.ts` | realm `ancestry-manager-mcp` (2 places) | `otlet-mcp` |
| `server/src/context.ts`, `index.ts`, `git-sync/deploy-key.ts` | log messages, example paths, default key comment | Otlet |
| `web/src/features/settings/McpSettingsPanel.tsx` | client label `ancestry` in both snippets | `otlet` |
| `core/src/gedcom/emitter-7.ts`, `operations/export-gedcom-7.ts`, `mcp-tools/register.ts` | `SOUR ancestry_manager`, `exports/ancestry-manager-<ts>.ged` | `Otlet`, `exports/otlet-<ts>.ged` |
| `package.json` (root) | `ancestry-manager` | `otlet` (package scope stays, D4) |
| `.github/workflows/ci.yml` | `IMAGE`, image title, `ancestry-manager:ci` | both image names published |
| `docker/`: Dockerfile label, compose, `stack.env.example`, `smoke.sh`, `backup-appdata.sh`, `entrypoint.mjs` | image, container and project names, default appdata path | `otlet` for new installs |
| `docker/unraid/ancestry-manager.xml` | template name and six URLs | `docker/unraid/otlet.xml` |
| `.github/readme/` | `banner.html`, `banner.png` and screenshots show the old brand | regenerated, from invented records only |
| README, CLAUDE.md, `docs/`, `design/README.md`, `design/SKILL.md`, `packages/schema/README.md`, `SPEC.md`, package descriptions, `_bmad/custom/*`, `project-context.md` | old names | Otlet |

### Keep, and why

| Identifier | Why it stays |
|---|---|
| `.ancestry-manager-state/` | Holds `auth.db`, `index.db` and `server.lock`. An old and a new build on the same data repo must find the same lock, or both will write at once. `state-path-guard.test.ts` pins it. |
| `.ancestry-manager.toml` | Every existing install has one. |
| `ANCESTRY_*` env vars (about 45 names) | Renaming them breaks the Unraid env file and `.env`. The word describes the app and isn't the brand. An `OTLET_*` alias can be a later story. |
| `ancestry-manager-export` (`core/src/backup/manifest.ts`) | The import refuses any other format id, so old backups would stop importing. |
| `amt_` token prefix, `amt_session` cookie | Changing the cookie signs everyone out; agents hold `amt_` tokens. |
| `@ancestry-manager/*` packages | About 350 references, none visible to users and none published to npm. |
| `https://ancestry-manager.dev/schemas/...` and `/errors/...` | Ids that code and tests compare (about 180 references), not links. Revisit in 34.3, when getotlet.com can serve the schemas. |
| CHANGELOG entries so far, `_bmad-output` history, `design/design_handoff_rootline_person_profile/`, "Rootline 2.0" in story references | History. |
| `joezilla/ancestry-manager-archive`, data repos | Separate repos (D4). |

## Tasks / Subtasks

- [ ] **0. Before starting**
  - [ ] Owner: confirm D5
  - [ ] Owner: register getotlet.com
  - [ ] Owner: search OTLET in TMview, the WIPO Global Brand Database and UKIPO, classes 9, 41, 42 and 45 (only the US register has been checked)
  - [ ] Merge or park `feature/29-4-branches` and `fix/source-local-pdf-wins` first; this story touches many of the same files
- [ ] **1. App surface** (AC 1, 2): brand strings, title, logo, About; storage keys with carry-over; update fixtures
- [ ] **2. Design system names** (AC 1): theme, shell, aliases and `docs/design/otlet-app/`, in one commit so the build never breaks
- [ ] **3. Tools** (AC 3, 4): MCP name, version and instructions; Settings snippets; GEDCOM; log messages
- [ ] **4. Image and deployment** (AC 5, 6, 8): CI publishes both names; compose, env example, smoke test, Unraid template and pointer
- [ ] **5. Docs** (AC 9): README, banner, screenshots, operating guides, "Moving from ancestry-manager" page, CHANGELOG
- [ ] **6. Guard test** (AC 10)
- [ ] **7. Rename the repo** (AC 7), after 1 to 6 are on `main`
  - [ ] Owner: GitHub, Settings, rename to `otlet`; check the ruleset, Actions permissions and the Claude GitHub App
  - [ ] Owner: set the `ghcr.io/joezilla/otlet` package to public and link it to the repo
  - [ ] On each machine: `git remote set-url origin https://github.com/joezilla/otlet` (or the SSH form)
  - [ ] Check that the raw.githubusercontent.com template and icon URLs work under the new name
- [ ] **8. Switch the owner's own setup**
  - [ ] Back up `state/`, then point the Unraid container at the new image with the **same** appdata paths
  - [ ] Optional: change the MCP label in Claude Code and Claude Desktop to `otlet`. This changes the tool prefix (`mcp__ancestry__...`), so update saved permissions and any skill that names the tools, including the personal person-review skill
  - [ ] Optional: retitle the "Rootline" design artifacts on claude.ai
- [ ] **9. Later:** stop publishing the old image name after two releases; remove the old template

## Dev Notes

- **Never create a new repo called `ancestry-manager`.** It would break GitHub's redirects.
- Local folders (`~/src/ancestry_manager`, `-dev`) can keep their names. To move one that has worktrees, use `git worktree move`, or `git worktree repair` afterwards.
- Don't run a blanket find and replace. The Keep table lists names that are live state or compared as ids.
- `docker/smoke.sh` checks for `.ancestry-manager-state/server.lock`. That line stays.
- AC 6 test: start the old image on scratch folders, create a user and a token, swap the image, then check sign-in, the token and `/api/health`.
- Project rules apply: tests, lint and typecheck green; UI text follows `docs/ui/voice-and-iconography.md`; no real family data in screenshots or fixtures.
- Known name neighbour: otlet.app is an investor-relations tool, a different field. otlet.com and otlet.ai are registered to others.

### References

- [Source: _bmad-output/planning-artifacts/epics.md, Epic 33 and Epic 34]
- [Source: _bmad-output/planning-artifacts/research/reports/Product name options round 2.md]
- [Source: docs/operating/ci-cd.md; docs/operating/unraid.md]
- [GitHub Docs: Renaming a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-31: story created; replaces "Rename the public surface to Rootline".
