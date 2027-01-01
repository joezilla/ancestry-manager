# Story 35.19: Dependency hygiene

Status: review

<!-- Epic 35 (Harden and simplify). Source: architecture-review-2027-01-01.md § "CVEs and dependencies". Size S. -->

## Story

As the owner of a self-hosted archive,
I want the dependency tree free of known advisories, the deprecated `fluent-ffmpeg` gone, and dependency and
action updates proposed automatically against pinned versions,
so that `pnpm audit` is clean, the server image carries no unmaintained packages, and CI runs only the action
code I reviewed.

## Acceptance Criteria

1. **`fluent-ffmpeg` is dropped.** `fluent-ffmpeg` and `@types/fluent-ffmpeg` are removed from
   `packages/server/package.json` and the lockfile. Audio/video metadata is read by running the probed `ffprobe`
   binary directly with `execFile` and JSON output (`-v error -print_format json -show_format -show_streams`,
   followed by the existing `ffprobeOptions(input)` safety flags, then the input). Behaviour is unchanged:
   - the binary run is the one the startup probe found (`ctx.ffprobeStatus.binary_path`), never a PATH re-search
     at run time (replaces the old `setFfprobePath` pin in `context.ts`);
   - the protocol and format whitelists (Story 26.5) are passed exactly as before;
   - the 30 s timeout and the abort signal still reject with the same messages; in addition the child process
     is now killed on timeout or abort (closes the "KNOWN LEAK" noted in `extract-av-metadata.ts`);
   - malformed / empty / non-JSON output yields `{}`; a non-zero exit or spawn error throws an error whose
     message never contains the command line (no path, no signed URL); callers keep sanitising it;
   - `parseFfprobeOutput` keeps its contract (it gets its own local `FfprobeData` type).
