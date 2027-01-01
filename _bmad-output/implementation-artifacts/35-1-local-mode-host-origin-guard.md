# Story 35.1: Local-mode Host/Origin guard

Status: review

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: architecture-review-2027-01-01.md Top 10 #1 and finding I-1. Surveyed on dev at c84fd7f. -->

## Story

As the owner running Rootline on my own machine (local mode, no sign-in),
I want the server to answer only requests that are addressed to it by its own name and sent from its own pages,
so that a web page I happen to open elsewhere cannot read my archive through DNS rebinding or store files and approve writes through a cross-site request.

## Scope

**In:**
- one global `onRequest` guard in local mode (no `auth` runtime) that refuses a foreign `Host`, a `Sec-Fetch-Site: cross-site` request, and a foreign or `null` `Origin`;
- a shared helper (`packages/server/src/transport/local-origin-guard.ts`) that the blob-maintenance guard reuses, so the two copies cannot drift;
- the existing `MCP_ALLOWED_HOSTS` becomes the documented opt-in for extra names of this machine (e.g. a `tailscale serve` name) for the whole app in local mode, not only `/mcp`;
- tests for the two attacks and the allowed clients; docs.

**Out:** auth mode (its own same-origin + CSRF checks in `auth/plugin.ts` stay as they are); `Host` checks on `/mcp` (it keeps its own token-or-Host rule in `McpHttpSettings.authorize`); CORS (never); forwarding-header rules outside blob maintenance.

## Evidence (verified against the code at c84fd7f)

- `packages/server/src/app.ts:205-229`: in local mode the only request guard runs when `exposure.networkExposed` and only checks the client IP. On the default loopback bind nothing checks `Host` or `Origin`. Confirmed.
- Only `routes/settings-mcp.ts:37` (Host) and `routes/blob-maintenance.ts:68-94` (loopback IP, Host, forwarding headers, `sec-fetch-site`, Origin) check for themselves. Confirmed.
- `POST /api/upload_attachment` is multipart (`@fastify/multipart`, app.ts:186-194), a CORS "simple request": a cross-site `<form enctype="multipart/form-data">` or `fetch(..., {mode:'no-cors'})` reaches it without a preflight. Confirmed.
- No CORS plugin is registered (project-context: "No CORS, ever"), so a cross-origin page can never *read* a response, only send; a rebinding page reads because the browser thinks it is same-origin — the Host check is what stops that.

## Acceptance Criteria

