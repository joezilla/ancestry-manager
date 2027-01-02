# Story 33.5: Wrap-up: every doc and getotlet.com say the same

Status: review

<!-- Created 2027-01-02 by bmad-create-story on lane-k (from dev at bb7ba00). Source: epics.md Epic 33 (owner decisions 2026-12-31, cross-cutting ACs, Story 33.5), Stories 33.1-33.3 (Completion Notes, open questions), deferred-work.md (33-0 to 33-3 sections), docs/ui/ui-rules.md, docs/ui/voice-and-iconography.md, the Settings MCP panel (packages/web/src/features/settings/McpSettingsPanel.tsx + test), e2e/screens.spec.ts, the site repo joezilla/getotlet.com (src/content/docs/docs/ai/*, reference/mcp-tools.md and its generator scripts/gen-mcp-tools.mjs, src/pages/index.astro, NOTES-FOR-OWNER.md, .github/workflows/deploy.yml). The sprint-status key is 33-5-wrap-up-docs-and-getotlet. -->

## Story

As someone setting up Otlet with Claude,
I want the repo docs, the README, the app's Settings and getotlet.com to describe the plugin the same way,
so that whichever I read first, the steps work.

## Owner decisions (binding, epics.md Epic 33, 2026-12-31 and 2027-01-02)

- MCP over HTTP with an address and bearer token the user supplies at install (token stored as sensitive). Writes stay staged; the agent approves or rejects only when the user asks in the session. A CI test keeps the skills in step with the server's tool list.
- Cross-cutting: root README "Agentic research with Claude" stays current; no real family data, personal paths or ids; AI as a research peer; every tool a skill or doc names exists on the server (drift guard `packages/server/src/mcp-tools/claude-plugin.test.ts`, which also scans the plugin README, the guide, README and CHANGELOG for secrets and private addresses).
- 33.5 scope: repo docs, the Settings MCP panel install lines (deferred from 33.1, open question 6), getotlet.com *Working with AI* pages + MCP tools and skills reference + landing page.
- CLAUDE.md plugin rules: already applied on dev (4713409) with the owner's OK. Not edited here.
- Retiring the owner's own `person-review` project skill: the owner decides separately (outside the repo). Not done here; only noted.

## Story decisions (this run)

| # | Decision | Why |
|---|---|---|
| D1 | Plugin version stays 3.0.0. Docs say installed copies update only when the plugin version changes (a 3.0.1 release is a separate step). | Brief; 33.1 S5 and deferred-work 33-2 "Plugin version bump". |
| D2 | Settings panel: a new "Claude Code plugin" block above the existing snippets, with a copy block for the two `/plugin` lines and a copy block for the server address (the panel's MCP URL without `/mcp`), then a short line on where the token comes from and where Claude Code keeps it. The plugin block never shows a token, not even a freshly generated one (the existing `claude mcp add` snippet keeps its current behaviour). | The plugin asks for the token itself and keeps it in the keychain; putting it on screen next to the install lines would invite pasting it into a chat or a shell. |
| D3 | The existing snippets stay, under "Or add the server by hand". The Claude Desktop snippet is left as it is; 33.4 (lane j) may change it, and the Desktop wording is reconciled after merging dev. | Keeps the diff small where 33.4 works. |
| D4 | The site's MCP tools page stays generated. The generator gains a Skills section, read from the plugin's SKILL.md frontmatter when run with `--from <app checkout>` and kept in `data/plugin-skills.json`. | One source of truth, like the tools list. |
| D5 | Claude Desktop and claude.ai sections of `docs/operating/claude-plugin.md` are 33.4's. This story adds them only after 33.4 is on dev (merge dev, then reconcile README, guide and site); otherwise it leaves a TODO list in the Completion Notes. | Brief; parallel lane. |
| D6 | The site's `pnpm-lock.yaml` stays untracked: the site's CI (`deploy.yml`) installs with `npm ci` from `package-lock.json` (commit 7d8ec2d dropped the pnpm lock on purpose). | Checked in the workflow. |
| D7 | Desktop troubleshooting facts (owner, 2027-01-02) go on the site's Claude plugin page and, once 33.4 lands, in the guide: the Desktop app's Code tab shares `~/.claude` with the CLI (a plugin installed in one is in the other); set address and token in the plugin's options instead of pressing **Connect** on the server; a stale marketplace left from a deleted local folder is cleared with `claude plugin marketplace remove otlet` in a terminal. The stale-marketplace row also fits the Claude Code troubleshooting table. | Owner-supplied facts; the stale marketplace happens with the CLI too. |

## Acceptance Criteria

1. **Repo docs agree** with what shipped (six skills: `otlet-research`, `document-to-evidence`, `photos-and-collections`, `person-review`, `tree-maintenance`, `branches-and-review`; install `/plugin marketplace add joezilla/otlet` + `/plugin install otlet@otlet`; options address and token; token in the keychain or Claude Code's credentials file; Otlet 3.0.0 or later; approving only when asked): root README "Agentic research with Claude", `docs/operating/claude-plugin.md`, `docs/operating/mcp-over-http.md`, `plugins/otlet/README.md`, CHANGELOG `## Unreleased`, `plugin.json` and marketplace descriptions (name all skill areas, no "adds the otlet-research skill" left). Every place that talks about updates says installed copies update when the plugin version changes, which happens with Otlet releases.
2. **Settings → MCP over HTTP** shows the plugin install lines (D2) next to the `claude mcp add` snippet, each with a copy button like the existing snippets; the address shown is the server address (no `/mcp`); no token appears in the plugin block; local and auth mode each say where the token comes from (Generate token above / Personal tokens). Works from 360 px (no sideways scroll), tokens and Material Symbols only, sentence case, no exclamation marks.
3. **Tests:** unit tests in `McpSettingsPanel.test.tsx` (install lines and address rendered and copyable; a fresh token does not appear in the plugin block; auth mode text); `e2e/screens.spec.ts` checks the plugin block on `/settings` at every width, including phone-360.
4. **getotlet.com**: *Connect an agent* leads with the plugin for Claude Code; *Claude plugin* is a real page (no "coming soon"), with install, options, the six skills, try-it prompts, changing address or token, tool names, updating, removing, troubleshooting including the Desktop facts (D7); *What agents can do* and *Review and approval* name the skills and the approve-only-when-asked rule consistently; the MCP tools reference is regenerated from lane-k's snapshot and lists the skills (D4); the landing page mentions the plugin; the Settings guide page mentions the install lines; `NOTES-FOR-OWNER.md` no longer calls the plugin planned. Content matches the repo guide; voice per `docs/ui/voice-and-iconography.md`.
5. **Site builds** (`npm run build`), `npm run check` passes, `npm run check:links` finds no broken internal links, and the built HTML has no glued words around links and bold text (compressHTML is off on purpose).
6. **33.4 reconciled or listed:** if 33.4 is on dev, dev is merged into lane-k and the Desktop/claude.ai wording is consistent across README, guide, panel and site; if not, a TODO list in the Completion Notes.
7. **Verification:** Node 24; `pnpm install --frozen-lockfile`, `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint`, full vitest, `claude plugin validate --strict`, the affected Playwright spec at phone widths. No commits or pushes in either repo.

## Tasks / Subtasks

- [x] Task 1: Repo docs (AC 1)
  - [x] 1.1 Read README section, guide, mcp-over-http, plugin README, CHANGELOG Unreleased, plugin.json, marketplace.json side by side; fix any disagreement (skills list, install lines, option names, update wording).
  - [x] 1.2 Guide: troubleshooting row for a stale marketplace; update section says when installed copies update; mention the Settings panel's install lines.
  - [x] 1.3 mcp-over-http: the Settings bullet names the plugin lines; "adds the research-method skill" → the skills.
  - [x] 1.4 README: mention the Settings panel shows the lines and the address.
  - [x] 1.5 CHANGELOG Unreleased: the Settings panel line.
- [x] Task 2: Settings panel (AC 2, 3)
  - [x] 2.1 `pluginInstallLines()` and `pluginServerAddress()` helpers, exported for tests; new block in "Connect a client".
  - [x] 2.2 Unit tests.
  - [x] 2.3 Playwright marker on `/settings`; run screens spec for `/settings` at phone-360 and phone.
- [x] Task 3: getotlet.com (AC 4, 5)
  - [x] 3.1 claude-plugin.md rewritten; connect-an-agent, what-agents-can-do, review-and-approval, settings guide, landing page.
  - [x] 3.2 Generator: Skills section from SKILL.md frontmatter; regenerate from lane-k.
  - [x] 3.3 NOTES-FOR-OWNER; build, check, link check, glued-word scan.
- [ ] Task 4: 33.4 (AC 6): `git log dev --oneline | head`; merge and reconcile, or TODO list. (33.4 not on dev at the end of this run; TODO list below.)
- [x] Task 5: Verification (AC 7); story Status `review`.

## Dev Notes

- **Panel** (`packages/web/src/features/settings/McpSettingsPanel.tsx`): `url` is `${origin}${path}` on a network bind, else `http://127.0.0.1:${port}${path}`; the plugin's address is the same without `path`. `CopyBlock` gives the overline label, the monospace box and the copy `IconButton` (`content_copy`/`check`); reuse it. The token shown to the snippets (`tokenForSnippet`) must not reach the plugin block. In auth mode the panel already links Personal tokens. Keep it one card; no new route, no URL state (nothing to come back to).
- **Drift guard** (`claude-plugin.test.ts`) scans the plugin README and guide: tool-like snake_case names starting with a tool verb must exist on the server (or be an argument name); other `mcp__…__` prefixes only inside `plugin-guard: allow-foreign-prefix` regions; no token-like strings or private addresses. Keep doc edits inside those rules.
- **Comments**: no story markers in non-test source comments (guard tests). Invented names only (Reppot).
- **Site**: Astro 7 + Starlight 0.43, `npm ci` in CI; the MCP tools page is generated (never edit by hand); `compressHTML: false`, so a line break between a word and a link or bold text is a space, and a missing one glues words (commit 7bc8ea3 fixed such cases). Internal links are checked by `scripts/check-links.mjs` against `dist/`.
- **Throwaway servers**: Playwright's `serve.mjs` uses port 3997 (the config's default); stop only by own pid.

### References

- epics.md Epic 33 and Story 33.5; 33-1 Completion Notes (open questions 6, 7, 9), 33-2 (open questions 1, 2), 33-3 (open questions 5, 6, 7); deferred-work.md 33-1, 33-2 ("Plugin version bump"), 33-3 ("Retire the owner's personal person-review skill").
- docs/ui/ui-rules.md §4, §5; docs/ui/voice-and-iconography.md.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Playwright `/settings` sideways + marker check: `npx playwright test e2e/screens.spec.ts --project=phone-360 --project=phone --project=small-tablet --project=desktop -g '/settings @narrow'` (4 passed; serve.mjs on 3997, started and stopped by Playwright).

### Completion Notes List

- **Repo docs** were already close after 33.1-33.3 (plugin.json and marketplace descriptions already name all six skill areas; 33-3 open question 6 is done). Changed: guide (Settings panel shows the install lines; update section says installed copies update only when the version changes; troubleshooting row for a stale marketplace from a deleted local folder), `mcp-over-http.md` (plugin adds six skill areas, not "the research-method skill"; Settings bullet lists the plugin lines), root README (panel shows the lines; update on version change), plugin README (panel hint, new Update and "If something goes wrong" sections), CHANGELOG Unreleased (Settings panel line). Plugin version stays 3.0.0 (D1).
- **Settings → MCP over HTTP**: "Connect a client" now starts with the plugin: a sentence, a copy block with the two `/plugin` lines, a copy block with the server address (`pluginServerAddress`: the MCP URL without its path), and a line on where the token comes from (Generate token above, or a personal token in auth mode), where Claude Code keeps it, how to change it, and a link to getotlet.com/docs/ai/claude-plugin/. The existing snippets follow under "Or add the server by hand", unchanged. The plugin block never shows a token (tested with a fresh token). Checked at 390 px by screenshot (wraps, no sideways scroll) and by the screens spec at 360/390/600/1280.
- **Tests**: 4 new unit tests in `McpSettingsPanel.test.tsx`; `e2e/screens.spec.ts` `/settings` now requires the "Claude Code plugin" block.
- **getotlet.com** (`/Users/mreppot/src/otlet-site`, not committed): *Claude plugin* rewritten from "coming soon" to the shipped plugin (skills table, token, install, options, try-it, tool names, change, update/remove, a Claude Desktop section with the owner's three facts, troubleshooting) and moved to sidebar position 2; *Connect an agent* leads with the plugin; *What agents can do* gains "Skills for Claude"; *Review and approval* links the plugin and its approve-only-when-asked rule; *Settings* guide mentions the install lines; landing page (AI card, AI section paragraph + "Install the Claude plugin" button, FAQ, "AI peers" tile); MCP tools page regenerated from lane-k (3326fe2; picks up the newer `upload_attachment` and `get_branch_changes` texts) and now titled "MCP tools and skills" with a generated skills table (`scripts/gen-mcp-tools.mjs` reads each SKILL.md's frontmatter into `data/plugin-skills.json`); `public/llms.txt` regenerated; NOTES-FOR-OWNER updated. `npm run check` 0 errors, build 46 pages, `check:links` ok (3886 links), no glued words around links/bold/code in the changed pages. Not deployed and not checked live (no push, per brief).
- **Site `pnpm-lock.yaml`** left untracked: CI (`deploy.yml`) runs `npm ci` from `package-lock.json`; the pnpm lock isn't needed (and was dropped on purpose in 7d8ec2d).
- **Owner's personal person-review skill**: removed by the owner from `~/.claude/skills` on 2027-01-02 (done by the owner; nothing done here). The plugin README and guide keep the "a skill of your own with the same name" tip as a general one, since any user may have one.
- **CLAUDE.md**: already done on dev (4713409); not edited.
- **otlet-research description** (33-3 open question 5): left as is; it is the core method and is meant to load alongside the others. Narrow it only if Claude is seen picking it instead of a specific skill.
- **33.4 not on dev** at the end of this run (`git log dev` top is bb7ba00). TODO once it lands (merge dev into this branch, then):
  1. Expect conflicts: lane j edits `CHANGELOG.md`, `docs/operating/claude-plugin.md`, `docs/operating/mcp-over-http.md` and `plugins/otlet/README.md`, as this story does.
  2. Guide intro: drop "Claude Desktop and claude.ai come later (Story 33.4); until then, use the bridge…" and link 33.4's sections; add the Desktop facts (Code tab shares `~/.claude` with the CLI; set address and token in the plugin options instead of pressing **Connect**; `claude plugin marketplace remove otlet` for a stale marketplace) to its Desktop section if 33.4 doesn't have them.
  3. Root README "Agentic research with Claude": check 33.4's Desktop and claude.ai steps read like the site's.
  4. Settings panel: if 33.4 changes the Claude Desktop snippet or adds claude.ai instructions, align the caption and the site's Settings and Connect pages.
  5. Site: add claude.ai (custom connector, HTTPS reachability, the skill zips from 33.4's script) to *Claude plugin* and *Connect an agent*; regenerate the MCP tools page if tools changed; rebuild, `check`, `check:links`.
  6. `mcp-over-http.md` "Claude Desktop" and "Using the home server" (the latter says "Claude Desktop uses the same URL and header in its remote MCP settings"): reconcile with 33.4's `/.well-known` fix and Desktop guidance.

### File List

App (`/Users/mreppot/src/am-lane-k`):
- `packages/web/src/features/settings/McpSettingsPanel.tsx` (modified)
- `packages/web/src/features/settings/McpSettingsPanel.test.tsx` (modified)
- `packages/web/e2e/screens.spec.ts` (modified)
- `README.md`, `CHANGELOG.md`, `docs/operating/claude-plugin.md`, `docs/operating/mcp-over-http.md`, `plugins/otlet/README.md` (modified)
- `_bmad-output/implementation-artifacts/33-5-docs-wrap-up.md` (new); `sprint-status.yaml` (gitignored, 33-5 → review)

Site (`/Users/mreppot/src/otlet-site`):
- `src/content/docs/docs/ai/claude-plugin.md`, `connect-an-agent.md`, `what-agents-can-do.md`, `review-and-approval.md`, `provenance.md` (sidebar order only)
- `src/content/docs/docs/guide/settings.md`, `src/content/docs/docs/reference/mcp-tools.md` (generated), `src/pages/index.astro`
- `scripts/gen-mcp-tools.mjs`, `data/mcp-tools.json`, `data/mcp-tools.meta.json`, `data/plugin-skills.json` (new), `public/llms.txt`, `NOTES-FOR-OWNER.md`

### Change Log

- 2027-01-02: story created and implemented (lane-k); Status review.