2. **Advisories resolved.** `pnpm audit` (all deps) and `pnpm audit --prod` report 0 advisories. The five
   advisories of the review (GHSA-p9q2-3w37-w9wr, GHSA-69rp-mmxg-f33g ×2 (minimatch and
   `@isaacs/nonrecursive-glob-match`), GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3) are each fixed:
   - minimatch / nonrecursive-glob-match: by refreshing the lockfile within the parents' existing ranges
     (`typescript-eslint` asks `^11.0.1`, `glob` asks `^11.0.x`), no override needed;
   - glob 14.0.9 via `@fastify/static@11.0.0` (its latest release, which still asks `glob ^14`, and no glob 14
     release is patched): a scoped `pnpm.overrides` entry `"@fastify/static>glob": "^15.0.14"`, recorded with
     its reason. `@fastify/static`'s only use of glob (`glob('**/**', {cwd, absolute, follow, nodir, dot,
     ignore})`, only when `wildcard: false`; we use `wildcard: true`) is compatible with glob 15.
   - Prefer parent upgrades to overrides; no new dependencies; no major-version bumps of direct dependencies.
3. **Dependabot.** `.github/dependabot.yml` proposes weekly updates for `npm` (root, pnpm workspace; minor and
   patch grouped, majors left for their own stories), `docker` (`/docker`) and `github-actions` (`/`), into
   `dev` (the integration branch), with a small open-PR limit.
4. **SHA-pinned third-party actions.** Every third-party action in `.github/workflows/ci.yml` (`pnpm/*`,
   `docker/*`) is pinned to a full commit SHA with the version in a trailing comment (latest release within the
   current major; no major bumps). First-party `actions/*` stay on their major tags (GitHub-owned, as the review
   recommends). Dependabot's `github-actions` ecosystem keeps the SHAs current.
5. **Base image digest (optional).** Decide and record: pin `node:24-trixie-slim` by digest, or keep the floating
   tag. (Default decision: keep the tag — see Dev Notes.)
6. **CI audit gate.** CI runs `pnpm audit --prod --audit-level high` in the Test job, so a high or critical
   advisory in a runtime dependency fails the build, while moderate/low or dev-only advisories (judged case by
   case, as in the review) do not.
7. **Docs.** `docs/operating/ci-cd.md` says what Dependabot watches, that third-party actions are SHA-pinned and
   how to bump them, the audit gate, and how to use/retire the override. No doc mentions `fluent-ffmpeg` as a
   dependency.
8. **Verification.** `pnpm install --frozen-lockfile`, `pnpm -s build`, `pnpm -s typecheck` (exit 0),
   `pnpm lint` (0 errors), Vitest and the full Playwright suite pass (known flakes excepted); `pnpm audit`
   counts before/after recorded.

## Tasks / Subtasks

- [x] Task 1: Replace fluent-ffmpeg (AC 1)
  - [x] 1.1 Rewrite `packages/server/src/attachments/extract-av-metadata.ts` on `node:child_process.execFile`
        with `ffprobePath` option (default `'ffprobe'`), `timeout` + `killSignal: 'SIGKILL'`, `signal`,
        `maxBuffer`, `windowsHide`; JSON.parse guarded; error message without the command line.
  - [x] 1.2 `create-attachment.ts`: pass `ctx.ffprobeStatus.binary_path` as `ffprobePath`; update the
        `sanitizeFfprobeError` comment.
  - [x] 1.3 `context.ts`: remove the `setFfprobePath` block (the path now travels with each call).
  - [x] 1.4 Rewrite `extract-av-metadata.test.ts` to mock `node:child_process` (argv order, binary path,
        whitelists, JSON parsing, non-JSON → `{}`, timeout kills child, exit error without argv, abort).
  - [x] 1.5 Update `ffprobe-availability.ts` header comment; remove deps from `packages/server/package.json`.
- [x] Task 2: Advisories (AC 2)
  - [x] 2.1 `pnpm audit --json` before; `pnpm why minimatch/glob`.
  - [x] 2.2 `pnpm update -r minimatch @isaacs/nonrecursive-glob-match --depth Infinity` (lockfile only; no package.json changed).
  - [x] 2.3 Add `"@fastify/static>glob": "^15.0.14"` override; `pnpm install`; test static serving.
  - [x] 2.4 `pnpm audit` / `--prod` → 0.
- [x] Task 3: `.github/dependabot.yml` (AC 3)
- [x] Task 4: SHA-pin `pnpm/*`, `docker/*` in ci.yml (AC 4)
- [x] Task 5: Record the base-image decision (AC 5)
- [x] Task 6: CI audit gate (AC 6)
- [x] Task 7: Docs (AC 7)
- [x] Task 8: Full verification (AC 8)

## Dev Notes

### Current state (read before changing)

- `extract-av-metadata.ts` lazy-imports `fluent-ffmpeg` and calls `ffmpeg.ffprobe(absPath, options, cb)`;
  fluent-ffmpeg runs `ffprobe -show_streams -show_format <options> <file>` and parses ffprobe's default
  (`[STREAM]…key=value`) output into `FfprobeData`. It wraps the call in a Promise with a manual timeout and
  abort listener, but cannot kill the child (documented leak).
- `parseFfprobeOutput(data)` reads `format.duration`, `format.bit_rate` (string or number),
  `streams[].codec_type/codec_name/width/height`. ffprobe's JSON writer emits `duration`/`bit_rate` as
  strings and `width`/`height` as numbers: the parser already handles both.
- `ffprobeOptions(input)` (Story 26.5) returns `-protocol_whitelist https,tls,tcp|file -format_whitelist …`.
  Input is a local path or a signed URL (a bearer link, never logged).
- `context.ts` ~L476-507: startup probe (`which ffprobe`) → `ctx.ffprobeStatus`; if available, calls
  `fluent-ffmpeg.setFfprobePath(binary_path)` so later calls don't re-search PATH (review P2/H1). With direct
  `execFile(binary_path, …)` that pin is implicit.
- `create-attachment.ts` ~L412-460 gates on `ctx.ffprobeStatus?.available === true`, calls `extractAvMetadata`
  with `{ timeoutMs: 30_000 }`, and sanitises thrown messages with `sanitizeFfprobeError` (URLs, data root,
  absolute paths). `create-attachment.story-14-4.test.ts` mocks `extractAvMetadata` entirely: it keeps working.
- The Docker image ships no ffmpeg; natively, ffprobe is optional (`docs/operating/running-natively.md`).
- Correction to the review: fluent-ffmpeg is used by `extract-av-metadata.ts` too, not only for the path pin.

### Advisories (verified 2027-01-01 with `pnpm audit` / `pnpm why`)

| Advisory | Package@ver | Path | Patched | Fix |
|---|---|---|---|---|
| GHSA-p9q2-3w37-w9wr (moderate) | minimatch 11.0.18 | typescript-eslint (dev), glob 14.0.9 ← @fastify/static | ≥11.0.25 | lockfile refresh (ranges allow 11.0.33) |
| GHSA-69rp-mmxg-f33g (moderate) | minimatch 11.0.18 | same | ≥11.0.23 | same |
| GHSA-69rp-mmxg-f33g (moderate) | @isaacs/nonrecursive-glob-match 1.1.9 | via minimatch | ≥1.1.11 | same |
| GHSA-ph72-6qx5-m2gq (moderate) | glob 14.0.9 | server > @fastify/static@11.0.0 | ≥15.0.5 | override |
| GHSA-w4g8-mp59-hhc3 (low) | glob 14.0.9 | same | ≥15.0.14 | override |

None reachable (review): `@fastify/static` only calls glob with `wildcard: false`; we set `wildcard: true`
(`packages/server/src/plugins/static-spa.ts`). `@fastify/static` 11.0.0 is its latest stable release (12.0.0 is
an rc) and still depends on `glob ^14`, so no patched parent exists. glob 15 is ESM+CJS (`require` export), Node
`20 || >=22`; `@fastify/static` uses `const { glob } = require('glob')`, which glob 15 still exports.
Remove the override once `@fastify/static` ships with glob ≥ 15.0.14.

### Actions to pin (latest within the current major, resolved with `git ls-remote` + `gh api`)

| Action | Tag | Commit |
|---|---|---|
| pnpm/action-setup | v4.4.0 | fc06bc1257f339d1d5d8b3a19a8cae5388b55320 |
| docker/setup-buildx-action | v3.12.0 | 8d2750c68a42422c14e847fe6c8ac0403b4cbd6f |
| docker/metadata-action | v5.10.0 | c299e40c65443455700f0fdfc63efafe5b349051 |
| docker/build-push-action | v6.19.2 | 10e90e3645eae34f1e60eeb005ba3a3d33f178e8 |
| docker/login-action | v3.7.0 | c94ce9fb468520275223c153574b00df6fe4bcc9 |

Newer majors exist (action-setup v6, buildx v4, metadata v6, build-push v7, login v4): out of scope, Dependabot
will propose them.

### Base image digest (AC 5) — decision: keep the floating tag

A digest pin makes builds reproducible but freezes Debian/Node security patches until someone bumps it, and
`FROM ${NODE_IMAGE}` (an ARG the smoke test and local builds may override) is not reliably rewritten by
Dependabot. The image is rebuilt on every push to dev/main, so the floating `node:24-trixie-slim` tag picks up
patches. Dependabot's docker entry still watches `/docker` and will offer pins/bumps it can parse. Revisit if
reproducible builds become a requirement.

### Guardrails

- pnpm 9.15.9, Node 24 (`nvm use`); keep `neverBuiltDependencies` and the `@types/node` override.
- No new dependencies; no direct-dependency major bumps (react-router 8, TS 7, eslint 10, pino 10, pdfjs 6,
  unpdf 3, ulid 3 are separate stories per the review).
- Privacy: never log the probe input (path or signed URL); error messages must not carry argv.
- The audit gate must not fail CI on moderate/low or dev-only advisories (`--prod --audit-level high`).

### Testing

- Unit: new `extract-av-metadata.test.ts` with `vi.mock('node:child_process')`.
- Static serving: existing `static-spa` tests exercise `@fastify/static` after the glob override.
- Full suite: Vitest (`--maxWorkers=2`), Playwright on `E2E_PORT=3993`.

### References

- `_bmad-output/planning-artifacts/epics.md` § Story 35.19
- `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` § CVEs and dependencies
- `packages/server/src/attachments/extract-av-metadata.ts`, `ffprobe-availability.ts`,
  `packages/server/src/context.ts`, `packages/server/src/operations/create-attachment.ts`
- `.github/workflows/ci.yml`, `docker/Dockerfile`, `docs/operating/ci-cd.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), bmad-create-story + bmad-dev-story, lane worktree `~/src/am-lane-35-19`.

### Debug Log References

- `pnpm audit` before: 5 advisories (1 low, 4 moderate), same set for `--prod`. After: "No known vulnerabilities
  found" for `pnpm audit`, `pnpm audit --prod` and `pnpm audit --prod --audit-level high`.
- `@fastify/static` + glob 15 checked by hand with `wildcard: false` (the only path that globs): files listed and
  served (200). Our server uses `wildcard: true`; `static-spa` tests pass.
- First lint run: 1 error (`prefer-const` on the new timer), fixed. Remaining 4 warnings are pre-existing
  (`no-console` in scripts).
- `pnpm install` prints an openseadragon peer-dependency warning; pre-existing (web, untouched by this story).

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- AC 1: `extract-av-metadata.ts` runs `execFile(ffprobePath ?? 'ffprobe', ['-v','error','-print_format','json',
  '-show_format','-show_streams', ...ffprobeOptions(input), input], {timeout, killSignal: SIGKILL, signal,
  maxBuffer 8 MiB, windowsHide})`. The child is killed on timeout and on the caller's abort (old documented leak
  closed). Non-JSON/empty output → `{}`. Errors are rebuilt without argv: `ffprobe exited with code N: <stderr,
  500 chars>`, `ffprobe: spawn failed (ENOENT)`, `ffprobe: killed (SIGKILL)`; the caller still sanitises.
  `create-attachment.ts` passes `ctx.ffprobeStatus.binary_path`; the `setFfprobePath` pin in `context.ts` is gone
  (same guarantee: PATH is never searched again at run time). Local `FfprobeData` type replaces
  `@types/fluent-ffmpeg`. Tests rewritten on a `node:child_process` mock (10 tests: argv order and whitelists,
  binary path, timeout kills child, abort kills child, already-aborted, non-JSON, exit error without argv/URL,
  spawn error, audio/video parsing incl. audio-first stream order); story-14-4 test asserts the probed path is
  passed. ffprobe is not installed on this machine, so no live-binary test (the Docker image ships none either).
- Correction to the review: fluent-ffmpeg was used by `extract-av-metadata.ts` as well, not only for the path pin.
- AC 2: minimatch 11.0.18 → 11.0.33 and `@isaacs/nonrecursive-glob-match` 1.1.9 → 1.1.15 by lockfile refresh
  within the parents' ranges (no override). glob 14.0.9 → 15.0.21 through the scoped override
  `"@fastify/static>glob": "^15.0.14"` (no patched parent: `@fastify/static` 11.0.0 is latest and asks `glob ^14`;
  no glob 14 release is patched). Also gone from the lockfile: fluent-ffmpeg, @types/fluent-ffmpeg, async 0.2.10,
  which 1.3.1, minipass 7.1.3, path-scurry 3.0.3 (→ 4.1.8 under glob 15). No new dependencies, no major bumps of
  direct dependencies.
- AC 3: `.github/dependabot.yml`: npm (weekly, into dev, minor+patch grouped, `@types/node` majors ignored to
  match the override), docker (`/docker`), github-actions (grouped).
- AC 4: pnpm/action-setup v4.4.0, docker/setup-buildx-action v3.12.0, docker/metadata-action v5.10.0,
  docker/build-push-action v6.19.2 (×2), docker/login-action v3.7.0 pinned to commit SHAs (verified as commits via
  `gh api`). `actions/*` left on major tags. Newer majors (action-setup v6, buildx v4, metadata v6, build-push v7,
  login v4) skipped: Dependabot will propose them.
- AC 5: base-image digest pin skipped by decision (recorded in Dev Notes and `docs/operating/ci-cd.md`).
- AC 6: CI Test job runs `pnpm audit --prod --audit-level high` right after install.
- AC 7: `docs/operating/ci-cd.md` gains "Dependencies and updates" (Dependabot, pins, base image, audit gate, how
  to fix an advisory, current overrides with reasons) and the full test-step list; `running-natively.md` and the
  architecture library table no longer name fluent-ffmpeg.

- AC 8 verification (worktree, Node 24.24.0): `pnpm install --frozen-lockfile` ok; `pnpm -s build` exit 0;
  `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); Vitest `--maxWorkers=2`: 490 files
  passed, 2 skipped; 4565 tests passed, 38 skipped, 0 failed; Playwright (`E2E_PORT=3993`): 189 passed, 3 skipped.
  `pnpm audit`: 5 (1 low, 4 moderate) → 0.

### File List

- `.github/dependabot.yml` (new)
- `.github/workflows/ci.yml`
- `package.json`
- `pnpm-lock.yaml`
- `packages/server/package.json`
- `packages/server/src/attachments/extract-av-metadata.ts`
- `packages/server/src/attachments/extract-av-metadata.test.ts`
- `packages/server/src/attachments/ffprobe-availability.ts`
- `packages/server/src/context.ts`
- `packages/server/src/operations/create-attachment.ts`
- `packages/server/src/operations/create-attachment.story-14-4.test.ts`
- `docs/operating/ci-cd.md`
- `docs/operating/running-natively.md`
- `_bmad-output/planning-artifacts/architecture.md`
- `_bmad-output/implementation-artifacts/35-19-dependency-hygiene.md` (new)

### Change Log

- 2027-01-01: Story created and implemented (dependency hygiene: fluent-ffmpeg dropped, 5 advisories fixed,
  Dependabot, SHA-pinned actions, CI audit gate, docs).
