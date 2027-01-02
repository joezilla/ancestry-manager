# Story 33.1: Plugin skeleton, MCP wiring, core research skill

Status: review

<!-- Created 2027-01-02 by bmad-create-story on lane-g (from dev at 74f78d6). Source: epics.md Epic 33 (owner decisions 2026-12-31, cross-cutting ACs, Story 33.1), project-context.md, CLAUDE.md, docs/operating/mcp-over-http.md, Story 35.2 (token approve capability), Story 33.0 (Otlet rename), packages/server/src/mcp-text-format.ts (the server's MCP instructions), the MCP tool table. Plugin format checked against the Claude Code docs (code.claude.com/docs: plugins manifest reference, marketplace reference, mcp, skills, CLI reference) on 2027-01-02 and Claude Code 2.1.352 `claude plugin validate`. -->

## Story

As an Otlet user who researches with Claude,
I want one plugin install that connects Claude Code to my own Otlet server and teaches it the archive's research method,
so that Claude works in my archive as a careful research peer (sourced, staged, idempotent, approving only when I ask) without me pasting setup or rules into every session.

## Owner decisions (binding, epics.md Epic 33, 2026-12-31)

- The plugin lives in this repo: `plugins/otlet/`, with the marketplace file at `.claude-plugin/marketplace.json`, versioned with the app.
- MCP over HTTP to the user's Otlet server (`/mcp`), with a URL and bearer token the user supplies at install; the token is stored as sensitive and never committed.
- Writes stay staged; the agent approves or rejects only when the user asks it to in the session.
- A CI test keeps the skills in step with the server's tool list (drift guard).
- Root README section "Agentic research with Claude"; it links to `docs/operating/claude-plugin.md`.

## Story decisions (this story; conservative choices, owner may revise)

| # | Decision | Why |
|---|---|---|
| S1 | Marketplace name `otlet`, plugin name `otlet`, MCP server key `otlet`. Install: `/plugin marketplace add joezilla/otlet`, then `/plugin install otlet@otlet`. | The install id is `<plugin>@<marketplace name>`; one name everywhere. `otlet` is not a reserved marketplace name. |
| S2 | `userConfig` keys `url` (string, required: the server address without `/mcp`) and `token` (string, required, `sensitive: true`). `.mcp.json`: `"url": "${user_config.url}/mcp"`, `"headers": {"Authorization": "Bearer ${user_config.token}"}`. | Epic: `${url}/mcp` with `Authorization: Bearer ${token}`. Docs: `${user_config.KEY}` is substituted in MCP server config (url, headers); sensitive values go to the OS credential store (macOS Keychain), not settings.json. |
| S3 | Token is required even on loopback. | A local server without a token ignores the header on loopback, so any value works there, but the docs tell everyone to generate one (Settings → MCP over HTTP in local mode; Settings → Personal tokens in auth/server mode). One path, no "leave blank" special case. |
| S4 | In a plugin, Claude Code names the tools `mcp__plugin_otlet_otlet__<tool>`. Skills name tools by their bare server name in backticks (`get_entity`) and state the prefix once. The drift guard refuses any other `mcp__<prefix>__` form (e.g. the owner's old `mcp__ancestry__*`). | Bare names read well and match the server's own instructions; the prefix is the one fact that differs per client (Desktop/claude.ai in 33.4). |
| S5 | `plugin.json` `version` = the app version (root `package.json`), and the marketplace entry carries the same version; the drift guard checks all three agree. | "Versioned with the app." Claude Code only offers an update when `version` changes, so it must move with each release. |
| S6 | `docs/operating/claude-plugin.md` is created now with the Claude Code install, token, moving-over and troubleshooting; 33.4 adds Desktop and claude.ai. | The README item this story adds links to it (epic 33.1); 33.4 lists it as "new", written before 33.1 was detailed. |
| S7 | `person-review` is not moved here (33.3 generalizes it). Users with an existing `ancestry`/`otlet` MCP entry are told to remove it once the plugin connects (two copies of every tool otherwise), or keep it while their own skills still use the old names. | Follows the epic's story split. |
| S8 | The drift guard reads the tool names from the server's tool table (`buildToolTable(buildDefaultRegistry())`), the same source as `tools/list`, which `server.integration.test.ts` and `mcp-tools/__snapshots__/tools-list.json` pin. It lives in `packages/server` so the existing `npx vitest --run` step in CI runs it; no CI file change. | One list, no copy to drift. |

## Acceptance Criteria

1. **Marketplace.** `.claude-plugin/marketplace.json` at the repo root: `name: "otlet"`, `owner`, and one plugin entry `{ name: "otlet", source: "./plugins/otlet", description, version }`.
2. **Manifest.** `plugins/otlet/.claude-plugin/plugin.json`: `name: "otlet"`, `version` (= app version), `description`, `author`, `homepage`, `repository` (`https://github.com/joezilla/otlet`), `license: "Apache-2.0"`, `keywords`, and `userConfig` with `url` and `token` as in S2 (each with `type`, `title`, `description`, `required: true`; `token` `sensitive: true`). No secret, no personal path or address in any plugin file.
3. **MCP wiring.** `plugins/otlet/.mcp.json` declares one HTTP server `otlet`: `type: "http"`, `url: "${user_config.url}/mcp"`, `headers.Authorization: "Bearer ${user_config.token}"`. Every `${user_config.*}` it uses is declared.
4. **Validation.** `claude plugin validate .` (marketplace + plugin) and `claude plugin validate plugins/otlet` pass (with `--strict` if the runtime allows; result recorded).
5. **Skill `otlet-research`** (`plugins/otlet/skills/otlet-research/SKILL.md`, short, details in `references/`) covers: evidence vs conclusion; conservative surety (AI evidence medium unless the source says more, never promote own evidence); no silent autocorrect (changes to existing data are proposals with reasoning); provenance on every write; `_request_id` (fresh ULID per logical write, reuse only for a retry of the identical call); batches (`start_batch` / `_batch_id` / `end_batch`); people approved before their relations; the idempotent answers `unchanged` / `exists` / `already_proposed`; a to-do (`list_todos` first, then `add_todo`) instead of a guess; approving or rejecting **only when the user asks** in the session; branches for bulk work (as the server instructions say). It agrees with `MCP_SERVER_INSTRUCTIONS` (it refers to them and does not contradict them), treats the AI as a research peer, and uses invented names only.
6. **Drift guard.** A vitest in `packages/server` extracts the tool names from every Markdown file of the plugin (and `docs/operating/claude-plugin.md`) and fails, naming file and tool, when a name is not on the server's tool list or uses another `mcp__…__` prefix. It also checks: each skill folder has a `SKILL.md` whose frontmatter `name` matches the folder and has a `description`, SKILL.md stays short; the manifest/marketplace/app versions agree; `.mcp.json` matches AC3, its server key is the server's MCP name, and no plugin file holds a token-like literal or a personal path. It runs in CI through the existing vitest step.
7. **Plugin README** (`plugins/otlet/README.md`): what it is, install (`/plugin marketplace add joezilla/otlet`, `/plugin install otlet@otlet`), where to get the token (Settings → MCP over HTTP; in auth/server mode Settings → Personal tokens, with the scopes to pick), entering URL and token, changing them later (`/plugin` → Installed → Configure options, or `claude plugin configure otlet@otlet`), the tool prefix, the skill, a first prompt.
8. **Root README** gains the setup item "Agentic research with Claude": turn on MCP and generate a token, add the marketplace, install the plugin, enter URL and token, try "what should I fix first?"; links to `docs/operating/claude-plugin.md`.
9. **`docs/operating/claude-plugin.md`**: Claude Code install and token setup (local mode and auth/server mode), encrypted path for remote servers (link to mcp-over-http.md), changing/rotating the token, moving over from a hand-added `ancestry`/`otlet` MCP entry (remove it or keep it; tool prefixes; skills must use the plugin's names), troubleshooting (`/mcp`, 401, wrong URL), uninstall. Linked from `mcp-over-http.md`.
10. **End-to-end (manual, recorded).** Against a throwaway Otlet server on port 3993 with a temp data repo and a generated token: the plugin's MCP config (the `.mcp.json` with the values substituted) connects and lists the tools; nothing touches the owner's Claude config, server or data.
11. Build, typecheck, lint and the full vitest suite pass. No new dependencies, routes or MCP tools; `permissions.ts`, `local-mode-routes.txt` and the MCP pin untouched.

## Tasks / Subtasks

- [x] T1 Drift-guard test first (AC 6): `packages/server/src/mcp-tools/claude-plugin.test.ts` with the extractor unit cases and the plugin checks; see it fail with no plugin.
- [x] T2 Plugin skeleton (AC 1-3): marketplace.json, plugin.json, .mcp.json.
- [x] T3 Skill `otlet-research` (AC 5): SKILL.md + `references/method.md`, `references/writing.md`, `references/tools.md`.
- [x] T4 Plugin README (AC 7).
- [x] T5 `docs/operating/claude-plugin.md` (AC 9) and a link from `mcp-over-http.md`; root README item (AC 8).
- [x] T6 `claude plugin validate` (AC 4).
- [x] T7 E2E on port 3993 with a temp data repo (AC 10); clean up.
- [x] T8 Full checks (AC 11); CHANGELOG line under Unreleased if the file has one.

### Review Findings (2027-01-02)

Code review (Blind Hunter, Edge Case Hunter, Acceptance Auditor; 49 raw findings, 37 after merging duplicates): **32 patches** (all applied, owner pre-approved), **2 deferred**, **3 dismissed**. Before the fixes the lane merged `dev` (3.0.0); the plugin is now 3.0.0.

**Patches (32, applied):**

- [x] [Review][Patch] **Keychain claim only true on macOS** (blind+edge) [plugin.json token description, plugin README, guide, root README step 4, CHANGELOG] Now: macOS keychain, otherwise (Linux, Windows, or a refused keychain write) Claude Code's credentials file `~/.claude/.credentials.json`; checked against the Claude Code plugin docs.
- [x] [Review][Patch] **One-step `/plugin install otlet --marketplace joezilla/otlet` unverified** (blind+edge+auditor) Checked in the official docs (code.claude.com plugins/install): it exists from Claude Code 2.1.275 (shell form 2.1.292). Kept in the plugin README and guide with the version note; left out of the root README (two-step only).
- [x] [Review][Patch] **Approve-scoped tokens can change main directly** (blind) writing.md "Never change main directly" (MCP tools only, never Otlet's HTTP API); SKILL.md "never call Otlet's HTTP API yourself"; README/guide scope notes reworded.
- [x] [Review][Patch] **Verb set derived from the current tools** (edge+blind+auditor, High) Fixed `TOOL_VERBS` list (25 verbs) plus one-word tools; a test fails when a new tool brings a new verb; a fixture proves a removed verb (`undo_…`) still counts.
- [x] [Review][Patch] **Guard only saw the start of code spans** (edge+blind+auditor) Now scans the whole text: code spans (mid-span too), fenced blocks, prose and JSON strings, for any verb-first snake_case name; `*.json` under `plugins/otlet` and the marketplace file are scanned too.
- [x] [Review][Patch] **Argument names starting with a verb (start_date, end_year…) / `_ids?` suffix rule** (blind+edge) Ignored names are now the argument names of any tool, collected recursively from the tool table's input schemas (plus `branch`).
- [x] [Review][Patch] **Private-address regex matched dates, missed CGNAT, ts.net, ULA** (blind+edge) Complete IPv4 only (four octets ≤255) in 10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16; `*.ts.net` names; IPv6 `fc00::/7`. Fixture: `10.05.1881` is clean.
- [x] [Review][Patch] **Secret scan too narrow** (blind+edge+auditor) Adds `Bearer <literal>` (not `${user_config…}` or `<token>`) and 40+ base64url strings with mixed case and a digit (ULIDs, identifiers and slugs excluded); also scans root `README.md` and `CHANGELOG.md`.
- [x] [Review][Patch] **Frontmatter regex broke on CRLF / folded YAML** (blind+edge) Files read with CRLF normalised; frontmatter parsed with core's `parseFrontmatter` (gray-matter, already a dependency). Fixture: CRLF file with a folded description.
- [x] [Review][Patch] **`walk()` followed symlinks** (blind) `lstat`, links skipped (no loops, so no depth limit needed). Fixture with a file link and a directory loop.
- [x] [Review][Patch] **Migration section passed the guard by luck** (blind) Explicit region markers `<!-- plugin-guard: allow-foreign-prefix begin/end -->` on their own lines around guide §3; foreign prefixes elsewhere (Markdown or JSON) fail. Fixture: quoted marker opens no region.
- [x] [Review][Patch] **`.mcp.json` server key tied to `MCP_SERVER_NAME`** (edge) Hard-coded `otlet` as the public contract; guide maintainer note says not to rename it.
- [x] [Review][Patch] **Example ULID could be copied** (blind) Replaced by `<ULID>`; "never reuse an id from an example, a log or an earlier session" (writing.md, SKILL.md).
- [x] [Review][Patch] **`_request_id` vs `already_proposed` contradiction** (blind) Without `_request_id` a retry isn't recognised; some writes answer `already_proposed` for an identical waiting proposal, but don't rely on it. Answer table says what "identical" means.
- [x] [Review][Patch] **`bulk_request_id` only with `staged_request_ids`** (auditor) writing.md.
- [x] [Review][Patch] **Token rotation wrote the token to a file** (blind) Guide: rotate in the Configure options dialog; `--values-stdin` is for the address.
- [x] [Review][Patch] **Trailing slash / `/mcp` in the address → 404** (blind+edge) Docs: option description, troubleshooting row moved first and explains `/mcp/mcp`. Server tolerance deferred (below).
- [x] [Review][Patch] **Reverse-proxy sub-path** (edge) Guide, plugin README and option description: Otlet at the root of its host name.
- [x] [Review][Patch] **Token pasted with `Bearer ` or a line break** (edge) Option description, install tables and the 401 row: paste the token only.
- [x] [Review][Patch] **"Every tool takes optional branch" wrong** (blind+edge) `open_branch` takes none (use `from`); `discard_branch`, `merge_branch`, `update_branch_from_main`, `request_branch_review` take `name` (checked in `branch-tools.ts`). SKILL.md, writing.md, tools.md.
- [x] [Review][Patch] **Workspace users** (edge) 403 `workspace_only` → all writes, to-dos included, on the `work/<user>/…` branch with `branch` (SKILL.md, writing.md "Workspace users", guide troubleshooting).
- [x] [Review][Patch] **Approval narrowing could be read as overridden by the server** (edge) SKILL.md and writing.md: deliberate narrowing that always applies, whatever the server's instructions allow; merges included.
- [x] [Review][Patch] **401 / "not allowed"** (edge) Stop and ask the researcher to update the token (Configure options); don't retry.
- [x] [Review][Patch] **Plugin + hand-added entry side by side** (edge) Skill uses only `mcp__plugin_otlet_otlet__*`; guide and plugin README warn about two tokens.
- [x] [Review][Patch] **Server/plugin version skew** (edge) A named tool missing from the list → tell the researcher, don't improvise; minimum server 3.0.0 documented (SKILL.md, tools.md, plugin README, guide, root README, CHANGELOG).
- [x] [Review][Patch] **Plugin version 2.1.0 vs dev 3.0.0** (edge, High) Merged dev; plugin.json and marketplace entry 3.0.0.
- [x] [Review][Patch] **`export_gedcom_7` never available to personal tokens** (edge) Marked local mode only; with sign-in the researcher exports from the app.
- [x] [Review][Patch] **Troubleshooting "approve scope" true only in auth mode** (edge+auditor) Rows reworded (local tokens can approve).
- [x] [Review][Patch] **Update delivery needs a version bump** (blind+edge) Guide maintainer notes: same version = no update; a plugin-only fix between releases needs a patch bump of app and plugin.
- [x] [Review][Patch] **Provenance `version` vague, `prompt_template_id` hard-coded v1** (blind) `model` exact id; `version` model version or session start date (ISO); `prompt_template_id` `otlet/otlet-research@<plugin version>`, pinned to the plugin version by the guard.
- [x] [Review][Patch] **Worked example surety inconsistent** (auditor) Evidence now `high` with the reason (original register; a transcript would stay medium); the conclusion "no surer than the evidence it cites".
- [x] [Review][Patch] **Never raise surety of your own evidence without new evidence** (auditor) SKILL.md and method.md; accepting is the researcher's act.

**Deferred (2):**

- [x] [Review][Defer] **Real `/plugin install` not run** (blind+auditor, High) The `${user_config.*}` substitution in an HTTP server's `url`/`headers` is documented by Claude Code but not yet exercised end to end. Owner to do one real install from `joezilla/otlet#dev` (guide and plugin README now say how to install from a branch or a local checkout, and `--plugin-dir`). Story stays short of "verified install" until then.
- [x] [Review][Defer] **Server tolerance for a trailing slash or `…/mcp/mcp`** (blind+edge) Would need Fastify `ignoreTrailingSlash` (global, touches every route and the local-mode route pin) or an alias route (a new route for `permissions.ts` and `local-mode-routes.txt`). Documented instead; recorded in deferred-work.md.

**Dismissed (3):** an edit-distance check for misspelt tool names that don't start with a verb (the fixed verb list plus whole-text scan covers tool-shaped names; a name without a tool verb isn't read as a tool); flagging `.local` host names (an mDNS name is not private data and is a fair doc example); CLAUDE.md plugin rules not applied (by design: owner approval; the proposed text stays in the Completion Notes).

## Dev Notes

### What exists today (read before changing)

- **Server MCP instructions:** `packages/server/src/mcp-text-format.ts` `MCP_SERVER_INSTRUCTIONS` (sent in `initialize`). It already says: reads return directly; writes on main are staged with a `_provenance` envelope (`model`, `version`, `prompt_template_id`); batches; the agent *may* approve (single or bulk); people before relations; uploads; transcriptions; photos; collections; idempotent answers; `get_tree_quality`; to-dos (check `list_todos`, `add_todo`, close with `update_todo`; written directly); branches (`open_branch` for more than ~20 writes, `request_branch_review`, snapshots); `_request_id` retries (409 on reuse with other args); Markdown rules. The skill must reuse this, not contradict it. The epic narrows approvals to "only when the user asks" — compatible (the server allows; the skill says when).
- **Tool list:** `packages/server/src/mcp-tools/tool-table.ts` `buildToolTable(buildDefaultRegistry())`; 71 tools today, pinned by `server.integration.test.ts` (names + count) and the file snapshot `mcp-tools/__snapshots__/tools-list.json` (`tool-table.test.ts`). Tool verbs (first segment): get, list, query, search, create, update, add, attach, delete, mark, approve, reject, bulk, upload, audit, find, start, end, export, diff, open, request, discard, merge, undo.
- **Server name:** `packages/server/src/mcp.ts` `MCP_SERVER_NAME = 'otlet'`.
- **/mcp auth:** `transport/streamable-http.ts`, `settings/mcp-http-settings.ts` `authorize()`: local mode with a token configured needs `Bearer <token>`; local mode without a token ignores the header and checks the Host (loopback or `MCP_ALLOWED_HOSTS`); auth/server mode needs a personal token `amt_…` (`auth/tokens.ts` `parseBearer`: 20–200 chars `[A-Za-z0-9_-]`).
- **Token capabilities (Story 35.2):** personal tokens have scopes read / write / approve; a token without `approve` can never approve, and its writes are always staged. Recommend read + write; add approve only if you want Claude able to approve when you ask.
- **Settings UI:** `packages/web/src/features/settings/McpSettingsPanel.tsx` ("MCP over HTTP" switch, Generate/Rotate token, a `claude mcp add --transport http otlet …` snippet); `/settings/tokens` "Personal tokens" (auth mode). The snippet's server name `otlet` differs from the plugin's internal name `plugin:otlet:otlet`, so a user with both gets every tool twice (S7).
- **Docs:** `docs/operating/mcp-over-http.md` (transport, tokens, encrypted path, Desktop bridge, home server). `docs/operating/path-b-operating-kit/path-b-prompts.md` (provenance examples, "STAGE and STOP").
- **Project context rules used by the skill:** AI-as-peer framing; Rule 2 provenance fail-closed; Rule 6 AI evidence `surety: medium`, never auto-promote; Rule 7 no silent autocorrect; Rule 8 idempotency by `request_id`; routing rule ADR-P6 (bulk work on an `ai/` branch).

### Claude Code plugin format (checked 2027-01-02)

- `marketplace.json`: required `name`, `owner.name`, `plugins[]` (entry: `name`, `source` starting `./`, resolved from the repo root). Add with `/plugin marketplace add owner/repo`; install `/plugin install <plugin>@<marketplace>`.
- `plugin.json`: only `name` required; `version` pins updates; `userConfig` options are strict objects: `type` (string|number|boolean|directory|file), `title`, `description` required; `required`, `default`, `sensitive` optional. Unknown keys inside userConfig are errors.
- `${user_config.KEY}` is substituted in MCP server config; `CLAUDE_PLUGIN_OPTION_*` env vars are for hooks only. Sensitive values: Keychain (fallback `~/.claude/.credentials.json`), masked in the dialog, not shown in `/config`.
- `.mcp.json` at the plugin root loads by default. Plugin MCP tools are named `mcp__plugin_<plugin>_<server>__<tool>`.
- Skills: `skills/<name>/SKILL.md`, invoked `/otlet:<name>`; frontmatter `name`, `description` (others optional); supporting files are plain files SKILL.md links to; under 500 lines.
- `claude plugin validate <path> [--strict]` validates marketplace.json and each relative plugin (manifest, paths, userConfig, undeclared `${user_config.*}`, `.mcp.json` URLs; warns for non-loopback `http://`).
- Change options later: `/plugin` → Installed → Configure options (sensitive fields masked, blank keeps), or `claude plugin configure otlet@otlet --values-stdin`. `claude plugin uninstall otlet@otlet` deletes saved options and secrets on the last install.

### Testing

- Vitest, node environment, `packages/server/src/**/*.test.ts`; root `npx vitest --run --maxWorkers=4` (CI step "vitest") runs it.
- No real family data; invented names only (Reppot is approved). No personal paths.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Epic 33, Story 33.1]
- [Source: packages/server/src/mcp-text-format.ts]
- [Source: packages/server/src/mcp-tools/tool-table.ts, server.integration.test.ts]
- [Source: docs/operating/mcp-over-http.md]
- [Source: _bmad-output/implementation-artifacts/35-2-token-direct-write-policy.md]
- [Source: _bmad-output/project-context.md Top 10 rules 2, 6, 7, 8]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), 2027-01-02, worktree lane-g (from dev at 74f78d6).

### Debug Log References

- Drift guard written first: 5 of 12 cases red with no plugin, all 12 green after T2-T5. Mutation check: adding `get_person` and `mcp__ancestry__search` to a reference file fails the guard (file and name reported); reverted.
- The guard caught a real false positive on the first run (`bulk_request_id`, an argument that starts with a tool verb); the extractor now skips identifiers ending in `_id`/`_ids` (no tool does), with a unit case.
- `claude plugin validate --strict .` (marketplace + plugin) and `claude plugin validate --strict plugins/otlet`: passed (Claude Code 2.1.352). Only advice/“plugin directory” warnings: no icon, no privacyPolicyUrl (both only matter for a submission to Anthropic's plugin directory).
- E2E (AC 10): `E2E_PORT=3993 node packages/web/e2e/serve.mjs` (scratch data repo, isolated env, temp folders), MCP over HTTP switched on and a token generated through `/api/settings/mcp`; a throwaway MCP SDK client took `plugins/otlet/.mcp.json`, substituted `${user_config.url}` = `http://127.0.0.1:3993` and `${user_config.token}`, and connected: server `otlet`, the Otlet instructions, 71 tools, `get_tree_quality` and `list_todos` answered. A wrong token got 401; an address with a trailing slash or ending in `/mcp` got 404 (documented in Troubleshooting). Server stopped (SIGTERM), temp folder and script removed. Not done: a real `/plugin install` in Claude Code, so as not to touch the owner's Claude config (see open question 1).
- Checks: `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 (0 errors; 4 existing warnings elsewhere), `npx vitest --run --maxWorkers=4`: 523 files passed, 3 skipped; 5024 tests passed, 1 expected fail, 43 skipped. `scripts/repo/old-names.test.ts` passes (the docs say `ancestry` as an MCP entry name, which is not an old app name).

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- Plugin layout: `.claude-plugin/marketplace.json` (marketplace `otlet`, one entry `./plugins/otlet`, version 2.1.0); `plugins/otlet/.claude-plugin/plugin.json` (name `otlet`, version 2.1.0, Apache-2.0, `userConfig.url` required, `userConfig.token` required + sensitive); `plugins/otlet/.mcp.json` (HTTP server `otlet`, `${user_config.url}/mcp`, `Authorization: Bearer ${user_config.token}`); skill `plugins/otlet/skills/otlet-research/` (SKILL.md, 85 lines, plus `references/method.md`, `writing.md`, `tools.md`); `plugins/otlet/README.md`.
- The skill restates the server's `MCP_SERVER_INSTRUCTIONS` and narrows one point as the epic decided: the server allows agents to approve; the skill approves, rejects, merges or undoes merges only when the researcher asks in the session, and only what they named; "looks good" is not a request. It says the server's instructions describe what the server does if the two ever seem to differ.
- Drift guard: `packages/server/src/mcp-tools/claude-plugin.test.ts`, tool names from `buildToolTable(buildDefaultRegistry())` (the source of `tools/list`). Convention: bare backticked names, or `mcp__plugin_otlet_otlet__<tool>`; any other `mcp__…__` prefix fails. Also checks skill frontmatter and length (≤150 lines), plugin/marketplace/app version agreement, the `.mcp.json` wiring and declared options, and no token-like strings, personal paths or private addresses in plugin files and the guide. Runs in CI through the existing vitest step (no workflow change).
- Docs: new `docs/operating/claude-plugin.md` (Claude Code install, tokens in local and auth/server mode, encrypted path, moving over from hand-added `otlet`/`ancestry` entries, rotating the token, troubleshooting, update/remove, maintainer notes); `mcp-over-http.md` links to it; root README section "Agentic research with Claude" (under "An AI that researches with you") plus the AI-peers row; CHANGELOG Unreleased "Claude plugin".
- No new dependencies, routes or MCP tools; `permissions.ts`, `local-mode-routes.txt`, the MCP pin and the tools snapshot untouched. No real family data: examples use invented Reppot names.

- Review fixes (2027-01-02): merged `dev` (3.0.0) into lane-g (README conflict: kept dev's getotlet.com links and the "Agentic research with Claude" section; AI-peers row links the site's plugin page and the repo guide; the CHANGELOG plugin entry moved to a new `## Unreleased` above 3.0.0); plugin and marketplace entry 3.0.0. Skill, references, plugin README and guide updated per Review Findings; drift guard rewritten (fixed verbs, whole-text and JSON scan, schema argument names, allow-foreign-prefix regions, CRLF and YAML frontmatter, no symlinks, wider secret and address scan incl. README and CHANGELOG, hard-coded `otlet` key, `prompt_template_id` pinned to the version). No server changes.

**Open questions / decisions for the owner**

1. **Real install not run (deferred to the owner).** Please try it once in Claude Code (after merge, or from the branch: `/plugin marketplace add joezilla/otlet#dev`, or `/plugin marketplace add ./` from a checkout, or `claude --plugin-dir ./plugins/otlet`): enter address and token, then `/mcp` should show `plugin:otlet:otlet` connected. The docs say `${user_config.*}` is substituted in an HTTP server's `url` and `headers`, but show no example of exactly that; the e2e did the substitution itself. If Claude Code does not substitute in `url`, the fallback is a fixed-URL field in `headers` only, which needs a different design.
2. **`/plugin marketplace add joezilla/otlet` reads the default branch (main)**, so the install command works only after this reaches main.
3. **Names:** marketplace `otlet`, so the install id is `otlet@otlet`. Author/owner set to "Toppe//Digital" (from LICENSE). Change if you prefer.
4. **Token required even on loopback** (S3). A local server without a token ignores the header, so any value would work there; the docs always say to generate one.
5. **Version pinned to the app version** (S5): each release bumps `package.json`, `plugin.json`, the marketplace entry and the skill's `prompt_template_id` together (the guard fails otherwise); a plugin-only fix between releases needs a patch bump to reach users. Alternative: drop `version` and let Claude Code use the commit SHA (every commit becomes an update).
6. **Settings → MCP over HTTP** still shows only the `claude mcp add … otlet` snippet; a follow-up could show the plugin install lines there (UI change, not in this story).
7. **`docs/operating/claude-plugin.md`** is created here (S6); 33.4 extends it with Claude Desktop and claude.ai.
8. **Your personal `person-review` skill** (keyed on `mcp__ancestry__*`) is untouched; 33.3 generalizes it into the plugin. Until then keep your `ancestry` MCP entry, or update that skill to `mcp__plugin_otlet_otlet__*` and remove the entry (guide §3).
9. **Proposed CLAUDE.md text** (not edited):
   - Layout table, new row: package `plugins/otlet`, what: "Claude Code plugin: MCP wiring (`.mcp.json`, URL + token from user config) and skills; marketplace at `.claude-plugin/marketplace.json` (`docs/operating/claude-plugin.md`)".
   - "How changes are made", new bullet: "**Plugin**: skills name MCP tools by their bare names; renaming or removing a tool means updating `plugins/otlet/skills` in the same change (`mcp-tools/claude-plugin.test.ts`), and the plugin version moves with the app version."
10. `.dockerignore` does not exclude `plugins/` or `.claude-plugin/` (a few KB in the image; harmless). Left as is.

### File List

- `.claude-plugin/marketplace.json` (new)
- `plugins/otlet/.claude-plugin/plugin.json` (new)
- `plugins/otlet/.mcp.json` (new)
- `plugins/otlet/README.md` (new)
- `plugins/otlet/skills/otlet-research/SKILL.md` (new)
- `plugins/otlet/skills/otlet-research/references/method.md` (new)
- `plugins/otlet/skills/otlet-research/references/writing.md` (new)
- `plugins/otlet/skills/otlet-research/references/tools.md` (new)
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (new)
- `docs/operating/claude-plugin.md` (new)
- `docs/operating/mcp-over-http.md` (modified: link to the plugin guide)
- `README.md` (modified: "Agentic research with Claude", AI-peers row; merge with dev's getotlet.com links)
- `CHANGELOG.md` (modified: Unreleased "Claude plugin", above 3.0.0)
- `_bmad-output/implementation-artifacts/33-1-plugin-skeleton-mcp-core-skill.md` (this story)

## Change Log

- 2027-01-02: Story created (bmad-create-story) and implemented (bmad-dev-story) on lane-g; status review.
- 2027-01-02: Code review triaged (32 patch, 2 defer, 3 dismiss); dev (3.0.0) merged into lane-g, plugin 3.0.0, all patches applied. Status stays review until the owner's real install.
