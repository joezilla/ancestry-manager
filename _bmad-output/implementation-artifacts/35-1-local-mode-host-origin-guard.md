# Story 35.1: Local-mode Host/Origin guard

Status: done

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

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor; reviewed commit de42d36): 11 patch, 2 defer, 4 dismissed. Would-be decisions resolved conservatively (close the bypass; keep localhost/127.0.0.1/[::1], the Vite proxy, run.sh, Playwright on 3997, stdio MCP and Node MCP clients on /mcp working); `MCP_ALLOWED_HOSTS` keeps its name.

- [x] [Review][Patch] A page served by another program on this machine (another port) passed as "own site": Origin matched by name on any port and `Sec-Fetch-Site: same-site` was never refused, so e.g. `http://localhost:8888` could multipart-upload and write. Decision: Origin must be the request's own origin (same name and port as `Host`, default ports understood; `isOwnOrigin`), and any `Sec-Fetch-Site` other than `same-origin`/`none` is foreign (also fails closed on unknown or repeated values). The Vite proxy (`Host: localhost:5173`, `Origin: http://localhost:5173`) still matches [packages/server/src/transport/local-origin-guard.ts:213]
- [x] [Review][Patch] The cross-site navigation exemption also let another site frame the app (clickjacking approve/delete). Decision: exemption needs `Sec-Fetch-Dest: document`, and every allowed local-mode answer carries `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'` (own-origin frames keep working) [packages/server/src/transport/local-origin-guard.ts:200]
- [x] [Review][Patch] `/api` and `/mcp` were recognised on the raw target, so `/%61pi/...` (router decodes) counted as a page for the navigation exemption, and an absolute-form target hid `/mcp`. Now classified with `routerPath` (absolute-form reduced, percent-decoded, dot segments and repeated slashes resolved, lower-cased; undecodable = API); skipping the Host check still needs the exact `/mcp` path [packages/server/src/transport/local-origin-guard.ts:195]
- [x] [Review][Patch] A same-machine proxy or tunnel (`tailscale serve`, `cloudflared`, `ngrok`) plus the documented `MCP_ALLOWED_HOSTS` example handed other devices the unauthenticated app, contradicting AC 8. Decision: in local mode requests carrying forwarding headers (`Forwarded`, `X-Forwarded-For`, `X-Forwarded-Host`, `X-Real-IP`; the list is now shared with blob maintenance) are refused everywhere but `/mcp`; the `tailscale serve` example is gone from the docs, which now say a proxy or tunnel name does not open the app (Vite's proxy sends no forwarding headers: `xfwd` is off) [packages/server/src/transport/local-origin-guard.ts:198]
- [x] [Review][Patch] No test that localhost keeps working with `MCP_ALLOWED_HOSTS` set or on a network bind (code was right: the defaults are always in the list); tests added [packages/server/src/app-local-origin-guard.test.ts:125]
- [x] [Review][Patch] Loopback addresses other than the three names (`HOST=127.0.0.2`, `127.x.y.z`, `[::ffff:127.0.0.1]`) got 403 on everything. Any loopback IP literal is now accepted as this machine's name (`localHostAllowed`); look-alike names (`127.0.0.1.nip.io`) are not. Missing Host / HTTP/2 and extension origins: not changed (HTTP/1.1 requires Host; HTTP/2 isn't enabled) [packages/server/src/transport/local-origin-guard.ts:197]
- [x] [Review][Patch] The refusal pointed at a port-less `http://localhost` and the log carried only the reason. Detail now says to open the app at localhost or 127.0.0.1 on the server's port, or list the name, or use auth mode; the warn log adds the refused Host, Origin (clipped) and route pattern (not the URL, which may hold record ids) [packages/server/src/transport/local-origin-guard.ts:233]
- [x] [Review][Patch] A third copy of the loopback list remained in `resolveHttpExposure`. `DEFAULT_LOCAL_HOSTS` now lives in `http-exposure.ts` and is re-exported by the guard and used by blob maintenance; app.ts already passes the one `exposure.allowedHosts` to both [packages/server/src/transport/http-exposure.ts:55]
- [x] [Review][Patch] `Origin: null` on `/mcp` rested on the SDK refusing non-JSON bodies. The guard now accepts `null` there only on requests a browser can't send without a preflight (JSON POST, a session header, DELETE); a sandboxed frame's `text/plain` POST is refused [packages/server/src/transport/local-origin-guard.ts:210]
- [x] [Review][Patch] AC 9 gaps: `[::1]` with a same-origin Origin through `buildApp`, and the cross-site navigation test only asserted "not 403". Added; the navigation test now serves a fixture SPA (`STATIC_SPA_ROOT`) and checks the page and the frame headers [packages/server/src/app-local-origin-guard.test.ts:95]
- [x] [Review][Patch] Docs: the `/mcp` Origin rules hold in local mode only, and "desktop clients send no Origin" was overstated. `mcp-over-http.md` now says local mode, names Node-based clients, the `null` rule, and that a desktop app with its own Origin is refused (use stdio or a Node bridge) [docs/operating/mcp-over-http.md:49]
- [x] [Review][Defer] Tokenless `/mcp` behind a same-machine tunnel that rewrites `Host` to localhost is reachable by whoever reaches the tunnel (forwarding headers not checked on `/mcp`) [packages/server/src/transport/local-origin-guard.ts:196] — deferred, pre-existing
- [x] [Review][Defer] `MCP_ALLOWED_HOSTS` entries are not validated (unbracketed IPv6, scheme, path, wildcard never match silently) [packages/server/src/transport/http-exposure.ts:90] — deferred, pre-existing

