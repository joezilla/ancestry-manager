# Story 33.4: Claude Desktop and claude.ai packaging

Status: done

<!-- Created 2027-01-02 by bmad-create-story on lane-j (from dev at bb7ba00). Source: epics.md Epic 33 (owner decisions 2026-12-31, cross-cutting ACs, Story 33.4; Story 33.5 for what is left to the wrap-up), Stories 33.1-33.3 (files, Review Findings, Completion Notes), the owner's test of the plugin in Claude Desktop on 2027-01-02 (facts below), project-context.md, CLAUDE.md (Plugin rule), plugins/otlet/, docs/operating/claude-plugin.md, docs/operating/mcp-over-http.md (Claude Desktop bridge), packages/server/src/plugins/static-spa.ts, transport/streamable-http.ts, auth/plugin.ts, app.ts, mcp-tools/claude-plugin.test.ts; Anthropic's current docs on custom connectors, skills, plugin platform support (read 2027-01-02) and the mcp-remote README. -->

## Story

As an Otlet user who researches with Claude outside the terminal,
I want clear, working steps for Claude Desktop (its Code tab and its chat) and claude.ai, the skills packaged for upload, and a server that gives those apps a clear answer instead of a web page when they look for sign-in,
so that I can connect Claude to my archive from whichever Claude app I use, without guessing why it fails.

## Owner decisions (binding, epics.md Epic 33, 2026-12-31)

- MCP over HTTP with a URL and bearer token the user supplies (the token stored as sensitive). Writes stay staged; the agent approves or rejects only when the user asks in the session.
- A CI test keeps the skills in step with the server's tool list (drift guard, 33.1).
- Cross-cutting: root README "Agentic research with Claude" stays current; no real family data, personal paths or ids; AI as a research peer; each SKILL.md short, details in `references/`; every tool a skill names exists on the server.

## What the owner found on 2027-01-02 (build on these)

