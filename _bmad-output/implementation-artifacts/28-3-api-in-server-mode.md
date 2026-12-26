# Story 28.3: API in server mode

Status: done

<!-- Created 2026-12-25 by bmad-create-story (overnight run). Epic 28, after 28.2. Contract: server-deployment-spec §1, §3, §8; ADR-P5 decisions 2, 10. -->

## Story

As the owner,
I want the server to behave well as a long-running container (an explicit server mode that requires auth, honest health, useful logs without secrets, and a shutdown hook for the final push),
so that it starts cleanly, reports its state, logs usefully and never loses a queued write.

## Acceptance Criteria

1. **Server mode switch.** `resolveServerMode(env, tomlText)` in `server/src/server-mode.ts`:
   - `ANCESTRY_SERVER_MODE=on|true|1` turns it on; unset, empty or `off` means local mode, unchanged.
   - In server mode:
     - auth is **on** when `ANCESTRY_AUTH` and `[auth] enabled` are unset;
     - an explicit off from either source stops the start with a `ServerModeError` naming the fix;
     - `ANCESTRY_STATE_DIR` is required (absolute), with a clear error.
   - The effective auth value is passed to `resolveAuthMode` without mutating `process.env`.
2. **Health.** `GET /api/health` adds:
   - `status: 'starting' | 'setup-required' | 'ready'`, from `ctx.lifecycle`, default `'ready'`;
   - `server_mode: boolean`.
   - While `status === 'starting'` it answers 503 with the same body. Push status is never included.
3. **Logs.**
   - Server logs stay JSON lines (pino) on stderr; Docker captures stderr. *Deviation from spec §8's "stdout": stdout stays reserved for MCP stdio frames even in `both` mode. The spec is updated.*
   - The pino instance redacts secret paths: S3 key fields in both snake and camel case, `password`, `token`, `secret*`, and the `authorization` and `cookie` headers.
   - At start, the server logs one `settings` line naming each setting's **source** (env, toml, app, default) and the resolved config and state folders, never values of secrets.
4. **Shutdown hooks.** `ctx.shutdownHooks` is a list of named async hooks.
   - They run after the write queue drains and before the index closes, each bounded at 10 s, with errors logged and not fatal.
   - This is where 28.5 registers the final push.
   - The order is tested through an exported `runShutdownHooks()`.
5. **Network rules unchanged:** a network bind with auth off still refuses (regression test). With auth on and plain http, the existing warning stays.
6. **Local mode unchanged:** the full suite passes; no new required setting.

## Tasks / Subtasks

- [x] T1. `server/src/server-mode.ts` + tests (AC 1).
- [x] T2. Wire it into `index.ts` before auth resolution; `ctx.serverMode`, `ctx.lifecycle` (AC 1, 2).
- [x] T3. Health fields + tests (AC 2).
- [x] T4. pino redaction + the settings-source summary + a log-capture test that no secret appears (AC 3).
- [x] T5. `runShutdownHooks` + wiring + test (AC 4).
- [x] T6. Regression test for AC 5; full suite, typecheck, lint; spec §8 note.

## Dev Notes

- `index.ts main()` builds the context first, then resolves exposure and auth. Server-mode validation must run **before** `buildServerContext`, so a missing `ANCESTRY_STATE_DIR` fails before any state is written.
- `resolveAuthMode(env, toml)` reads `ANCESTRY_AUTH`, then `[auth] enabled`. Pass `{ ...process.env, ANCESTRY_AUTH: 'on' }` when server mode implies it.
- The health route is public and in `SETUP_PHASE` (27.2). Keep it that way.
- No new dependency.

### Review Findings

Code review 2026-12-25 (Blind Hunter; a combined Edge Case and Acceptance pass). Recommendations were accepted on the owner's standing instruction.