1. **Host (DNS rebinding).** In local mode, a request whose `Host` header (name; port ignored for the default names) is not in `exposure.allowedHosts` (`localhost`, `127.0.0.1`, `[::1]`, plus `MCP_ALLOWED_HOSTS`) is answered `403` `application/problem+json` (`type` forbidden) before any route runs. A missing `Host` is refused. Applies to `/api/*`, the web app and static files. Without an `exposure` (tests), the default loopback names apply.
2. **Cross-site.** A request with `Sec-Fetch-Site: cross-site` is refused `403`, except a `GET`/`HEAD` top-level navigation (`Sec-Fetch-Mode: navigate`) to a non-`/api`, non-`/mcp` path, so a link into the app from another site (mail, the docs site) still opens the page.
3. **Origin.** A request carrying an `Origin` whose host is not allowed (same list, same matching), or an unparseable or `null` Origin, is refused `403`. A cross-site multipart `POST /api/upload_attachment` (Origin `http://evil.example`, no preflight) is refused and stores nothing.
4. **`/mcp`.** The guard does not check `Host` on `/mcp` (the MCP route keeps answering its JSON-RPC 401/403 from `McpHttpSettings.authorize`, and a LAN client with the bearer token on a network bind keeps working). It does refuse `Sec-Fetch-Site: cross-site` and a foreign Origin there (MCP spec: servers must validate Origin). `Origin: null` is allowed on `/mcp` only, for non-browser tools and desktop shells (a browser can't send JSON there without a preflight, which is never approved).
5. **Allowed clients keep working:** the web app on `http://localhost:<port>` and `http://127.0.0.1:<port>` (same-origin requests with or without `Origin`, `Sec-Fetch-Site: same-origin|same-site|none`); the Vite dev server on 5173 (proxy with `changeOrigin: false` forwards `Host: localhost:5173`, Origin `http://localhost:5173`); MCP over stdio (no HTTP); MCP over streamable HTTP from Node-based clients (Claude Code, `mcp-remote`: Node `fetch` sends no `Origin` and no `Sec-Fetch-Site`, verified on Node 24.24); the Playwright server on 3997; the Docker healthcheck (auth mode; unaffected).
6. **Auth mode is unchanged:** the guard is not registered when `auth` is given.
7. **Blob maintenance** uses the shared helper for its Host/cross-site/Origin checks; its behaviour and existing tests are unchanged.
8. **Opt-in for other names:** `MCP_ALLOWED_HOSTS` is documented as "other names this machine answers to" for the whole local-mode app (web app, API and tokenless `/mcp`), in `docs/operating/mcp-over-http.md`, `docs/operating/running-natively.md` and the `http-exposure.ts` header. There is no documented way to reach the local-mode web app from another device (a network bind serves only `/mcp`, IA spec §1 "off / non-loopback"); that stays so.
9. **Tests (red first):** DNS-rebinding Host on `/api/query` and on the SPA; foreign Origin on a JSON POST; cross-site multipart upload without preflight (nothing stored); `Origin: null`; `Sec-Fetch-Site: cross-site` without Origin; cross-site navigation to the SPA allowed; localhost and 127.0.0.1 and `[::1]` allowed, with and without same-origin Origin; Vite-proxy shape allowed; `MCP_ALLOWED_HOSTS` name allowed; `/mcp` with foreign Host still reaches the MCP route's own answer; `/mcp` Node-client shape allowed; `/mcp` foreign Origin refused; auth mode not affected.
10. No new routes, tools, dependencies or config-schema fields; `permissions.ts`, `local-mode-routes.txt` and the MCP pin untouched.

## Tasks / Subtasks

- [x] T1 Shared helper `transport/local-origin-guard.ts` (AC 1-4, 7)
  - [x] `isCrossSite(headers)`, `originAllowed(origin, allowedHosts, { allowNull })`, `localRequestRefusal(request, allowedHosts)` returning a reason or null, `registerLocalOriginGuard(app, { allowedHosts })`
  - [x] unit tests in `local-origin-guard.test.ts`
- [x] T2 Wire into `app.ts` in local mode, after the network-exposed IP hook, before the setup hook (AC 1-6)
- [x] T3 Blob maintenance reuses the helper (AC 7)
- [x] T4 Integration tests through `buildApp` (AC 9), incl. the multipart upload and `/mcp`
- [x] T5 Docs: `http-exposure.ts` header, `mcp-over-http.md`, `running-natively.md`, IA spec §1 note (AC 8)
- [x] T6 Full verification: build, typecheck (exit code), lint, vitest, Playwright on 3997

## Dev Notes

### Decisions (recorded, conservative)

- **Port-agnostic name match for Origin**, same as `hostAllowed` and the blob-maintenance guard: DNS rebinding works through the attacker's host *name*. Residual: a page served by another program on this machine's loopback (another port) is trusted, as it already is for blob maintenance; that program can already act on the machine.
- **Reuse `MCP_ALLOWED_HOSTS`** rather than adding a new variable: `exposure.allowedHosts` already means "this machine's names" for the settings API. A new name would be a second list to keep in step.
- **`Origin: null` refused** outside `/mcp` — sandboxed iframes on any site send it, which is exactly the multipart CSRF case.
- **Cross-site navigations allowed** (GET/HEAD, `navigate`, non-API): refusing them would break links into the app; a navigation can't read the response for the attacker.
- **No forwarding-header rule globally**: would break a same-machine `tailscale serve` with `MCP_ALLOWED_HOSTS`; blob maintenance keeps its stricter rule.

### What must be preserved

- `app.ts` network-exposed hook: non-loopback clients reach only `/mcp`.
- `streamable-http.test.ts:134` expects `/mcp` with `host: evil.example` to get the MCP route's own `bad_host` JSON-RPC answer — so the guard skips Host on `/mcp`.
- Fastify `inject()` defaults `Host: localhost:80` — existing tests pass the Host check unchanged.
- Settings-MCP route guard stays (defence in depth).

### Files

- NEW `packages/server/src/transport/local-origin-guard.ts`, `local-origin-guard.test.ts`, `app-local-origin-guard.test.ts` (integration)
- UPDATE `packages/server/src/app.ts`, `routes/blob-maintenance.ts`, `transport/http-exposure.ts` (comment), docs listed in T5

### References

- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md — Top 10 #1, I-1]
- [Source: docs/design/identity-access-spec.md §1 modes table, §CSRF rule 2]
- [Source: docs/operating/mcp-over-http.md — MCP_ALLOWED_HOSTS]
- [Source: _bmad-output/project-context.md — "No CORS, ever"]
- MCP spec (streamable HTTP, security warning): servers MUST validate the Origin header to prevent DNS rebinding.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-dev-story, 2027-01-01.

### Debug Log References

- Red: `app-local-origin-guard.test.ts` 5 of 8 failed before the guard was wired (rebinding, multipart CSRF, foreign Origin, opt-in name, /mcp Origin); green after.
- Verified Node 24.24 `fetch` (what the MCP SDK client uses in Claude Code / mcp-remote) sends no `Origin` and no `Sec-Fetch-Site`, only `Sec-Fetch-Mode: cors`.
- `pnpm build`: schema, core, server built; the web step hit Vite's build lock held by the owner's `vite build --watch` (run.sh) in this worktree. Not touched; web verified with `tsc -b` plus `vite build --bypass-lock --outDir /tmp/am351-dist` (ok).
- Live check on an own scratch server on 3997 (`e2e/serve.mjs`, `MCP_TRANSPORT=both`): own page 200, rebinding Host 403, cross-origin multipart upload 403, tokenless `/mcp` from curl 200. Stopped afterwards.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- New `transport/local-origin-guard.ts`: `isCrossSite`, `originAllowed`, `localRequestRefusal`, `registerLocalOriginGuard`. Registered in `app.ts` only when `auth` is absent (local mode), after the network-bind IP hook and before the setup hook, so it runs before every route, the SPA and static files. 403 `problem+json` (forbidden), log line `local_request_refused` with the reason only.
- Rules: Host must be one of `exposure.allowedHosts` (default loopback names; `MCP_ALLOWED_HOSTS` adds names); `Sec-Fetch-Site: cross-site` refused except GET/HEAD navigations to non-API pages; Origin must be an allowed name (any port), `null` refused. `/mcp`: no Host check (kept in `McpHttpSettings.authorize`), `Origin: null` accepted, foreign Origin / cross-site refused.
- Blob maintenance now calls the shared `isCrossSite` / `originAllowed` / `DEFAULT_LOCAL_HOSTS`; behaviour identical, its tests unchanged and green.
- Decisions recorded in Dev Notes (port-agnostic names, reuse of `MCP_ALLOWED_HOSTS`, null Origin, navigation exception, no global forwarding-header rule).
- No routes, tools, dependencies or schema fields added; permissions.ts, local-mode-routes.txt and the MCP pin untouched.
- Verification: `pnpm build` (see debug log), `pnpm -s typecheck` exit 0, `pnpm lint` 0 errors (4 pre-existing warnings), vitest 464 files passed / 2 skipped, 4315 tests passed / 34 skipped; Playwright 189 passed / 3 skipped, no 403 in its server log.

### File List

- packages/server/src/transport/local-origin-guard.ts (new)
- packages/server/src/transport/local-origin-guard.test.ts (new)
- packages/server/src/app-local-origin-guard.test.ts (new)
- packages/server/src/app.ts
- packages/server/src/routes/blob-maintenance.ts
- packages/server/src/transport/http-exposure.ts (comment)
- packages/server/src/auth/auth.integration.test.ts
- docs/operating/mcp-over-http.md
- docs/operating/running-natively.md
- docs/design/identity-access-spec.md
- _bmad-output/implementation-artifacts/35-1-local-mode-host-origin-guard.md
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

### Change Log

- 2027-01-01: Story 35.1 implemented: local-mode Host/Origin guard, shared with blob maintenance; tests and docs. Status → review.