Dismissed (4): requests with neither Origin nor Fetch Metadata pass (every current browser sends Origin on a cross-origin POST; requiring one would break CLI clients); guard position relative to routes (verified: registered on the root instance before every route, the setup hook, `/mcp` and the SPA); Vite `--host` opened from a LAN phone is refused (intended by AC 8; listing the address in `MCP_ALLOWED_HOSTS` is the explicit dev opt-in); T6 "build" ticked though the web step hit the watcher's build lock (disclosed in the Debug Log; web built separately).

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
- Code review 2027-01-01 (11 patches, see Review Findings). Deviations from the Dev Notes decisions introduced by the review: (a) Origin is no longer port-agnostic: it must be the request's own origin (name and port equal to `Host`), and `Sec-Fetch-Site: same-site` is refused like `cross-site` (AC 5's "same-site" case now refused; the app's own pages send `same-origin`); an `Origin` from another port is refused on `/mcp` too (a browser there could never pass the preflight anyway). (b) "No forwarding-header rule globally" is reversed: local mode refuses `Forwarded`/`X-Forwarded-For`/`X-Forwarded-Host`/`X-Real-IP` everywhere but `/mcp`, so a same-machine `tailscale serve`/tunnel no longer exposes the app (AC 8). (c) Any loopback IP literal is accepted as a Host. (d) Cross-site navigations need `Sec-Fetch-Dest: document`; allowed answers carry `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`. (e) `Origin: null` on `/mcp` only on non-simple requests. (f) Paths classified as the router sees them. (g) `DEFAULT_LOCAL_HOSTS` moved to `http-exposure.ts`. `blob-maintenance.test.ts`: the own-page case now sends `Host: localhost:3000` (inject's default `localhost:80` is not the same origin as `http://localhost:3000`).
- Review verification: `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); vitest 464 files passed / 2 skipped, 4325 tests passed / 34 skipped; Playwright (own server on 3997, the watcher's current `dist`) 189 passed / 3 skipped, no refusals in its server log. The known flake "the delete waits for an upload holding the gate" failed once in a partial run and passed 3/3 alone and in the full run.

### File List

- packages/server/src/transport/local-origin-guard.ts (new)
- packages/server/src/transport/local-origin-guard.test.ts (new)
- packages/server/src/app-local-origin-guard.test.ts (new)
- packages/server/src/app.ts
- packages/server/src/routes/blob-maintenance.ts
- packages/server/src/transport/http-exposure.ts (comment; review: DEFAULT_LOCAL_HOSTS)
- packages/server/src/auth/auth.integration.test.ts
- packages/server/src/routes/blob-maintenance.test.ts (review)
- _bmad-output/implementation-artifacts/deferred-work.md (review)
- docs/operating/mcp-over-http.md
- docs/operating/running-natively.md
- docs/design/identity-access-spec.md
- _bmad-output/implementation-artifacts/35-1-local-mode-host-origin-guard.md
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

### Change Log

- 2027-01-01: Story 35.1 implemented: local-mode Host/Origin guard, shared with blob maintenance; tests and docs. Status → review.
- 2027-01-01: Code review: 11 patches applied, 2 deferred, 4 dismissed. Status → done.