- [x] [Review][Patch] Server mode refused only "off" and "false"; `0`, `no` and other spellings slipped through. It now refuses anything but an explicit on, **and** checks after `resolveAuthMode` (`assertServerModeAuth`). The "server mode" log line moved after that check [server-mode.ts, index.ts]
- [x] [Review][Patch] Fastify's own logger (`request.log`) had no redaction. Added in `app.ts`, with a test through the real app logger (mutation-checked) [app.ts, server-mode.test.ts]
- [x] [Review][Patch] Redaction list widened: more secret key names (session token, access/refresh token, client secret, API key, password variants, setup code, authorization, cookie), three levels deep, plus `set-cookie` [context.ts]
- [x] [Review][Patch] Shutdown hooks:
  - one shared 10 s budget; the running hook gets an `AbortSignal`, and the rest are skipped;
  - hooks get `queueIdle` (the final push is skipped when the queue didn't drain);
  - a second SIGTERM no longer starts a second shutdown [shutdown-hooks.ts, index.ts, context.ts]
- [x] [Review][Patch] The bounded shutdown steps add up to about 87 s, more than the 60 s grace. Compose `stop_grace_period` is now 120 s; ADR-P5 decision 10 and spec §8/§9 were updated [docker-compose.yml, docs]
- [x] [Review][Patch] The state folder was validated only as a side effect of the settings log line. It is validated explicitly now, and the summary is guarded [context.ts]
- [x] [Review][Patch] `ctx.lifecycle` was never set. It is set to `ready` after listen; `starting` and `setup-required` come with 28.6's early listen [index.ts]
- [x] [Review][Patch] Configuration errors (`ServerModeError`, `StatePathError`, settings and auth errors) print one plain line instead of a stack trace [index.ts]
- [x] [Review][Patch] Tests that didn't test what they claimed were fixed: the "explicit on" test, a log test through the real logger, and the test count in the notes [server-mode.test.ts]
- [x] [Review][Defer] No integration test of `index.ts` ordering (server mode before the context, hooks before the index close). `main()` isn't factored for it; 28.6 restructures start-up and adds one.
- [x] [Review][Defer] Secrets inside free text (an `err.message` from S3, URLs with query tokens) can't be redacted by key; no such logging is known today.
- [x] [Review][Dismiss] An invalid `ANCESTRY_SERVER_MODE` value stops a local start: intended, since a typo must not silently mean local mode.

Also fixed while testing 28.4 (container smoke test): a lock file holding **our own pid** that this process doesn't hold is a leftover from a killed earlier container (containers start numbering processes at 1). It is taken over instead of refusing to start [context.ts, context.lockfile.test.ts].

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Full suite: 403 files passed, 2 skipped; 3587 tests passed, 33 skipped. Typecheck exit 0. No new lint errors.

### Completion Notes List

- `server/src/server-mode.ts`, `resolveServerMode(env, toml)`:
  - `ANCESTRY_SERVER_MODE` accepts on, true, 1 or yes, and off, false, 0 or no;
  - server mode requires an absolute `ANCESTRY_STATE_DIR`;
  - it implies auth on through a copied environment (`authEnv`; `process.env` is never mutated);
  - an explicit off from the environment or `[auth] enabled` refuses to start.
  - It is checked in `index.ts` **before** `buildServerContext`.
- `ServerContext` gains `serverMode`, `lifecycle` and `shutdownHooks`, plus the types `LifecycleStatus` and `ShutdownHook`.
- `/api/health` adds `status` (503 while starting) and `server_mode`. Push and sync data never appear in it (test).
- Logs:
  - pino `redact` (`LOG_REDACT_PATHS`): S3 keys in both cases, `password`, `token`, `secret`, and the `authorization` and `cookie` headers;
  - a startup line `settings` with each setting's source and the config and state folders, never values.
  - Logs stay on stderr; spec §8 and §1 were updated (deviation recorded there).
- `runShutdownHooks()` (`shutdown-hooks.ts`): in order, 10 s bound per hook, failures logged. It is wired after the write queue drains, before fsmonitor stop and the index close.
- AC 5: `transport/http-exposure.test.ts` covers `assertNetworkBindHasToken` only. The server-mode guarantee is enforced by the post-condition `assertServerModeAuth` (unit-tested). The `index.ts` gate itself has no integration test (deferred).
- Tests: `server-mode.test.ts` (8 at first, 10 after review) and `routes/health.test.ts` (+2).

### File List

- packages/server/src/server-mode.ts (new), packages/server/src/server-mode.test.ts (new)
- packages/server/src/shutdown-hooks.ts (new)
- packages/server/src/context.ts
- packages/server/src/index.ts
- packages/server/src/routes/health.ts, packages/server/src/routes/health.test.ts
- docs/design/server-deployment-spec.md (§1, §8 log destination)

## Change Log

- 2026-12-25: Story created (ready-for-dev).
- 2026-12-25: Implemented; status review.
- 2026-12-25: Code review: 9 patches, 2 deferred, 1 dismissed; status done.