1. **Claude Desktop's Code tab shares `~/.claude` with the Claude Code CLI.** The marketplace and plugin installed in a terminal show up in Desktop and the other way round; adding `joezilla/otlet#dev` works from Desktop's plugin screen.
2. **A marketplace added from a local folder that was later deleted blocks adding it again** ("A marketplace with the same name as this repository already exists…"). `/plugin marketplace remove otlet` inside Desktop did not clear it; `claude plugin marketplace remove otlet` in a terminal did (or removing the entry from `~/.claude/plugins/known_marketplaces.json`).
3. **Installing from Desktop did not ask for the plugin's `url` and `token`.** The server answered 401, Desktop showed **Connect**, and pressing it started OAuth discovery. Otlet answered `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server` with the web app's HTML (200 `text/html`, the SPA fallback), so Desktop failed with "SDK auth failed: JSON Parse error: Unrecognized token". After the owner entered url and token in the plugin's options, it connected without Connect.
4. **claude.ai and Desktop's chat (not Code) don't install Claude Code plugins the Claude Code way.** Tools come from Settings → Connectors (a custom connector, reached from Anthropic's cloud: needs a public HTTPS address) or, in Desktop only, a local `claude_desktop_config.json` bridge. Skills are uploaded.

## What Anthropic's docs say today (read 2027-01-02; re-check when writing docs)

- **Custom connectors** (support article "Getting started with custom connectors using remote MCP"): sign-in methods are OAuth, **API key** or none. API key → **Send as: Authorization: Bearer** (Claude adds `Bearer `). Pro/Max: each person adds their own connector and key (connectors page → **+ Add** → **Add custom connector** → URL → **Continue** → Sign-in method **API key** → paste → Send as → **Add**). Team/Enterprise: an Owner adds it once in Organization settings → Connectors, and **everyone uses that one key**. Free: one custom connector. Claude connects **from Anthropic's cloud**: the server must be reachable from the public internet, on **port 443** (other ports don't connect), paths allowed (`https://host/mcp`). Remote connectors work across claude.ai, Desktop chat, Cowork and the mobile apps. Local servers in `claude_desktop_config.json` are separate and local only.
- **Plugins in chat** ("Plugin feature support across platforms"): the same plugin folder loads in chat, Cowork and Claude Code. In chat, skills load; a remote MCP server in `.mcp.json` whose URL contains `${user_config.*}` is **ignored** (Otlet's is). claude.ai's plugins page (Customize → Plugins) can add a marketplace from a **GitHub repository** (`joezilla/otlet`) or **Add → Upload plugin** with a zip of the plugin folder (up to 200 MB, 5,000 files). A plugin added on the account also appears in Claude Code as a *synced plugin* at the next session start.
- **Skills** ("Create custom skills"): upload a ZIP with the **skill folder at the top level** (`my-skill.zip/my-skill/SKILL.md`); `name`: lowercase letters, digits and hyphens, at most **64** characters, equal to the folder name; `description`: at most **1,024** characters. Upload: Customize → Skills (or Plugins) → **Add** → **Upload skill** (if missing, **Upload plugin**, which needs a plugin zip, not a bare skill). Needs code execution (Settings → Capabilities, "Code execution and file creation"). No zip size limit is stated for skills.
- **mcp-remote** README: `--header "Authorization:${AUTH_HEADER}"` with `AUTH_HEADER` in `env` (no space in args, because Desktop on Windows doesn't escape spaces); `--allow-http` for plain http in trusted networks; `--no-oauth`: a 401 ends startup with an error instead of opening a browser for OAuth; Node 18 or later.

## Story decisions (this story; conservative choices, owner may revise)

| # | Decision | Why |
|---|---|---|
| D1 | The SPA fallback (`plugins/static-spa.ts`) no longer answers `/.well-known/…` or `/mcp/…` with `index.html`: those get the existing 404 Problem Details JSON. No new route is registered, so `permissions.ts`, `branch-write-policy.ts` and `auth/local-mode-routes.txt` don't change. | Otlet offers no OAuth; a JSON 404 is what MCP clients expect for "no metadata" (they then give a clear error). The MCP spec's discovery also tries `<path>/.well-known/…` under the MCP path, so `/mcp/…` is covered too. No web route lives under either. |
| D2 | `WWW-Authenticate: Bearer realm="otlet-mcp"` on 401 from `/mcp` stays, **without** `resource_metadata` (a test pins it, local and auth mode). | A `resource_metadata` pointer would invite OAuth discovery. |
| D3 | In auth mode the auth hook already treats any GET outside `/api` as a public SPA request, so `/.well-known/…` reaches the 404 without a login; no auth change. A test pins that too. | A 401 there would look like "OAuth required". |
| D4 | `pnpm plugin:skill-zips` (`scripts/plugin/skill-zips.ts`) writes one zip per skill (`<skill>.zip` with `<skill>/` at the root) and `otlet-plugin.zip` (the plugin folder, for **Upload plugin**) into `dist/claude-skills/` (gitignored by `dist/` and `*.zip`), or `--out <dir>`. A small ZIP writer on Node built-ins (`zlib.deflateRawSync`, `zlib.crc32`): no dependency, no system `zip` (Windows has none), forward slashes, fixed timestamps (same input, same bytes). It refuses skills that break the upload limits. | Brief: no new dependencies; Anthropic's layout; Windows-safe paths (the upload rejects backslashes). |
| D5 | The drift guard also enforces the upload limits on every skill: `name` matches `^[a-z0-9]+(-[a-z0-9]+)*$`, at most 64 characters, equal to the folder; `description` at most 1,024 characters and without `<`/`>`; neither contains the reserved words `anthropic` or `claude`. One shared check (`scripts/plugin/skill-rules.ts`) used by the script and the guard. | A skill that passes Claude Code but fails the claude.ai upload should fail CI. The XML and reserved-word rules are the Claude API's skill rules; stricter is harmless. |
| D6 | `otlet-research` says where the tools come from in Desktop chat and claude.ai (the Otlet connector or local bridge, under its own name), and keeps "only the plugin's tools" for Claude Code. No version bump: nothing of the plugin has been released since 3.0.0 (33.2 and 33.3 also changed it unbumped); the release that ships Epic 33 bumps. | The current text ("use only tools with that prefix") would make Claude refuse the connector's tools in chat. |
| D7 | Docs: `docs/operating/claude-plugin.md` gains "Claude Desktop: the Code tab", "Claude Desktop: chat" and "claude.ai" sections, the skill zips and troubleshooting rows (marketplace blocked, Connect/OAuth error, options not asked, LAN host names in Desktop). `mcp-over-http.md`'s Desktop section points to it and its bridge example gains `--no-oauth` and `--allow-http`. Plugin README gets a pointer. CHANGELOG Unreleased. Untested steps are marked as such. | Brief. |
| D8 | Left to 33.5: root README section, the Settings MCP panel, getotlet.com. This story lists what 33.5 should copy (below). | Brief. |

## Acceptance Criteria

1. **No HTML for OAuth discovery.** GET `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` and `/mcp/.well-known/openid-configuration` answer 404 `application/problem+json`, in local and auth mode (no login needed), while client routes still get the SPA. `/api/*` misses and asset misses behave as before.
2. **401 from `/mcp`** carries `WWW-Authenticate: Bearer realm="otlet-mcp"` and no `resource_metadata` (local token mode and auth mode).
3. **No new route**: `permissions.ts`, the branch-write policy, `local-mode-routes.txt` and the MCP tool pin unchanged.
4. **Skill zips**: `pnpm plugin:skill-zips` writes `<skill>.zip` per skill folder (the folder at the zip root, every file of the skill, forward slashes) and `otlet-plugin.zip` (`otlet/.claude-plugin/plugin.json` etc. under one top folder) into `dist/claude-skills/` or `--out`; prints what it wrote; refuses a skill that breaks D5; no new dependency. Tests: zip layout read back (entries, content via inflate, CRC), determinism, refusal, `--out`.
5. **Drift guard** enforces D5 on every skill.
6. **Skills work in chat**: `otlet-research` no longer tells Claude to refuse tools without the Claude Code prefix outside Claude Code.
7. **Docs**: `claude-plugin.md` covers Desktop Code tab (shared with the CLI; set the two options, don't press Connect, restart), Desktop chat (custom connector, or local `mcp-remote` bridge with `env`, no real token), claude.ai (custom connector with API key / Bearer, public HTTPS on 443, links to the reverse-proxy guide; skills via the marketplace on claude.ai or the zips), troubleshooting rows from the owner's findings; untested parts marked. Plugin README points to it; CHANGELOG Unreleased entry; `mcp-over-http.md` Desktop section updated.
8. **Verification**: build, typecheck (exit code), lint, full vitest, `claude plugin validate --strict` on the repo root and `plugins/otlet`; the `/.well-known` fix checked on a throwaway server (port 3996).

## Tasks / Subtasks

- [x] T1 Server: SPA fallback skips `/.well-known/` and `/mcp/` (AC 1, 3)
  - [x] Tests first in `plugins/static-spa.test.ts` (the discovery paths → 404 JSON; look-alike client routes still SPA); red before the change
  - [x] Change `static-spa.ts` (`isNeverSpaPath`: query and hash stripped, percent-decoded, case-folded)
  - [x] Auth-mode test in `auth/tokens.test.ts` (discovery paths 404 JSON without a login; `/mcp` 401 header exact, with and without a bad token; mutation-checked) and the local header pinned exactly in `transport/streamable-http.test.ts` (AC 1-2)
- [x] T2 Skill rules + zip script (AC 4, 5)
  - [x] `scripts/plugin/skill-rules.ts` (frontmatter limits) + tests
  - [x] `scripts/plugin/zip.ts` (writer) and `scripts/plugin/skill-zips.ts` (CLI) + tests (read back through the central directory with CRC checks; system `unzip -t` where present)
  - [x] `plugin:skill-zips` in `scripts/package.json` and the root `package.json`
  - [x] Drift guard imports `skillUploadProblems` from `scripts/plugin/skill-rules.ts` (one source; server tests aren't typechecked, vitest resolves the relative import)
- [x] T3 `otlet-research` prefix paragraph (AC 6)
- [x] T4 Docs (AC 7): `claude-plugin.md`, `mcp-over-http.md` Desktop section, plugin README, CHANGELOG
- [x] T5 Verify (AC 8)

### Review Findings (2027-01-02)

Code review (Blind Hunter 17, Edge Case Hunter + Acceptance Auditor 14; 31 raw findings, 24 after merging duplicates): **24 patches** (all applied, owner pre-approved), **2 deferred** (owner checks split off patched findings, in `deferred-work.md`), **1 dismissed** (part of a patched finding).

**What a real MCP client sees now** (throwaway server on port 3996 from `packages/web/e2e/serve.mjs`, scratch repo, `/mcp` on with a Settings token; `@modelcontextprotocol/sdk` 1.32.3 `StreamableHTTPClientTransport`; stopped by its own pid, temp files removed):

- Without a token and without an auth provider: `StreamableHTTPError: Streamable HTTP error: Error POSTing to endpoint: {"jsonrpc":"2.0","error":{"code":-32001,"message":"Unauthorized: send Authorization: Bearer <token> (generate one on the Settings screen)"},"id":null}` after one `POST /mcp -> 401`.
- Without a token, with an OAuth auth provider (what *Connect* does): `POST /mcp -> 401`, `GET /.well-known/oauth-protected-resource/mcp -> 404`, `GET /.well-known/oauth-protected-resource -> 404`, `GET /.well-known/oauth-authorization-server -> 404`, `GET /.well-known/openid-configuration -> 404`, `POST /register -> 404`, then `InvalidRequestError: Otlet has no OAuth sign-in. Give the client your Otlet token instead: it sends it to /mcp as Authorization: Bearer <token>.` Before the last patch (plain Problem Details body) the same flow ended with `ServerError: HTTP 404: Invalid OAuth error response: … Raw body: {…}`; the 404 body now also carries `error: invalid_request` and `error_description`.
- With the token: connected, 71 tools. Without any token configured (loopback, Host check): connected.
- `curl` without a token: GET and POST `/mcp` both answer `401`, `WWW-Authenticate: Bearer realm="otlet-mcp"`, JSON-RPC error `-32001` (auth mode too: the token check runs before the method check; with a valid token a GET answers 405). Documented in the guide's 5.1 check, now a POST with a JSON-RPC body.

**Patches (24, applied):**

- [x] [Review][Patch] **Network bind answered 403 to OAuth probes; auth mode answered `POST /register` with a 401 login problem** (edge 1, 2) One `onRequest` hook in `app.ts`, registered before sign-in, the network-bind "only /mcp" rule, the local Host guard and server setup, answers a JSON 404 for `isNeverSpaPath` paths when no real route matched; nothing else runs, so nothing else becomes reachable (remote `/people`, `/api/health`, `/mcpx` still 403, tested) [app.ts]
- [x] [Review][Patch] **OAuth fallback endpoints** (edge 2) `/authorize`, `/token`, `/register` join the never-SPA paths; no web client route uses them (router: `settings/tokens` only) [static-spa.ts]
- [x] [Review][Patch] **Decode error returned true** (blind 8) An undecodable path is tested as sent (`/search/50%` keeps the web app) [static-spa.ts, static-spa.test.ts]
- [x] [Review][Patch] **No normalisation** (blind 9, edge 11) Decoded, `path.posix.normalize`d (repeated slashes, dot segments), case-folded; trailing slash ignored for exact paths [static-spa.ts]
- [x] [Review][Patch] **Full-app tests for `/mcp/` and `/mcp/.well-known/…`** (blind 3, edge 12) Local mode on a loopback bind and on a network bind (remote and loopback client), auth mode with and without a bad token: the six required paths plus `/.well-known/oauth-protected-resource/mcp`, `POST /mcp/`, `//.well-known/…`, `/authorize`, `POST /token`, `POST /register` [app-local-origin-guard.test.ts, auth/tokens.test.ts]
- [x] [Review][Patch] **`process.env` set inside a test** (blind 14) `vi.stubEnv` / `vi.unstubAllEnvs` [auth/tokens.test.ts]
- [x] [Review][Patch] **Zips packed the working tree** (blind 2, edge 3) Files from `git ls-files -z` in the plugin folder; outside a git checkout only `.claude-plugin/`, `.mcp.json`, `README.md`, `skills/`; OS junk never; tests with an untracked `.env`, `node_modules` and a swap file [skill-zips.ts]
- [x] [Review][Patch] **Symlinks skipped silently** (blind 7, edge 4) Refused with `SkillZipError` naming the file [skill-zips.ts]
- [x] [Review][Patch] **Output cleared before the zips were built** (blind 4) Every zip is built (paths checked, limits checked) before anything is removed or written [skill-zips.ts]
- [x] [Review][Patch] **`--out` inside the plugin; stale zips in `--out`** (edge 5) Refused inside (or equal to) the plugin folder; in an `--out` folder that already holds `otlet-plugin.zip`, old `.zip` files are removed (after building), any other folder is left alone [skill-zips.ts]
- [x] [Review][Patch] **No ZIP64, no upload limits** (blind 5, edge 6) `ZipLimitError` past 65,535 entries or 4 GiB; per zip at most 5,000 files, 200 MB unpacked and 200 MB packed (Anthropic: claude.com/docs/plugins/platform-support, Cowork plugin guide "200 MB uncompressed", support article "zip under 200 MB") [zip.ts, skill-zips.ts]
- [x] [Review][Patch] **Executable bit lost; determinism claim** (blind 6, edge 7) Stored as 0755 when set on disk; "same bytes on the same Node version" [zip.ts]
- [x] [Review][Patch] **Symlink test on Windows** (blind 13) `it.skipIf(win32)` [skill-zips.test.ts]
- [x] [Review][Patch] **Server test imported `scripts/` across packages** (blind 12) The upload-rules check over the real plugin moved to `scripts/plugin/skill-zips.test.ts` (runs in CI's vitest like the drift guard; AC 5 is met there); the server guard no longer imports from `scripts/` [claude-plugin.test.ts, skill-zips.test.ts]
- [x] [Review][Patch] **`<`/`>` message; non-string description** (blind 15, edge 14) "contains < or > (the upload allows no XML tags, and this check refuses both signs to be safe)"; "must be a string (it is number; quote it…)" for name and description [skill-rules.ts]
- [x] [Review][Patch] **claude.ai exposure** (blind 1) Forward only `/mcp` (and the OAuth probe paths) through the proxy, Caddy example; rate limit suggested; a shared connector token never gets `approve`; rotation steps [claude-plugin.md 5.1, 5.2]
- [x] [Review][Patch] **`--allow-http` with a LAN address** (blind 10) Only in the loopback (or SSH tunnel) example, with an explicit warning [claude-plugin.md 4 B, mcp-over-http.md]
- [x] [Review][Patch] **`mcp-remote@latest`** (edge 13) [claude-plugin.md, mcp-over-http.md]
- [x] [Review][Patch] **401 check as a GET** (blind 11) POST with a JSON-RPC body; GET answer documented as observed [claude-plugin.md 5.1]
- [x] [Review][Patch] **"Root of its own host" read as a claude.ai rule** (edge 8) Said to be Otlet's rule [claude-plugin.md 1, 5.1]
- [x] [Review][Patch] **CHANGELOG stated Desktop behaviour as fact** (blind 16) Says what the SDK client shows and that Desktop itself wasn't retried; same in the troubleshooting row [CHANGELOG.md, claude-plugin.md 8]
- [x] [Review][Patch] **Duplicate README link** (blind 17, edge 9) Merged [plugins/otlet/README.md]
- [x] [Review][Patch] **Guard's sensitive scan** (edge 10) Covers `docs/operating/mcp-over-http.md` [claude-plugin.test.ts]
- [x] [Review][Patch] **OAuth error body** (found while verifying edge 2) The 404 also carries `error`/`error_description`, so the SDK's registration step reports the sentence instead of a schema failure [app.ts]

**Deferred (2):** owner retry of Desktop's *Connect* with the new server; claude.ai end to end (connector, proxy rule, skills upload). See `deferred-work.md`.

**Dismissed (1):** "refuse unknown dotfiles" (part of blind 2): only files git tracks are packed now, so a dotfile in a zip is one the repository ships on purpose.

## Dev Notes

### What exists (read before changing)

- `packages/server/src/plugins/static-spa.ts`: `@fastify/static` at `/`, then `setNotFoundHandler`: GET, not `/api`, not asset-shaped → `index.html` (200 text/html); everything else → 404 Problem Details (`https://ancestry-manager.dev/errors/not-found`). The path test uses `request.url` (raw, with query). Preserve: SPA for client routes, `.html`/`.htm` as SPA, no-cache on HTML, asset 404s, `/api` 404s, non-GET 404s.
- `app.ts`: hooks in order: auth (auth mode) or the network-exposed "only /mcp" hook and the local origin guard (local mode), setup-required 503 hook (GET outside `/api`, `/mcp` allowed), routes, `/mcp`, then the SPA plugin last.
- `auth/plugin.ts`: `isSpaRequest` = read method and not an `/api` path → public; unknown public paths reach the not-found handler. So after T1, `/.well-known/…` → 404 JSON without login.
- `transport/streamable-http.ts`: 401 with `www-authenticate: Bearer realm="otlet-mcp"` in both modes. Keep.
- Drift guard `packages/server/src/mcp-tools/claude-plugin.test.ts`: tool names, foreign prefixes (only `mcp__plugin_otlet_otlet__`, except inside allow-foreign regions), versions, wiring, sensitive strings (it flags private IPv4 with four octets, Tailscale names, long hex/base64 strings and `Bearer <literal>` longer than 16 chars, in the plugin, guide, README and CHANGELOG). **Docs must use placeholders** (`http://<server IP>:3000`, `Bearer <token>`).
- `scripts/`: CLIs run with `tsx` from `scripts/package.json`; root `package.json` forwards with `pnpm --filter @otlet/scripts …`. Tests sit next to the file; scripts are a vitest project. `scripts/repo/*` holds repo-wide guards.
- `.gitignore` already ignores `dist/` and `*.zip`.

### Guardrails

- No story or review markers in non-test source comments (guarded). Invented names only. No real token, IP or path in docs.
- Don't touch CLAUDE.md, `_bmad/`, `~/.claude`, Desktop's config, port 3000, the owner's checkouts.
- Untested claims (Desktop chat bridge, claude.ai connector, skill uploads, LAN names from Desktop's Code tab) are written as "not tested yet".

### For 33.5 to copy

- Root README "Agentic research with Claude": one line each for Claude Desktop (the Code tab uses the same plugin: set the address and token in the plugin's options; chat: a custom connector or the local bridge) and claude.ai (custom connector with API key at a public HTTPS address; skills from the marketplace on claude.ai or `pnpm plugin:skill-zips`), linking the guide's sections.
- getotlet.com *Claude plugin* page: the same three sections and the troubleshooting rows (marketplace blocked, Connect/OAuth).
- Settings MCP panel: next to the `claude mcp add` snippet, the plugin lines, and a note "in Claude Desktop set the plugin's options; don't press Connect".
- plugin.json / marketplace descriptions mention Claude Code; if 33.5 rewords them, say Desktop's Code tab too.

### Testing

- Server: vitest inject tests (static-spa fixture; auth integration for auth mode; streamable-http for the header).
- Scripts: vitest on temp folders (`mkdtemp`), cleaned in `afterAll`.
- Live: `E2E_PORT=3996 node packages/web/e2e/serve.mjs` after `pnpm build`; curl the paths; stop by pid.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 33.4], [#Story 33.5]
- [Source: _bmad-output/implementation-artifacts/33-1-plugin-skeleton-mcp-core-skill.md] (S4 tool prefix, S6 guide), [33-3-tree-health-skills.md] (guard additions, live-check pattern)
- [Source: packages/server/src/plugins/static-spa.ts], [transport/streamable-http.ts], [auth/plugin.ts], [app.ts]
- [Source: docs/operating/claude-plugin.md], [docs/operating/mcp-over-http.md#claude-desktop], [docs/operating/auth-mode.md#behind-a-reverse-proxy-hosting]
- Anthropic: support.claude.com "Getting started with custom connectors using remote MCP", claude.com/docs/plugins/platform-support, claude.com/docs/skills/how-to; github.com/geelen/mcp-remote README

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), 2027-01-02, worktree lane-j (from dev at bb7ba00).

### Debug Log References

- T1 red first: the new static-spa test failed (200 text/html for `/.well-known/…`) before the change, passed after. Mutation check: with `isNeverSpaPath` removed from the fallback, the auth-mode test in `tokens.test.ts` fails (`expected 200 to be 404`); restored.
- Live check, throwaway server `E2E_PORT=3996 node packages/web/e2e/serve.mjs` (scratch data repo, isolated env, local mode): `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`, `/mcp/.well-known/openid-configuration` → 404 `application/problem+json`; `/people` → 200 text/html. MCP over HTTP switched on with a generated token (token never printed): POST `/mcp` without it → 401 with `www-authenticate: Bearer realm="otlet-mcp"` only. Server stopped by its own pid (health then unreachable); serve.mjs removed its temp folder and `.repo-path-3996`.
- `pnpm plugin:skill-zips` on the real plugin: six skill zips (8-13 KB) and `otlet-plugin.zip` (68 KB) in `dist/claude-skills/`; `unzip -l` shows `<skill>/SKILL.md` at the top; the plugin zip unpacked into a temp folder passes `claude plugin validate --strict`. Output folder removed afterwards.
- `claude plugin validate --strict .` and `claude plugin validate --strict plugins/otlet`: passed.
- `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 errors (4 existing warnings elsewhere), full `npx vitest --run --maxWorkers=4`: 524 files passed, 3 skipped; 5052 tests passed, 1 expected fail, 43 skipped.

### Completion Notes List

- **Server fix (D1-D3):** the SPA fallback answers `/.well-known/…` and `/mcp/…` with the existing 404 Problem Details instead of `index.html`. No route registered, so `permissions.ts`, the branch-write policy, `local-mode-routes.txt` and the MCP tool pin are unchanged. In auth mode the auth hook already treats those GETs as public web-app requests, so the 404 comes without a login. The `/mcp` 401 keeps `WWW-Authenticate: Bearer realm="otlet-mcp"` with no `resource_metadata` (now pinned exactly, both modes). Other unknown paths behave as before: `/api/*` and asset-shaped misses 404 JSON, non-GET 404 JSON, client routes the SPA.
- **Skill zips (D4):** `pnpm plugin:skill-zips [--out <dir>]` writes `<skill>.zip` per skill (folder at the top) and `otlet-plugin.zip` (for "Upload plugin"), into `dist/claude-skills/` (gitignored; cleared on each default run) using a ~100-line ZIP writer on `zlib` (deterministic, `/` paths, no system `zip`, no dependency). Refuses, writing nothing, if a skill breaks the upload rules.
- **Upload rules (D5):** `scripts/plugin/skill-rules.ts` (name pattern, at most 64 characters, equal to the folder, no "anthropic"/"claude"; description at most 1,024 characters, no `<`/`>`), used by the script and the drift guard. All six skills pass (descriptions 323-603 characters).
- **Skill text (D6):** `otlet-research` now says where the tools come from in Desktop chat and claude.ai (the connector, under its own name) and keeps "only the plugin's tools" for Claude Code. No version bump (see open question 4).
- **Docs (D7):** the guide has a "which Claude app" table and new sections 3 (Desktop Code tab: shared with the CLI, set the two options, don't press Connect, restart; LAN names → IP, untested), 4 (Desktop chat: custom connector or local `mcp-remote` bridge with `env`, `--allow-http`, `--no-oauth`), 5 (claude.ai: public HTTPS on 443 with sign-in on, link to the reverse-proxy guide; custom connector with API key / Authorization: Bearer; skills from the account's plugins page or the zips), seven troubleshooting rows and two maintainer notes. `mcp-over-http.md`'s Desktop section points to the guide, gains the two flags and no longer says connectors need OAuth. Plugin README: a "Claude Desktop and claude.ai" section (title now "Otlet plugin for Claude"). CHANGELOG: two Unreleased bullets.
- **Verified vs not:** verified by tests and live: the server fix, the 401 header, the zips (layout, content, CRC, `unzip -t`, plugin zip validates). **Not tested** (marked in the docs): the Desktop chat bridge with `--no-oauth`, the claude.ai custom connector, installing the plugin from claude.ai's plugins page, skill uploads, whether a claude.ai-synced plugin and a CLI install show twice in Claude Code, LAN names in Desktop's Code tab, the tunnel services named. The Desktop Code tab steps come from the owner's test.
- Untouched: CLAUDE.md, `_bmad/`, root README (33.5), Settings panel (33.5), the owner's checkouts, port 3000, `~/.claude`, Desktop's config. No new dependencies. No sprint-status.yaml in this worktree (gitignored), so only the story file carries the status.

**Open questions / decisions for the owner**

1. **Untested paths.** Please try, in this order: (a) Desktop Code tab after the fix (Connect should now fail with a clear "no OAuth" message instead of the JSON parse error, though the fix is to set the options); (b) claude.ai → Customize → Plugins → add `joezilla/otlet#dev` (if the UI takes `#branch`) and check that the skills load and the plugin's MCP entry is skipped quietly; (c) the Desktop chat bridge.
2. **Plugin from the claude.ai account vs CLI install.** Anthropic says an account plugin syncs into Claude Code. If you install both, Claude Code may show two `otlet` plugins; the guide says keep one. Worth checking once.
3. **Team/Enterprise connectors share one token.** The guide warns that everyone's changes are then recorded as that token's user. If Otlet should support per-person sign-in from claude.ai, that is OAuth: its own story (Epic 30 territory).
4. **Version bump.** `otlet-research` changed (like 33.2/33.3's changes) without a bump; the release that ships Epic 33 needs 3.0.1 or 3.1.0 across app, plugin and `prompt_template_id`s so installed copies update.
5. **Reserved words.** The drift guard refuses "claude"/"anthropic" in skill names (a Claude API rule). No current skill is affected; drop the rule if you disagree.

**For 33.5 to copy** (also in Dev Notes): root README lines for Desktop (Code tab = same plugin, set options, don't press Connect; chat = connector or bridge) and claude.ai (connector with API key at a public HTTPS address; skills via account plugins page or `pnpm plugin:skill-zips`), linking guide §3-§5; getotlet.com *Claude plugin* page with the same three sections and the troubleshooting rows; Settings MCP panel: the plugin lines and "in Desktop set the plugin's options; don't press Connect"; plugin.json/marketplace descriptions could mention Desktop's Code tab.

### File List

- `packages/server/src/plugins/static-spa.ts` (modified: `isNeverSpaPath`, fallback skips it)
- `packages/server/src/plugins/static-spa.test.ts` (modified: discovery paths, look-alike routes)
- `packages/server/src/auth/tokens.test.ts` (modified: auth-mode 401 header and discovery 404)
- `packages/server/src/transport/streamable-http.test.ts` (modified: exact 401 header)
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (modified: sensitive scan covers mcp-over-http.md; the upload-rules check moved to skill-zips.test.ts in review)
- `packages/server/src/app.ts` (review: OAuth paths answer a JSON 404 before the other request rules)
- `packages/server/src/app-local-origin-guard.test.ts` (review: OAuth probes in local mode, loopback and network bind)
- `scripts/plugin/skill-rules.ts` (new)
- `scripts/plugin/zip.ts` (new)
- `scripts/plugin/skill-zips.ts` (new)
- `scripts/plugin/skill-zips.test.ts` (new)
- `scripts/package.json`, `package.json` (modified: `plugin:skill-zips`)
- `plugins/otlet/skills/otlet-research/SKILL.md` (modified: tools outside Claude Code)
- `plugins/otlet/README.md` (modified: title, Desktop and claude.ai section)
- `docs/operating/claude-plugin.md` (modified: app table, sections 3-5, troubleshooting, maintainer notes; later sections renumbered)
- `docs/operating/mcp-over-http.md` (modified: Desktop section)
- `CHANGELOG.md` (modified: Unreleased)
- `_bmad-output/implementation-artifacts/33-4-desktop-and-claude-ai.md` (this story)

## Change Log

- 2027-01-02: Story created (bmad-create-story) on lane-j; status ready-for-dev.
- 2027-01-02: Implemented (bmad-dev-story): server fix, skill zips and upload rules, skill wording, docs; checked live on port 3996; status review.
- 2027-01-02: Code review (bmad-code-review): 24 patches applied, 2 deferred, 1 dismissed; Connect checked with the MCP SDK client on port 3996; status done.
