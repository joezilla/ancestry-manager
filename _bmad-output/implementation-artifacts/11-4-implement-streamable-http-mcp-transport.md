# Story 11.4: Implement Streamable HTTP MCP Transport

Status: review

## Story

**As** an AI peer, **I want** the MCP server to support Streamable HTTP transport in addition to stdio, **so that** Claude Code (and other remote MCP clients) can connect over HTTP, locally or from another machine.

## Context

Implemented 2026-12-19 at the user's request ("expose the MCP endpoints to Claude Code remotely, via http"), ahead of the rest of Epic 11. Acceptance criteria: `_bmad-output/planning-artifacts/epics.md` → Story 11.4. Docker packaging remains with Stories 11.3 / 11.5.

## Tasks / Subtasks

- [x] `transport/http-exposure.ts`: `MCP_TRANSPORT` (stdio | streamable-http | both), `HOST`, `MCP_HTTP_TOKEN` (≥32 chars), `MCP_ALLOWED_HOSTS`; refuses a network bind without a token and a network bind for stdio only
- [x] `transport/streamable-http.ts`: `/mcp` on the Fastify port, stateless (fresh `buildMcpServer()` + transport per POST, JSON responses), bearer check with constant-time comparison, Host-header guard without a token, 405 for GET/DELETE, `mcp_http` request log (token never logged)
- [x] `app.ts`: mounts `/mcp` when enabled; on a network bind, non-loopback clients get 403 for everything but `/mcp` (new `ERROR_TYPES.forbidden`)
- [x] `index.ts`: resolves the settings, binds `HOST`, attaches stdio only when asked
- [x] Docs: `docs/operating/mcp-over-http.md` (Claude Code `claude mcp add --transport http`, Claude Desktop via `mcp-remote`, encrypted paths for remote use); pointer in `running-natively.md`
- [x] Tests: `http-exposure.test.ts` (13), `streamable-http.test.ts` (8) with the SDK's own Streamable HTTP client over a real socket (same tool catalog as stdio, read + staged write tools, provenance enforced, 401/403/405, remote-only-/mcp guard)

## Dev Notes

- Tool catalog and behavior are the stdio server's by construction (same `buildMcpServer`); provenance travels in tool arguments, so nothing is transport-specific.
- Found, not fixed (pre-existing): the MCP `search` tool returns a 500 for FTS5 syntax such as a hyphenated term (`nothing-here` → "no such column: here").

### Follow-up: Settings screen (2026-12-19, user request)

- `/settings` (user menu → Settings): switch MCP over HTTP on/off at runtime, generate / rotate / remove the bearer token (shown once), copy Claude Code and Claude Desktop configs.
- `settings/mcp-http-settings.ts`: runtime store layered over the environment (env wins and locks); persisted to `.ancestry-manager-state/mcp-http.json` (mode 0600, SHA-256 of the token only); the state directory now gets its own `.gitignore` (`*`) — the user's data repo had no `.gitignore`, so the index DB was only untracked, not ignored.
- `/mcp` is always mounted when the store is present and answers 404 while switched off; a network bind accepts a Settings-screen token at startup.
- `routes/settings-mcp.ts`: GET/PUT `/api/settings/mcp`, POST/DELETE `/api/settings/mcp/token`; Host-header check (DNS rebinding can't read a fresh token) and JSON-only bodies (no cross-site form / text/plain request); `cache-control: no-store` on the token response; can't remove the token while network-exposed.
- Web: `features/settings/McpSettingsPanel.tsx`, `routes/settings.tsx` (was a placeholder), `apiPut` in the API client.
- Tests: `mcp-http-settings.test.ts` (8), `settings-mcp.test.ts` (6), `McpSettingsPanel.test.tsx` (6), transport tests updated. Full suite 2547 passed / 3 skipped. Browser check on a fresh repo: switch on → `/mcp` 401 without token; token shown once; settings file 0600 with hash only; data repo `git status` clean.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Full suite 2530 passed / 3 skipped (Node 24), typecheck and build clean, lint at the 98-problem baseline, audit clean.
- Built server checked with curl: refuses `HOST=0.0.0.0` without a token; 401 without the token; `initialize` + `tools/list` (27 tools) with it; token absent from logs.

### File List

- packages/server/src/transport/http-exposure.ts (new), http-exposure.test.ts (new), streamable-http.ts (new), streamable-http.test.ts (new)
- packages/server/src/app.ts, packages/server/src/index.ts, packages/server/src/problem-details.ts
- docs/operating/mcp-over-http.md (new), docs/operating/running-natively.md
