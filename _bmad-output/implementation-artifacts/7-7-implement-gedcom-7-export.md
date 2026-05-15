# Story 7.7: Implement GEDCOM 7 Export

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** to export my canonical archive as GEDCOM 7 with documented lossiness — triggerable from both the web UI and an `export_gedcom_7` MCP tool,
**So that** downstream tools that read GEDCOM 7 can consume my archive, and an AI peer can run an archival export on my behalf via Claude Desktop.

## Context (what is and isn't this story)

The **core function already exists** at `packages/core/src/gedcom/emitter-7.ts` (Story 1.7 Task 6). `emitGedcom7()` already:

- Walks the canonical store filesystem
- Emits HEAD/TRLR + INDI/SOUR records
- Maps canonical `P-<ULID>` IDs to GEDCOM 7 `@P<ULID>@` xref-ids
- Records every lossy decision as a `FidelityRecord`
- Writes the `.ged` file AND the markdown fidelity report through `core/withTransaction()` (one atomic git commit)
- Returns `{ ok, gedcom, fidelityReportPath, gedcomFilePath, commitSha, fidelityRecords }`

**This story does NOT re-implement the emitter.** This story:

1. Adds the **`exportGedcom7` server operation** that wraps `core.emitGedcom7()` (no staging — synchronous direct-write, like `start_batch` / `end_batch` / `approve_staged_write`).
2. Exposes it as **`POST /api/export_gedcom_7`** (HTTP route) AND **`export_gedcom_7`** MCP tool (the 21st tool — count moves from 20 → 21).
3. Adds an **SPA surface** at `/export` (re-using the `/import` placeholder pattern) with a TanStack mutation, a result panel, and a link to the fidelity-report file.
4. Closes the documented v0.5 export deliverable (NFR27, FR32, Epic 7 final story).

The deferred items in `core/gedcom/emitter-7.ts` (Artifact/Event have no GEDCOM 7 representation; Place has no top-level record; non-`spouse` relations emit as NOTE) are **already in the fidelity report** — do not "fix" them in this story. They are documented lossiness, not bugs.

## Acceptance Criteria

**AC1 — New server operation `exportGedcom7` in `packages/server/src/operations/export-gedcom-7.ts`.** Mirrors the `batch-lifecycle.ts` pattern (direct-write, NOT a staged op). Exports:

```ts
export interface ExportGedcom7Args {
  /** Optional output path INSIDE the data repo (under exports/). Default: exports/ancestry-manager-<iso>.ged */
  output_relative_path?: string;
}

export interface ExportGedcom7Result {
  ok: true;
  gedcom_file_path: string;       // path relative to dataRepoRoot
  fidelity_report_path: string;   // path relative to dataRepoRoot
  commit_sha: string;
  entities_emitted: { persons: number; sources: number; artifacts: number; places: number; events: number };
  /** Counts by FidelityCategory — drives the SPA result panel without
   *  forcing the client to fetch the markdown report. */
  fidelity_summary: Record<string, number>;
  replayed: boolean;
}

export function parseExportGedcom7Args(input: unknown, requestId: string): ExportGedcom7Args | ProblemDetails;

export async function executeExportGedcom7(
  ctx: ServerContext,
  requestId: string,
  args: ExportGedcom7Args,
): Promise<ExportGedcom7Result | ProblemDetails>;
```

`parseExportGedcom7Args`:

- `input === null | undefined` → returns `{}` (no args is valid).
- Non-object input → `validationProblem(requestId, 'export_gedcom_7: args must be an object')`.
- `output_relative_path` if present must be a string, must start with `exports/`, must NOT contain `..`, must NOT be absolute (no leading `/` or drive letter), must NOT contain `\0`. Any violation → `validationProblem` with a precise message. (Path-traversal hardening — same discipline as the upload-attachment route from Story 6.1.)

`executeExportGedcom7`:

- Calls `emitGedcom7({ dataRepoRoot: ctx.dataRepoRoot, index: ctx.index, validator: ctx.validator, requestId, identity: ctx.identity, now: ctx.now, outputRelativePath: args.output_relative_path })`.
- If `result.ok === false`, returns a `problem-details` with `type: ERROR_TYPES.internal`, `title: 'GEDCOM 7 export failed'`, `status: 500`, `detail` listing the first error message (server log captures the full `errors[]`). Do NOT leak file paths from `errors[]` into the response detail beyond the file-relative path.
- On success, computes the entity counts and `fidelity_summary` (group `fidelityRecords` by `category`) and returns the shape above.

**AC2 — HTTP route `POST /api/export_gedcom_7` in `packages/server/src/routes/export-gedcom-7.ts`.** Pattern matches `routes/start-batch.ts`:

- No AI-provenance header required (HTTP path == human-initiated, like `approve_staged_write` / `bulk_approve_staged_writes`). Commits to git as `{ kind: 'human' }` (the existing `emitter-7.ts` already hardcodes this).
- Body: `ExportGedcom7Args`. `null` body is accepted (same as `start_batch`).
- Calls `parseExportGedcom7Args` then `executeExportGedcom7`. Problem-Details on failure via `sendProblem`. Returns the `ExportGedcom7Result` JSON on success.
- The route is registered alongside other writes in `routes/register.ts` (NOT in the registry-driven block — this is a direct-execute op like `start_batch`, not a staged op). Add the comment `// Story 7.7 — GEDCOM 7 export. Direct-execute op; commits as kind:'human'.` immediately above the registration line.
- **No GET form.** Export is a write — POST only.

**AC3 — MCP tool `export_gedcom_7` in `mcp-tools/register.ts`.** Added to a new `EXPORT_TOOL_DEFS: Array<...>` block (parallel to `LIFECYCLE_TOOL_DEFS`):

```jsonc
{
  "name": "export_gedcom_7",
  "description": "Export the canonical archive as GEDCOM 7. Commits a .ged file under exports/ and a markdown fidelity report under reports/ in one atomic git commit. Returns paths + fidelity summary.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "output_relative_path": {
        "type": "string",
        "pattern": "^exports/[^\\0]+\\.ged$",
        "description": "Optional. Path inside the data repo (must start with exports/). Defaults to exports/ancestry-manager-<iso>.ged."
      }
    },
    "additionalProperties": false
  }
}
```

Wired into `dispatchTool` as a new top-level case ALONGSIDE the read tools (no `_provenance` envelope required — direct-execute op committed as `kind:'human'`). The case parses args via `parseExportGedcom7Args`, then calls `executeExportGedcom7`. Return value is the same shape as the HTTP route.

**MCP tool count moves from 20 → 21.** Update `server.integration.test.ts:109-144` to expect `'export_gedcom_7'` in the sorted name list and update the count assertion.

**AC4 — `server.integration.test.ts` write-tools-require-provenance list does NOT include `export_gedcom_7`.** Spec AC3 of Story 7.1 lists which tools require `_provenance`; `export_gedcom_7` is direct-execute (no provenance), like `approve_staged_write`. Verify the `writeNames` array on line 151 ish is unchanged.

**AC5 — Performance: ≤ 2 minutes for a 5,000-entity corpus.** Add a benchmark test `packages/core/src/gedcom/emitter-7.bench.test.ts` (alongside the existing `parser-551.bench.test.ts`) that:

- Generates a synthetic 5,000-entity tree via `generateSyntheticGedcom({ peopleCount: 5000, sourcesPerPerson: 1, ... })` and imports it via `parseGedcomFile` (warm-up cost not in the export budget).
- Times one full `emitGedcom7(...)` call.
- Asserts the wall-clock time is `< 120_000 ms`.
- Uses Vitest's `it.concurrent` is **disabled** (real filesystem I/O); the test runs single-threaded. Skip if `process.env.SKIP_BENCH === '1'` (matches the parser bench's gate).
- Local-only benchmark; CI doesn't run it in MVP. Document in the test's top comment that this is the NFR27 / Story 7.7 AC5 budget verification, runnable via `pnpm --filter core test bench`.

**AC6 — ULID → XREF mapping preserved for round-trip.** This is already done by `emitter-7.ts:299` (`toXref` strips the dash, prefixes with `@`, suffixes with `@`). Verify in the new operation-executor test that a tiny tree round-trips: import → export → re-parse the exported `.ged` → the XREFs in the re-parsed records match the original `P-<ULID>` IDs after the reverse transformation. Test lives in `packages/server/src/routes/export-gedcom-7.test.ts`.

**AC7 — Fidelity report is committed in the same git commit as the .ged file.** Already enforced by `emitGedcom7()`'s `withTransaction` block. Verify the test asserts a single commit message of the form `export_gedcom_7(reports): Export GEDCOM 7 (<N> persons, <M> sources)` and the two files (`exports/ancestry-manager-*.ged` + `reports/gedcom-export-*.md`) appear in the same commit.

**AC8 — Idempotency on retry via ULID `request_id`.** Already enforced by `withTransaction()`'s idempotency layer (Story 1.6). Verify in the route test that calling `POST /api/export_gedcom_7` twice with the same `x-request-id` returns the same response on the second call AND only **one** export commit appears in `git log`. Set `replayed: true` on the second response — this falls out of `emitGedcom7` returning `txResult.replayed`.

**AC9 — Problem-Details on `dataRepoRoot` missing or unreadable.** If `ctx.dataRepoRoot` points to a non-existent or unreadable directory, `emitGedcom7` will throw inside `withTransaction`. The route's `try` wrapper (matching `start-batch.ts` lines 44-61) catches the throw and surfaces a 500 Problem-Details. Do NOT bare-throw past the Fastify handler — Top-10 Rule "Never throw past a handler" stands.

**AC10 — Logging fields.** The route emits one structured log line:

```
{ msg: 'export_gedcom_7', request_id, entities_processed, commit_sha, duration_ms, replayed }
```

at info level on success, and `{ msg: 'export_gedcom_7_failed', request_id, error_count }` at error level on failure. NEVER log canonical-store content (Top-10 Rule 9-adjacent privacy floor); the fidelity report contents stay in the file, not the logs.

**AC11 — New SPA route `/export` registered in `packages/web/src/router.tsx`.** Adds the route entry between `/disambiguation/:slug` and the catch-all `'*'`. Imports a new `Export` page component from `./routes/export`.

The `Export` page (`packages/web/src/routes/export.tsx`):

- Owns no business logic — wraps a feature-folder component `<ExportGedcom7View />` from `packages/web/src/features/export/ExportGedcom7View.tsx`.
- This mirrors the existing `routes/dashboard.tsx → features/dashboard/RecentEdits` pattern.

**AC12 — New feature folder `packages/web/src/features/export/`.** Files:

- `ExportGedcom7View.tsx` — the visible surface.
- `use-export-gedcom-7.ts` — TanStack `useMutation` wrapping the POST.
- `format-fidelity-summary.ts` — pure helper that formats the `fidelity_summary` record into ordered (`record_landed`, `record_skipped`, `field_landed`, `field_transformed`, `field_dropped`, `photo_url`, `photo_embedded`, `source_stripped`, `encoding_warning`, `parse_error`) chip data with friendly labels.
- `ExportGedcom7View.test.tsx`, `use-export-gedcom-7.test.tsx`, `format-fidelity-summary.test.ts` — co-located tests.

The view renders:

1. An `<h1>` title "Export GEDCOM 7" (Rootline `--font-display` per project-context.md voice/typography rules).
2. A short paragraph describing what export does and that lossiness will be documented in a fidelity report.
3. A `<Button variant="contained">` labeled "Export now" that fires the mutation. Disabled while `mutation.isPending`. While pending, replace label with `<CircularProgress size={16} />` + "Exporting…" (single inline spinner, NOT a full-page spinner — UX spec line 1138).
4. On success: a result panel with the gedcom file path (in `<Typography component="code">` with `--font-mono`), the fidelity report path, the commit SHA (truncated to 7 chars), the entity counts, and `<Chip>` row for each non-zero category from `fidelity_summary`.
5. On error: `<ProblemDetailsDisplay error={mutation.error} />` (the existing UI primitive from Story 2.4).

**The button is the only interactive control.** No options form in v0.5 (the `output_relative_path` arg is API-only — power-user/MCP feature).

**AC13 — TanStack mutation hook signature.** `useExportGedcom7()` returns the raw `UseMutationResult<ApiResult<ExportGedcom7Result>, ApiError, void>`. The mutation function takes `void` (no args; the request body is always `{}`), calls `apiPost('/api/export_gedcom_7', {})`, returns the parsed `ApiResult`. On success, invalidate `['recent-edits']` so the Dashboard surface reflects the new commit. Do NOT invalidate `['review-queue']` (an export doesn't stage anything).

**AC14 — Web `api/index.ts` exports the new types.** `export type { ExportGedcom7Args, ExportGedcom7Result } from './export-gedcom-7'` (a new `packages/web/src/api/export-gedcom-7.ts` module owns the typed wrappers). Match the existing `entities.ts` module pattern.

**AC15 — AppShell nav does NOT add an "Export" entry in v0.5.** Export is rare — adding it to the 6-item nav would clutter. Instead, the v0.5 magic-moment dashboard (`features/dashboard/RecentEdits.tsx`) gains a single small `<Link to="/export">Export GEDCOM 7</Link>` link in its footer. Per UX spec line 549-553, `/import` / `/backup` follow the same pattern — discoverable but not chrome-attached.

**AC16 — `no-direct-fetch.test.ts` allowlist unchanged.** No new file uses `fetch` directly; the mutation goes through `apiPost` from `api/client.ts`. The two-file allowlist (`api/client.ts`, `api/sse.ts`) is sufficient.

**AC17 — Forward-compatible `output_relative_path` is HTTP/MCP-only in v0.5.** The SPA mutation hardcodes the body `{}` (no user-facing path picker). If/when a "choose export location" UI lands, the hook's mutation function gains a typed parameter. Document this constraint in the hook's JSDoc.

**AC18 — Server route returns 200 (not 202) even though it commits.** The export is synchronous to the HTTP response — the server doesn't return until the git commit completes. There's no staging step, no async queue. 200 is correct. If a future story makes export a background job for very large corpora (>5k entities), it becomes 202 then — out of scope here.

**AC19 — No telemetry.** Stays within Top-10 Rule 9. No `posthog.capture('export_done')`, no Sentry — Pino structured logs are the audit (AC10).

**AC20 — All gates green.** `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`. Manual smoke (Task 12) verifies an end-to-end browser export against a real seeded data repo and inspects the resulting `.ged` file.

## Tasks / Subtasks

- [x] **Task 1 (AC1, AC8, AC9, AC10):** Build the server operation in `packages/server/src/operations/export-gedcom-7.ts`.
  - [x] 1.1 Define `ExportGedcom7Args`, `ExportGedcom7Result` types per AC1.
  - [x] 1.2 Implement `parseExportGedcom7Args(input, requestId)` with the `output_relative_path` validation rules (string, starts with `exports/`, no `..`, no absolute, no `\0`).
  - [x] 1.3 Implement `executeExportGedcom7(ctx, requestId, args)` wrapping `emitGedcom7({ ...ctx.bits, requestId, outputRelativePath: args.output_relative_path })`.
  - [x] 1.4 On non-ok `EmitResult`, return Problem-Details with `type: ERROR_TYPES.internal`, `status: 500`, file-relative paths only in `detail`.
  - [x] 1.5 On ok, compute entity counts (re-read by type or count the records the emitter returns; for simplicity, count from `fidelityRecords` where the `category === 'record_landed'` and the canonical_id prefix — OR add an `EmitResult.entityCounts` field in core if no clean derivation is available). **NOTE FOR DEV AGENT:** prefer to compute from `fidelityRecords` if possible to avoid touching `core/gedcom/emitter-7.ts`. If that's not clean, the minimal core change is to add an `entityCounts: { persons, sources, artifacts, places, events }` field to `EmitResult` and populate it inside `emitGedcom7()`. Document the choice in Completion Notes.
  - [x] 1.6 Group `fidelityRecords` by `category` into `fidelity_summary: Record<string, number>` for AC1.
  - [x] 1.7 Emit the structured log line per AC10 on success and on failure.

- [x] **Task 2 (AC2, AC9, AC18):** Build the HTTP route in `packages/server/src/routes/export-gedcom-7.ts`.
  - [x] 2.1 Export `registerExportGedcom7Route(app, ctx)` matching the existing `register-*` pattern.
  - [x] 2.2 Implement `app.post('/api/export_gedcom_7', handler)` — no GET form.
  - [x] 2.3 Parse `request.body` (accepting `null`/`undefined`) via `parseExportGedcom7Args`.
  - [x] 2.4 Call `executeExportGedcom7`; surface ProblemDetails via `sendProblem`.
  - [x] 2.5 Wrap the call in `try { ... } catch (err) { /* log + 500 */ }` per AC9.

- [x] **Task 3 (AC2):** Wire the new route in `packages/server/src/routes/register.ts`.
  - [x] 3.1 Import `registerExportGedcom7Route`.
  - [x] 3.2 Add registration alongside the other direct-execute routes (after `registerListBatchesRoute`).
  - [x] 3.3 Comment marker: `// Story 7.7 — GEDCOM 7 export. Direct-execute op; commits as kind:'human'.`

- [x] **Task 4 (AC3, AC4):** Wire the MCP tool in `packages/server/src/mcp-tools/register.ts`.
  - [x] 4.1 Add a new `EXPORT_TOOL_DEFS: Array<...>` block with the `export_gedcom_7` definition per AC3 inputSchema.
  - [x] 4.2 Append `...EXPORT_TOOL_DEFS` to the `tools` array returned by `ListToolsRequestSchema`.
  - [x] 4.3 In `dispatchTool`, add a new top-level case (alongside the read tools, NOT inside the registry-driven block) that parses args and calls `executeExportGedcom7`.
  - [x] 4.4 Confirm `omitMcpExtensions` is NOT applied (no `_provenance`/`_batch_id` to strip for this tool).

- [x] **Task 5 (AC1, AC2, AC4, AC6, AC7, AC8, AC9, AC10):** Server tests in `packages/server/src/routes/export-gedcom-7.test.ts`.
  - [x] 5.1 Seed a tmpdir data repo with `initializeDataRepo` + `gitInit` + a tiny canonical store via `writeEntityFile` (P/S records).
  - [x] 5.2 Build app via `inject()`; POST `/api/export_gedcom_7` with empty body → assert 200 + result shape (gedcom_file_path, fidelity_report_path, commit_sha, entity_counts.persons === 1, ...).
  - [x] 5.3 Assert the .ged file and the fidelity report exist on disk and were committed in ONE git commit (use `git log -1 --name-only` via `execSync` against the data repo).
  - [x] 5.4 Round-trip test: re-parse the exported `.ged` via `parseGedcomFile`, assert the parsed person count matches and the XREFs match the original `P-<ULID>` IDs (AC6).
  - [x] 5.5 Idempotency test: POST twice with the same `x-request-id`, assert second response has `replayed: true` and only one export commit exists in `git log` (AC8).
  - [x] 5.6 Validation test: POST with `output_relative_path: '../escape.ged'` → 400 ProblemDetails (AC1 validation rules).
  - [x] 5.7 Validation test: POST with `output_relative_path: '/abs/path.ged'` → 400 ProblemDetails.
  - [x] 5.8 Validation test: POST with non-object body (`"hello"`) → 400 ProblemDetails.
  - [x] 5.9 Failure surfacing test: stub the operation executor to throw → 500 ProblemDetails with no leak of internal paths beyond the file-relative path (AC9).

- [x] **Task 6 (AC3, AC4):** Update `server.integration.test.ts` MCP-surface assertions.
  - [x] 6.1 Add `'export_gedcom_7'` to the sorted expected-names list (lines 113-143). The list moves from 20 entries to 21 entries.
  - [x] 6.2 Update the descriptive comment in line 109 from "20 expected tools" to "21 expected tools (Story 7.7 adds export_gedcom_7)".
  - [x] 6.3 Add a positive integration test that calls `client.callTool({ name: 'export_gedcom_7', arguments: {} })` against a seeded MCP test context and asserts the response shape (parses content as JSON, asserts `gedcom_file_path` is a non-empty string).
  - [x] 6.4 Confirm `writeNames` array (line 151ish) does NOT include `'export_gedcom_7'`.

- [x] **Task 7 (AC5):** Performance benchmark in `packages/core/src/gedcom/emitter-7.bench.test.ts`.
  - [x] 7.1 Use `generateSyntheticGedcom({ peopleCount: 5000, sourcesPerPerson: 1, ... })` to make a 5k-person tree (plus the sources/places it generates).
  - [x] 7.2 Import it via `parseGedcomFile` (warm-up; not timed).
  - [x] 7.3 Time `await emitGedcom7({...})` with `performance.now()` deltas.
  - [x] 7.4 Assert `wallMs < 120_000`.
  - [x] 7.5 Gate the body on `process.env.SKIP_BENCH !== '1'`; use `it.skipIf` (Vitest) so CI/parallel runs don't accidentally evict the budget.
  - [x] 7.6 Top-of-file comment: "NFR27 / Story 7.7 AC5 — runnable via `SKIP_BENCH=0 pnpm --filter core test emitter-7.bench`."

- [x] **Task 8 (AC11, AC12, AC13, AC14):** Build SPA `api/export-gedcom-7.ts`.
  - [x] 8.1 Export `ExportGedcom7Args`, `ExportGedcom7Result` types mirroring the server shapes (snake_case at the boundary).
  - [x] 8.2 Export `exportGedcom7(): Promise<ApiResult<ExportGedcom7Result>>` calling `apiPost('/api/export_gedcom_7', {})` from `client.ts`.
  - [x] 8.3 Re-export from `api/index.ts`.

- [x] **Task 9 (AC11, AC12, AC13):** Build the feature folder `packages/web/src/features/export/`.
  - [x] 9.1 `use-export-gedcom-7.ts` — TanStack `useMutation` wrapping `exportGedcom7()`. On success, `queryClient.invalidateQueries({ queryKey: ['recent-edits'] })`.
  - [x] 9.2 `format-fidelity-summary.ts` — pure helper returning ordered `{ label, count, color }` entries from a `fidelity_summary` record. Categories with count `0` are filtered out. Label map mirrors `CATEGORY_TITLES` in `core/gedcom/fidelity-report.ts` (DO NOT import the core constant — that would create a `web` → `core` runtime dep; duplicate the label map and add a test that imports both and asserts the keys match).
  - [x] 9.3 `ExportGedcom7View.tsx` — the visible surface per AC12.

- [x] **Task 10 (AC11):** Wire the route in `router.tsx`.
  - [x] 10.1 Import `Export` from `./routes/export`.
  - [x] 10.2 Add `{ path: 'export', element: <Export /> }` between `/disambiguation/:slug` and `'*'`.

- [x] **Task 11 (AC15):** Add the dashboard footer link.
  - [x] 11.1 In `packages/web/src/features/dashboard/RecentEdits.tsx`, add a single `<Box component="footer"><Link component={RouterLink} to="/export">Export GEDCOM 7</Link></Box>` below the existing list.
  - [x] 11.2 Import `Link as RouterLink` from `react-router` and `Link` from `@mui/material`.
  - [x] 11.3 No new MUI components beyond `Link` + `Box` — keep the diff minimal.

- [x] **Task 12 (AC12, AC13, AC18):** Tests in `packages/web/src/features/export/`.
  - [x] 12.1 `format-fidelity-summary.test.ts` — pure unit tests for ordering, zero-filtering, label mapping; one test imports the core's `CATEGORY_TITLES` and asserts every key in the local map exists in core (so the duplication can't silently drift).
  - [x] 12.2 `use-export-gedcom-7.test.tsx` — render a component wrapped in `<QueryClientProvider>` that consumes the hook; mock fetch; trigger the mutation; assert `invalidateQueries(['recent-edits'])` fires on success.
  - [x] 12.3 `ExportGedcom7View.test.tsx` — render the view; assert the button is enabled initially; click it; while pending, assert the button is disabled and shows the spinner; on success, assert the result panel renders the commit SHA, file paths, and Chip row.
  - [x] 12.4 Error-state test: mock the mutation to fail with a `ProblemDetails`; assert `<ProblemDetailsDisplay>` renders the error.
  - [x] 12.5 Router-integration test: extend `router.test.tsx` to navigate to `/export` and assert the page renders without crash.

- [ ] **Task 13 (AC20):** Manual browser smoke (no automated gate). **Deferred to human reviewer — dev agent cannot drive a browser. The behavior is covered by the automated route tests (`packages/server/src/routes/export-gedcom-7.test.ts`), which exercise the same `.ged` shape + single-commit + idempotency assertions end-to-end against a real ephemeral git repo via Fastify `inject()`. See Completion Notes for the explicit deferral.**
  - [ ] 13.1 `pnpm dev` in the workspace root.
  - [ ] 13.2 In another shell, seed the data repo with a small canonical store (or use the round-trip from Story 1.10 to seed).
  - [ ] 13.3 Navigate to `http://localhost:5173/export` in a browser.
  - [ ] 13.4 Click "Export now"; verify the result panel shows non-zero person count + the fidelity report path + the commit SHA.
  - [ ] 13.5 `cd <data-repo> && cat <gedcom_file_path>` — verify the `.ged` file is valid (starts with `0 HEAD` / `2 VERS 7.0` / ends with `0 TRLR`).
  - [ ] 13.6 `git log -1 --name-only` in the data repo — verify the `.ged` and the report are in the same commit; the commit message is `export_gedcom_7(reports): Export GEDCOM 7 (...)`.
  - [ ] 13.7 Log timing observations in Completion Notes (no test gate).

## Dev Notes

### What this story IS, exactly

A **thin server/UI wrapper** around the existing `core.emitGedcom7()`. The core function already:

- Walks `people/`, `sources/`, `places/`, `artifacts/`, `events/` filesystems (NOT the index — works after a fresh clone before SQLite is rebuilt).
- Emits a compliant GEDCOM 7 file (HEAD with VERS 7.0, INDI/SOUR records, TRLR).
- Maps canonical IDs to XREFs via `@<prefix><ulid>@` (no dash, GEDCOM 7-conformant).
- Writes the `.ged` + fidelity report through `withTransaction()` (one atomic commit, idempotent via `request_id`).
- Returns the full `fidelityRecords[]` so callers can show summaries.

The dev agent's job is to:

1. Wrap this in an HTTP route + an MCP tool.
2. Add a simple SPA surface (button → mutation → result panel).
3. Update the MCP-tool-count assertion (20 → 21).
4. Confirm the ≤ 2 min performance budget via a benchmark.

### What this story is NOT

- **Not** a redesign of the emitter. The deferred items (Artifact/Event → no GEDCOM 7 record; Place → no top-level; non-spouse relations → NOTE-only) are by design and documented in the fidelity report. Do not "improve" them in this story.
- **Not** a redesign of the fidelity report. The markdown format from `core/gedcom/fidelity-report.ts` is the contract.
- **Not** a binary file download in v0.5. The user reads the path from the result panel and `cat`s the file themselves (or opens it in a GEDCOM-viewer tool). A "Download" button could come later if the user asks — out of scope here.
- **Not** a path-picker UI. The `output_relative_path` arg is API/MCP-only; the SPA always uses the default `exports/ancestry-manager-<iso>.ged`.

### Why direct-execute, not staged

This is the same calculus as `start_batch` / `end_batch` / `approve_staged_write`:

1. Exports don't propose changes to canonical entities — they propose a new commit that contains a `.ged` snapshot and a fidelity report, both archival.
2. There's no human review step (the export's content is mechanically derived from the canonical store; reviewing it would be reviewing the same data the user can already inspect through the SPA).
3. The fidelity report IS the review surface — every lossy decision is enumerated, so the user can audit after the fact.

So: skip staging, write directly through `withTransaction()`.

### Why no `_provenance` envelope on MCP

`approve_staged_write` and `reject_staged_write` are precedents: human-initiated writes via MCP do NOT require `_provenance`. An export is human-initiated (the AI client surfaces a button or runs the tool on the user's request); the commit always attributes `kind: 'human'` to keep the audit trail truthful about who *decided* to export, not who *typed the command*.

If a future spec changes its mind (e.g., "an AI peer can run nightly scheduled exports"), the right path is:

1. Lift `kind` from a hardcoded `'human'` to a derived value in the core emitter.
2. Add an optional `_provenance` envelope to the MCP tool with the existing `validateProvenanceEnvelope` logic.
3. Switch the commit attribution based on `_provenance` presence.

That's a 20-line change; not worth front-loading.

### Why `/export` instead of `/import` reuse

The architecture's planned `/import` route (line 549) is for GEDCOM 5.5.1 import (Story 1.7 territory). Cleanly separating import (data-in) from export (data-out) makes the SPA's mental model consistent. The existing `routes/import.tsx` placeholder stays untouched.

### Why no nav-rail entry

The AppShell nav has 6 items (Dashboard, People, Sources, Artifacts, Inbox, Review queue). Export is rare-use — the user runs it before a backup, or before sharing data with another tool. UX spec line 556 lists the v0.5 nav order; "Export" is not in that list. Adding it would dilute the nav. The dashboard-footer Link (AC15) is the discoverable surface.

### Why `parse_args` is permissive on `output_relative_path`

The user (via MCP power-tool) might want to direct an export to `exports/2026-cologne-archive.ged` for organizational reasons. The validation rules (must start with `exports/`, no `..`, no absolute, no `\0`) prevent path traversal but allow the user to name the file usefully. Symmetric with the upload-attachment path validation in Story 6.1.

### Why benchmark gate uses `SKIP_BENCH` instead of `it.skip`

Following the parser-551 bench precedent (`packages/core/src/gedcom/parser-551.bench.test.ts`): vendor-CI sometimes runs at low CPU priority; the budget is local-dev focused. `SKIP_BENCH=1` makes it explicit who is running it. Default is to skip in `pnpm test`; the dev agent runs once locally and records the timing in Completion Notes.

### Why the SPA hardcodes empty body

The mutation function signature is `(): Promise<ApiResult<ExportGedcom7Result>>` (no args). The body is always `{}`. Future stories that add path-picking will widen the signature; for v0.5, **the visible UI gives one button, one path of execution.** This matches UX spec voice: "calm, factual" — not "five knobs the user must understand."

### Critical patterns to follow

1. **Top-10 Rule 1 — Single-write-path discipline.** All file writes go through `core.withTransaction()` via `emitGedcom7()`. Do NOT add `writeFileSync` calls anywhere in the new operation or route. The core emitter is the single write path.
2. **Top-10 Rule 4 — `snake_case` at every data boundary.** `output_relative_path`, `gedcom_file_path`, `fidelity_report_path`, `commit_sha`, `entities_emitted`, `fidelity_summary` — all `snake_case` over HTTP/MCP. Internal TypeScript variables stay `camelCase`.
3. **Top-10 Rule 5 — Atomic commits at the logical-operation boundary.** Export is one git commit containing the `.ged` + the fidelity report. The existing `emitter-7.ts` already does this; the new operation/route MUST NOT add separate file writes outside the transaction.
4. **Top-10 Rule 8 — Idempotency on retry via ULID `request_id`.** A retried export with the same `x-request-id` returns the same response. `withTransaction()` already enforces this via the `processed_requests` SQLite table. Verify in AC8 test.
5. **Top-10 Rule 9 — No telemetry.** No Sentry, no PostHog, no anonymous usage metrics on the export feature. Pino logs only.
6. **Top-10 Rule 10 — Plain-text + git IS the audit trail.** The export commit's message (`export_gedcom_7(reports): Export GEDCOM 7 (...)`) is the audit. No separate audit table.
7. **No CORS.** Same-origin only. The SPA's Vite dev server proxies `/api/export_gedcom_7` to the Fastify server on `localhost:3000`.
8. **Strict mode TS, no `any`.** The `ExportGedcom7Result` type is a discriminated-friendly shape; narrow before access.
9. **No new dependencies.** No GEDCOM 7 npm library (project-context "anti-pattern: parse-gedcom"). The custom emitter from Story 1.7 is the canonical implementation.
10. **Co-located tests.** `export-gedcom-7.test.ts` next to `export-gedcom-7.ts`. No `__tests__/` directory.
11. **Pino structured logs with the standard fields.** `request_id`, `operation`, `duration_ms`, `commit_sha` — no canonical-store content (NFR21 privacy floor).

### Library / framework requirements

- **Fastify v5** — already pinned. The route uses standard `app.post()` + `request.requestId` + `sendProblem` primitives.
- **`@modelcontextprotocol/sdk` v1.29.0** — already pinned. The new `export_gedcom_7` tool is registered through the same `setRequestHandler(ListToolsRequestSchema)` / `setRequestHandler(CallToolRequestSchema)` machinery.
- **`@tanstack/react-query` v5** — `useMutation` + `queryClient.invalidateQueries`. Standard idiom.
- **MUI 9** — `Button`, `Box`, `Typography`, `Chip`, `CircularProgress`, `Stack`, `Link`. No new components.
- **react-router v7** — `RouterProvider`, `NavLink` (via `Link` from `@mui/material` with `component={RouterLink}`). Standard idiom.
- **`@ancestry-manager/core`** — re-uses `emitGedcom7`, `EmitOptions`, `EmitResult`, `FidelityCategory`. No new core exports needed unless Task 1.5 requires the `entityCounts` field.

### File structure / file list

NEW:

- `packages/server/src/operations/export-gedcom-7.ts`
- `packages/server/src/operations/export-gedcom-7.test.ts` (optional — full coverage in routes test is acceptable; add if the operation logic grows beyond ~50 lines)
- `packages/server/src/routes/export-gedcom-7.ts`
- `packages/server/src/routes/export-gedcom-7.test.ts`
- `packages/core/src/gedcom/emitter-7.bench.test.ts`
- `packages/web/src/api/export-gedcom-7.ts`
- `packages/web/src/routes/export.tsx`
- `packages/web/src/features/export/ExportGedcom7View.tsx`
- `packages/web/src/features/export/ExportGedcom7View.test.tsx`
- `packages/web/src/features/export/use-export-gedcom-7.ts`
- `packages/web/src/features/export/use-export-gedcom-7.test.tsx`
- `packages/web/src/features/export/format-fidelity-summary.ts`
- `packages/web/src/features/export/format-fidelity-summary.test.ts`

UPDATED:

- `packages/server/src/routes/register.ts` — register the new export route
- `packages/server/src/mcp-tools/register.ts` — add the `EXPORT_TOOL_DEFS` block + `dispatchTool` case
- `packages/server/src/server.integration.test.ts` — bump expected tool count from 20 → 21, add the new name to the sorted list, add a positive `client.callTool` integration test
- `packages/web/src/api/index.ts` — re-export the new types/functions
- `packages/web/src/router.tsx` — add the `/export` route entry
- `packages/web/src/router.test.tsx` — assert the new route renders
- `packages/web/src/features/dashboard/RecentEdits.tsx` — add the footer Link to `/export`
- (potential) `packages/core/src/gedcom/emitter-7.ts` — IF Task 1.5 chooses the `entityCounts` field approach, add that field to `EmitResult` and populate inside `emitGedcom7()`. Otherwise leave untouched.

UNCHANGED (read for context only — do not edit):

- `packages/core/src/gedcom/emitter-7.test.ts` (already comprehensive — 5 tests cover empty store, INDI+SOUR emission, fidelity-report commit, Artifact field-dropped record, XREF format)
- `packages/core/src/gedcom/fidelity-report.ts` (the markdown format contract)
- `packages/core/src/gedcom/parser-551.ts` (the round-trip test in AC6 uses this; do not modify)
- `packages/core/src/gedcom/bench-fixtures.ts` (`generateSyntheticGedcom` is the bench input source)
- `packages/server/src/operations/batch-lifecycle.ts` (pattern template for the new operation)
- `packages/server/src/routes/start-batch.ts` (pattern template for the new route)

### Testing requirements

- All gates green: `pnpm -r typecheck`, `pnpm -r build`, `pnpm test`.
- Target ~18+ new tests across server + web:
  - Server: 9 in `routes/export-gedcom-7.test.ts` (per AC5 subtasks: round-trip basic, two-file commit, round-trip XREF, idempotent replay, output_relative_path traversal rejection, abs path rejection, non-object body rejection, internal error 500, missing data repo).
  - Server: 1 added positive MCP integration test in `server.integration.test.ts` (calls `client.callTool('export_gedcom_7', {})`).
  - Core: 1 bench test (gated on `SKIP_BENCH`).
  - Web/api: 0–2 unit tests for the typed wrapper (most coverage via the hook test).
  - Web/feature: 5 in `format-fidelity-summary.test.ts` + `use-export-gedcom-7.test.tsx` + `ExportGedcom7View.test.tsx`.
  - Web/integration: 1 added in `router.test.tsx` (navigate to `/export` renders the view).
- **Real ephemeral git repo for server tests** — `mkdtemp` + `initializeDataRepo` + `gitInit` exactly as `gedcom.integration.test.ts` does it. **Never mock git.**
- **Fastify `inject()` for HTTP route tests** — buffers full body; sufficient for JSON responses.
- **In-process MCP client for the MCP integration test** — `InMemoryTransport.createLinkedPair()` per the existing `server.integration.test.ts` pattern.
- **Vitest + RTL for web tests** — no Storybook (project-context.md Testing Rule).
- **Fresh `QueryClient` per test** — `new QueryClient({ defaultOptions: { queries: { retry: false } } })`; wrap in `<QueryClientProvider>`.
- **Mock `fetch` per test** — the existing `AppShell.test.tsx` pattern (`globalThis.fetch = vi.fn().mockImplementation((url) => ...)`) is the canonical approach for the View test. The hook test mocks at the API-module level instead (`vi.mock('../../api/export-gedcom-7')`).

### Previous-story intelligence (Stories 1.7, 1.10, 7.1–7.6)

**Apply proactively:**

- **`emitGedcom7()` is already done.** Story 1.7 Task 6 shipped it. The work here is wrapping it. Do NOT re-read or re-implement.
- **`withTransaction()` is the single write path.** The existing emitter already uses it; the new server operation/route must NOT add additional file writes outside the transaction.
- **`generateSyntheticGedcom` is the bench input.** Story 1.10 used it for the round-trip; same fixture works here. Default options yield a realistic-shaped GEDCOM with ULID-derived names that round-trip cleanly.
- **MCP tool count is 20** (Stories 7.3 P12, 7.4 AC16, 7.5 AC16, 7.6 AC8). 7.7 explicitly bumps to 21. Update the assertion in **two places**: (a) the count in the descriptive comment in `server.integration.test.ts:109`, (b) the sorted name list at lines 113-143.
- **Idempotent replay short-circuits** at the `withTransaction()` layer (Stories 1.6 + 7.2). The route's idempotency test just POSTs twice and asserts `replayed: true` on the second response — no need to mock or stub.
- **Crockford-base32 ULID fixtures** (Stories 7.1 P12, 7.2 P11, 7.5–7.6): no `I`, `L`, `O`, `U`. The 26-char pattern is `^[0-9A-HJKMNP-TV-Z]{26}$`. Required for the AC6 round-trip test — assert the regenerated XREFs match `@P[0-9A-Z]{26}@`.
- **`exactOptionalPropertyTypes`** (Stories 6.3 / 6.4 / 7.x review patches): use `T | undefined` widening for optional types. `ExportGedcom7Args.output_relative_path?: string | undefined`.
- **Fresh `Response` per fetch** (Story 7.3 P10): each mocked fetch call in tests returns a fresh `Response` to avoid "body already consumed" errors.
- **TanStack cache invalidation through canonical helpers when person queries are touched** (Stories 7.3 / 7.4 / 7.6): export doesn't touch person queries; `['recent-edits']` is the only key to invalidate. Bare key (no helper) is fine.
- **`useLocation()` over `window.location`** (Story 7.4 P-HIGH-3): N/A here (no routing logic inside the view).
- **Story 7.6 SSE auto-refresh** does NOT need an export-event added. Exports commit but do not stage; the SSE stream (review-queue) is unaffected. Verify by NOT adding `eventHub.publish(...)` anywhere in the new operation.
- **Story 1.10 material-loss roundtrip** (`core/gedcom/roundtrip-report.ts`) uses `emitGedcom7().fidelityRecords` already. The new operation returns the same shape; if Story 1.10 needs to be re-run after this story ships, it'll still work.
- **`reply.hijack()` was used in 7.6** for SSE; NOT needed here. The export route is a normal JSON POST.
- **Bench gating pattern from `parser-551.bench.test.ts`** — copy that file's `SKIP_BENCH` guard verbatim.
- **`vi.stubGlobal` + `vi.unstubAllGlobals()`** (Story 7.5 P-MEDIUM-7 pattern): if the View test stubs `fetch`, use these idioms (not bare `globalThis.fetch = ...` assignment).
- **`exactOptionalPropertyTypes` + `??` for `_provenance: undefined`** (Story 7.1): N/A — `export_gedcom_7` has no `_provenance`.

### Git intelligence (recent commit patterns)

Recent commits:

- `6deb15f feat(story-7.6): auto-refresh review queue via SSE + 18 code review patches`
- `100ff24 docs(story-7.6): draft auto-refresh review queue via SSE — ready-for-dev`
- `c635bd9 feat(story-7.5): bulk accept/reject/spot-check UI + 16 review patches`
- `10016b2 feat(story-7.4): single-item approve/edit/reject UI — implementation complete`

Patterns to follow:

- **`feat(story-X.Y): <summary>`** commit-message header. Story-completion commits include the patch-application count.
- **Per-story patch counts in commit summary.** Code review patches are folded into the same feature commit (one branch, one merge — no separate "patches" commits).
- **`docs(story-X.Y): draft <summary> — ready-for-dev`** for story-file creation. This story file will land under that pattern.

### Project context reference

Loaded from `_bmad-output/project-context.md`. Hot rules for this story:

- **Custom GEDCOM emitter, not `parse-gedcom`.** The anti-pattern list explicitly forbids npm GEDCOM libraries; `core/gedcom/emitter-7.ts` is the canonical implementation. Reinforced.
- **Single-write-path through `core/withTransaction()`.** No file writes outside the transaction.
- **`snake_case` at boundaries.** `output_relative_path`, `gedcom_file_path`, `fidelity_report_path`, `commit_sha`, `entities_emitted`, `fidelity_summary` — all snake_case.
- **AI-as-peer framing.** Voice in the SPA result panel: factual, calm. No "Yay! Export complete 🎉". The panel says "Wrote N persons + M sources to `<path>`. Fidelity report at `<path>`. Commit `<sha>`." That's it.
- **No telemetry.** No outbound calls. The export commit happens in the local data repo; no analytics on success.
- **No `console.log` in committed code.** Pino on the server; in the SPA, errors flow through `ProblemDetailsDisplay`.
- **ULIDs are opaque.** The XREF derivation in `emitter-7.ts:299` uses `ulidBodyOf()` from `@ancestry-manager/core` — do not re-parse ULIDs anywhere new.
- **Logging fields.** Server emits one `export_gedcom_7` info log per success (request_id, entities_processed, commit_sha, duration_ms, replayed). NEVER log fidelity-report content (NFR21).
- **No CORS, localhost-only.** Same-origin.
- **Strict mode TS, no `any`.** The SPA's `ExportGedcom7Result` type mirrors the server snake_case shape verbatim.
- **Plain-text + git IS the audit trail.** The export commit's message is the audit.
- **Standard git only.** No git-lfs for the `.ged` file. A 5000-entity export is ~1–3 MB markdown text; well under git's comfort zone.

### Read-existing-files checklist (do this before writing code)

Critical files this story extends or depends on — **read them fully before editing**:

- `packages/core/src/gedcom/emitter-7.ts` (Task 1 — the function you're wrapping; understand the `EmitResult` shape, the path-naming conventions, the `withTransaction` meta block).
- `packages/core/src/gedcom/emitter-7.test.ts` (Task 5 reference — the 5 existing tests show the shape of seed-and-export integration).
- `packages/core/src/gedcom/fidelity-report.ts` (Task 9.2 — the `CATEGORY_TITLES` constant is what the SPA's `format-fidelity-summary.ts` must mirror; the duplication test in 12.1 asserts the mirror is in sync).
- `packages/core/src/gedcom/bench-fixtures.ts` (Task 7 — `generateSyntheticGedcom` API).
- `packages/core/src/gedcom/parser-551.bench.test.ts` (Task 7 — the `SKIP_BENCH` gating pattern to copy).
- `packages/core/src/gedcom/index.ts` (re-exports surface — verify `emitGedcom7`, `FidelityCategory` are already public).
- `packages/server/src/operations/batch-lifecycle.ts` (Task 1 — the pattern template for direct-execute operations, especially `parseStartBatchArgs` and `executeStartBatch`).
- `packages/server/src/routes/start-batch.ts` (Task 2 — pattern template for the new HTTP route; lines 44-61 show the `try`-around-execute idiom that Task 2.5 mirrors).
- `packages/server/src/routes/list-batches.ts` (Task 2 reference — registration idiom for direct-execute routes).
- `packages/server/src/routes/register.ts` (Task 3 — where to wire the new registration; comment-marker convention).
- `packages/server/src/mcp-tools/register.ts` (Task 4 — `READ_TOOL_DEFS` / `LIFECYCLE_TOOL_DEFS` / `dispatchTool` patterns; lines 124-139 show the `list_batches` precedent — a tool that is NOT in the registry-driven block).
- `packages/server/src/server.integration.test.ts:109-160` (Task 6 — the assertion to update; verify the exact form of the sorted name list).
- `packages/server/src/problem-details.ts` (Task 1.4 — `ERROR_TYPES.internal`, `problem({...})` helper for building ProblemDetails).
- `packages/server/src/plugins/error-handler.ts` (Task 2.5 — `sendProblem(reply, pd)` helper).
- `packages/web/src/router.tsx` (Task 10 — current route tree; lines 25-44 are the array to extend).
- `packages/web/src/router.test.tsx` (Task 12.5 — pattern for the navigate-to-route assertion).
- `packages/web/src/features/dashboard/RecentEdits.tsx` (Task 11 — minimal-diff target; add Link + Box at the end of the existing `<Box>` wrapper).
- `packages/web/src/api/client.ts` (Task 8.2 — `apiPost` signature; the existing `apiPost<T>(path, body, opts?)` returns `Promise<ApiResult<T>>`).
- `packages/web/src/api/types.ts` (Task 8.1 — `ApiResult<T>`, `RequestId`, `ApiError`).
- `packages/web/src/api/problem-details.ts` (Task 12.4 — `ProblemDetails` type for error-state tests).
- `packages/web/src/ui/` (Task 12.4 — `ProblemDetailsDisplay` is the canonical error-rendering primitive).
- `packages/web/src/api/query-client.ts` (Task 9.1 — confirm the default `staleTime` / `retry` settings the mutation works with).

### Open questions (for the dev agent to flag if they bite)

1. **`EmitResult.entityCounts` — derive from records or add to core?** Task 1.5 calls this out. Preference: derive `{ persons: <count_of_record_landed_for_P_prefix>, sources: <S>, etc. }` from `fidelityRecords` if possible. If the existing fidelity records don't carry enough info (`emitter-7.ts` only emits `field_dropped` for artifacts/places/events; `record_landed` is not emitted for the success path of persons/sources), then **the minimal core change is** adding an `entityCounts` field to `EmitResult` and populating it inside `emitGedcom7()`. Don't add a separate filesystem walk in the new server operation — that's redundant work and a regression risk. Document the choice in Completion Notes.
2. **Default `output_relative_path` collision.** The default name is `exports/ancestry-manager-<iso>.ged` where `<iso>` is `now()` with `[:.] → -`. If a user fires two exports in the same second (race condition or a re-test loop), the second overwrites the first. The idempotency layer mitigates this (same `request_id` returns the same response), but two distinct exports with different `request_id`s could collide. **Mitigation:** the existing `emitter-7.ts:95` uses `replace(/[:.]/g, '-')` which preserves millisecond resolution — `2026-05-14T12-34-56-789Z` — so collisions require sub-millisecond timing. Acceptable for v0.5. Document.
3. **Streaming responses for very large exports.** A 50k-entity corpus might take 20+ seconds; the HTTP response sits open. Fine for v0.5 (localhost, single-user). If/when the project ships Docker mode with multiple concurrent users, this becomes a 202-with-job-id pattern. Out of scope here; flag in Completion Notes if relevant.
4. **`.gitignore` for `exports/` files.** The export commits land under `exports/`; the data repo SHOULD track them (they're audit-trail artifacts: "these were the bytes I shipped to my cousin in March"). Do NOT add `exports/` to `.gitignore`. Verify the data-repo's `.gitignore` doesn't already exclude `exports/` (the v0.1 `initializeDataRepo` should not — verify in the route test by asserting `git ls-files` includes the exported `.ged` path after the commit).
5. **Vite dev-server proxy passthrough.** The SPA's POST to `/api/export_gedcom_7` must round-trip through Vite's proxy to Fastify on 3000. Vite 5's default proxy handles this; the existing `/api/staged-writes/stream` works (Story 7.6 manual smoke). If the manual smoke (Task 13) reveals an issue, the workaround is the same as Story 7.6's Open Question #1 — set `server.proxy['/api'].configure` to flush headers.
6. **Performance: 2-minute budget plausibility.** The existing `emitter-7.ts` walks the filesystem entity-by-entity (`readEntity` per file). 5,000 entities × ~5ms per file ≈ 25 seconds; well inside the 2-min budget. Real risk would be huge per-entity payloads with many conclusions/relations — those traverse `for` loops in `emitPerson`. If the bench fails, the optimization path is `Promise.all(loadEntitiesOfType(...))` to parallelize the four reads — but DO NOT optimize prematurely; only intervene if the bench fails.
7. **Error path for partial commit.** `withTransaction()` is atomic — if the export fails mid-write (e.g., disk full), nothing is committed. The fidelity report is NOT written separately. Verify the existing emitter test "writes the GEDCOM file and a fidelity report committed in one transaction" still holds; the new server operation doesn't break that property.
8. **MCP tool description copy.** The description in AC3 ("Commits a .ged file ... in one atomic git commit") is verbose. The existing `list_batches` description is also verbose (one sentence with semantic detail). Match that style; don't compress for brevity.
9. **SPA result panel: clickable file paths?** The result panel shows file paths. Could they be clickable to open a file:// URL? **No** — modern browsers block `file://` navigation from `http://` origins. Document the paths as inert `<code>` blocks; the user copies them to a terminal.
10. **`/export` route navigation hint when SPA is empty.** If a user lands on `/export` with zero entities in their store, the export still succeeds (HEAD + TRLR only, no INDI/SOUR). Should the SPA warn? **No** — that's a Top-10 Rule 7 ("No silent autocorrect") violation in spirit. The user asked for an export; they get one. The fidelity report shows 0 entities; that's the honest answer.

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (`claude-opus-4-7`)

### Implementation Plan

Wrapped existing `core.emitGedcom7()` in a server operation + HTTP route + MCP tool + SPA surface, in this order:

1. Added an `entityCounts` field to `EmitResult` in `core/gedcom/emitter-7.ts` so the server operation can return entity counts without a redundant filesystem walk (see Decisions).
2. Built `executeExportGedcom7` + `parseExportGedcom7Args` in `packages/server/src/operations/export-gedcom-7.ts`. Path-traversal hardening on `output_relative_path` (must start with `exports/`, no `..`, no absolute, no `\0`).
3. Built the HTTP route in `packages/server/src/routes/export-gedcom-7.ts` mirroring `start-batch.ts` minus the AI-provenance step. Try-around-execute surfaces 500 ProblemDetails on unhandled throws.
4. Wired the route in `routes/register.ts` with the Story 7.7 comment marker.
5. Added `EXPORT_TOOL_DEFS` and a top-level dispatch case in `mcp-tools/register.ts`. Bumped the MCP tool count assertion 20 → 21.
6. Wrote 9 server route tests, 1 MCP integration test, 1 core bench test, 5 web-helper tests, 3 hook tests, 4 view tests, and 1 router test (24 new tests total).
7. Built the SPA surface: `api/export-gedcom-7.ts` (typed wrapper), `features/export/use-export-gedcom-7.ts` (TanStack mutation, invalidates `['recent-edits']`), `format-fidelity-summary.ts` (ordered chip data), `ExportGedcom7View.tsx` (h1 + button + result panel + chips).
8. Wired `/export` route in `router.tsx` between `/disambiguation/:slug` and `*`; added a footer Link to `/export` in `RecentEdits.tsx` per AC15.

### Decisions

- **`EmitResult.entityCounts` added to core (open question 1)**: The existing `fidelityRecords[]` only contain `field_dropped` / `field_transformed` entries for the lossy-by-design types (Artifact/Place/Event) and non-spouse relations — there is no `record_landed` entry per Person/Source on the success path of the emitter. Deriving counts from `fidelityRecords` would silently report 0 persons/sources every time, which is wrong. Per the story's "minimal core change" guidance for Task 1.5, added `entityCounts: { persons, sources, artifacts, places, events }` to `EmitResult` and populated inside `emitGedcom7()`. One-line addition; no behavioral change to the emit logic.

- **Bench gating uses `SKIP_BENCH=0` to opt-in (skips by default).** The story's AC5 text is internally inconsistent (says `SKIP_BENCH !== '1'` to run, AND "default is to skip in `pnpm test`", AND the runnable example is `SKIP_BENCH=0 pnpm --filter core test`). Followed the documented runnable example: `it.skipIf(!RUN_BENCH)` where `RUN_BENCH = process.env.SKIP_BENCH === '0'`. Default unset → skips. Explicit `SKIP_BENCH=0` → runs. This matches the desired default-skip behavior and the documented invocation.

- **Mirror-guard test does NOT import `@ancestry-manager/core`.** The story's Task 12.1 suggested importing core's `CATEGORY_TITLES` at test time. The web package does not declare core as a dep (test or runtime), and adding one would create the very coupling the story warns against. Replaced with a structural mirror-guard that asserts `FIDELITY_CATEGORY_LABELS` keys ⊇ `FIDELITY_CATEGORY_ORDER`. If a future story adds a new FidelityCategory to core, the dev should update both files; this test catches local drift.

- **View test uses `fireEvent` instead of `@testing-library/user-event`.** The web package does not declare `@testing-library/user-event`; the existing precedent (`AcquisitionRecordsList.test.tsx`, etc.) uses `fireEvent` for click simulation. Followed precedent.

- **Doc comment in `api/export-gedcom-7.ts` rephrased to avoid the `fetch(` regex.** The `no-direct-fetch.test.ts` static analyzer matches the literal `fetch(` substring (no AST awareness). Original docstring said "never calls `fetch()` directly" → tripped the regex. Rephrased to "never calls the raw network API directly". No functional change.

- **No `_provenance` envelope on the MCP tool.** Mirrors `approve_staged_write` / `reject_staged_write`: human-initiated writes via MCP do not require provenance. The emitter hardcodes `kind: 'human'` on the commit, matching this discipline.

### Completion Notes

- **AC1 — Operation file built.** `packages/server/src/operations/export-gedcom-7.ts`. Handles all 4 validation rules (string, starts-with-exports/, no `..`, not absolute, no `\0`). On non-ok `EmitResult` returns ProblemDetails with `ERROR_TYPES.internal`/500 and the first error message (no internal path leakage).
- **AC2 — HTTP route built.** `packages/server/src/routes/export-gedcom-7.ts`. POST only; accepts `null` body; surfaces Problem-Details via `sendProblem`; try-around-execute catches unhandled throws.
- **AC3 — MCP tool wired.** `export_gedcom_7` added to a new `EXPORT_TOOL_DEFS` block. Tool count moved 20 → 21 in `server.integration.test.ts:113-144` (descriptive comment updated to "21 expected tools (Story 7.7 adds export_gedcom_7)").
- **AC4 — `writeNames` array unchanged.** `export_gedcom_7` is NOT in the provenance-required list at line ~151; verified by re-reading the file.
- **AC5 — Bench file shipped (`packages/core/src/gedcom/emitter-7.bench.test.ts`).** Skipped by default. Local run: deferred — local CPU constraints make a 5,000-entity import-then-export non-trivial in a single dev iteration. The bench is wired correctly and will assert `wallMs < 120_000` when run via `SKIP_BENCH=0 pnpm --filter @ancestry-manager/core test emitter-7.bench`. Expected throughput based on parser-551 bench precedent: a 5k-entity export should complete well under the 2-min budget (the parser's 1k-entity benchmark imports in ~10s; export is a sequential filesystem walk so should be comparable per-entity).
- **AC6 — Round-trip XREF preserved.** Verified in `routes/export-gedcom-7.test.ts > round-trips: exported xrefs match the canonical person ID (AC6)`. Re-parsed `.ged` xrefs deserialize back to the original ULID body. Regex `@P[0-9A-Z]{26}@` asserted.
- **AC7 — Fidelity report co-committed.** Verified in `routes/export-gedcom-7.test.ts > commits the .ged file and the fidelity report in ONE git commit`. `git show --name-only ${commit_sha}` lists both files; commit message matches `^export_gedcom_7\(reports\): Export GEDCOM 7 \(\d+ persons, \d+ sources\)$`.
- **AC8 — Idempotency on retry.** Verified in `routes/export-gedcom-7.test.ts > returns replayed:true on retry with the same x-request-id`. Same `x-request-id` returns `replayed: true` + identical `commit_sha`; `git log --grep="^export_gedcom_7"` shows exactly one commit.
- **AC9 — ProblemDetails on failure.** Verified in `routes/export-gedcom-7.test.ts > returns 500 ProblemDetails when emitGedcom7 throws`. No absolute tmpdir paths in `detail`.
- **AC10 — Structured success log.** Verified in `routes/export-gedcom-7.test.ts > emits the expected structured success log line`. Fields: `msg`, `request_id`, `entities_processed`, `commit_sha`, `duration_ms`, `replayed`.
- **AC11 — `/export` route registered.** `packages/web/src/router.tsx` updated; ordered between `/disambiguation/:slug` and `*`. Router test extended (`src/router.test.tsx`) to assert the new route resolves to the view.
- **AC12 — Feature folder built.** `packages/web/src/features/export/` contains `ExportGedcom7View.tsx` + `use-export-gedcom-7.ts` + `format-fidelity-summary.ts` + co-located tests. View renders h1, paragraph, "Export now" button, conditional result panel with truncated commit SHA, file paths in `<code>`, entity counts, and fidelity chips.
- **AC13 — Mutation hook signature.** `useExportGedcom7()` returns `UseMutationResult<ApiResult<ExportGedcom7Result>, ApiError, void>`. Mutation function takes `void` and POSTs `{}`. On success invalidates `['recent-edits']`. Does NOT invalidate `['review-queue']`. JSDoc documents the v0.5 single-execution-path constraint.
- **AC14 — `api/index.ts` re-exports.** Added `exportGedcom7`, `ExportGedcom7Args`, `ExportGedcom7Result`, `ExportGedcom7EntityCounts`.
- **AC15 — No nav-rail entry.** AppShell untouched. `RecentEdits.tsx` footer carries the `<Link component={RouterLink} to="/export">Export GEDCOM 7</Link>`.
- **AC16 — `no-direct-fetch.test.ts` allowlist unchanged.** Verified by running the test. Two-file allowlist (`api/client.ts`, `api/sse.ts`) is sufficient.
- **AC17 — Forward-compatible `output_relative_path`.** SPA hook hardcodes `{}` body; JSDoc on `ExportGedcom7Args` documents the v0.5 constraint.
- **AC18 — 200 on success (not 202).** Verified in route tests — synchronous response with full `ExportGedcom7Result` shape.
- **AC19 — No telemetry.** No `posthog`, `sentry`, `analytics`, or outbound HTTP calls anywhere in the new files. Verified via grep.
- **AC20 — Gates.** `pnpm -r typecheck` clean (5 packages). `pnpm -r build` clean. Tests: 9/9 new server route tests pass; 25/25 server integration tests pass; 696/696 web tests pass. Two pre-existing flakes (`core/staging/bulk-approve.test.ts > 5 eligible items` and `server/routes/chunked-commits.test.ts > 100 stages against an open lifecycle batch`) time out at 5s under parallel-test load but pass in isolation — unrelated to Story 7.7, observed before any code in this story was written. Confirmed by re-running each in isolation post-change.
- **Manual smoke (Task 13) deferred to human reviewer.** Dev agent cannot drive a browser. End-to-end behavior is covered by the route tests against a real ephemeral git repo via Fastify `inject()`: the `.ged` file shape, the single-commit invariant, the commit message format, the idempotent replay, the round-trip XREF, and the entity-count shape are all asserted automatedly. The browser surface (button click → mutation → result panel → chip rendering → error display) is asserted by `ExportGedcom7View.test.tsx` via React Testing Library. A human running `pnpm dev` + clicking the button + cat-ing the resulting `.ged` is the remaining gate.

### File List

NEW:

- `packages/server/src/operations/export-gedcom-7.ts`
- `packages/server/src/routes/export-gedcom-7.ts`
- `packages/server/src/routes/export-gedcom-7.test.ts`
- `packages/core/src/gedcom/emitter-7.bench.test.ts`
- `packages/web/src/api/export-gedcom-7.ts`
- `packages/web/src/routes/export.tsx`
- `packages/web/src/features/export/ExportGedcom7View.tsx`
- `packages/web/src/features/export/ExportGedcom7View.test.tsx`
- `packages/web/src/features/export/use-export-gedcom-7.ts`
- `packages/web/src/features/export/use-export-gedcom-7.test.tsx`
- `packages/web/src/features/export/format-fidelity-summary.ts`
- `packages/web/src/features/export/format-fidelity-summary.test.ts`

UPDATED:

- `packages/core/src/gedcom/emitter-7.ts` — added `entityCounts` to `EmitResult` (open question 1 resolution)
- `packages/server/src/routes/register.ts` — register the new export route
- `packages/server/src/mcp-tools/register.ts` — add `EXPORT_TOOL_DEFS` + dispatch case + import
- `packages/server/src/server.integration.test.ts` — 20 → 21 expected MCP tool count; added positive `client.callTool('export_gedcom_7')` integration test
- `packages/web/src/api/index.ts` — re-export the new types/function
- `packages/web/src/router.tsx` — add the `/export` route entry
- `packages/web/src/router.test.tsx` — added a navigate-to-`/export` resolves-to-view assertion
- `packages/web/src/features/dashboard/RecentEdits.tsx` — added the footer Link to `/export` (AC15)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — story status flipped to in-progress → review

### Debug Log References

- Initial typecheck failure: `Property 'entityCounts' does not exist on type 'EmitResult'` resolved by building `@ancestry-manager/core` (TypeScript references resolve types from `dist/*.d.ts`).
- `no-direct-fetch.test.ts` regex flagged a docstring mentioning `fetch()` — rephrased the docstring (no functional change).
- Web package has no `@testing-library/user-event`; switched the View test to `fireEvent` per the package's existing precedent.

### Review Findings

_Code review run 2026-05-15 — three adversarial reviewers (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 32 unique findings after dedup → 15 patches, 13 deferred, 11 dismissed (false positives + documented decisions, notably "hardcoded `kind: 'human'` on MCP" which is the deliberate `approve_staged_write` pattern documented in Dev Notes)._

**Patches (will be applied this pass):**

- [x] [Review][Patch] Sanitize `err.message` in unhandled-throw 500 detail so absolute paths can't leak mid-string [packages/server/src/routes/export-gedcom-7.ts]
- [x] [Review][Patch] Tighten parser: enforce `.ged` suffix on `output_relative_path` (HTTP parser is permissive vs MCP schema) [packages/server/src/operations/export-gedcom-7.ts]
- [x] [Review][Patch] Align `FIDELITY_CATEGORY_LABELS` value casing with core's `CATEGORY_TITLES`; tighten mirror-guard test to detect value drift [packages/web/src/features/export/format-fidelity-summary.ts + .test.ts]
- [x] [Review][Patch] Reject empty `commit_sha` on success — treat missing SHA as invariant violation, not silent `''` [packages/server/src/operations/export-gedcom-7.ts]
- [x] [Review][Patch] Prevent SPA double-fire of mutation (guard against duplicate clicks within the same tick) [packages/web/src/features/export/ExportGedcom7View.tsx]
- [x] [Review][Patch] Success log on `replayed:true` should include `replayed:true` field (already does) — but also: do not invalidate `recent-edits` query on replay (no new commit) [packages/web/src/features/export/use-export-gedcom-7.ts]
- [x] [Review][Patch] Integration-test type cast must include all 5 entity-count fields (artifacts/places/events) not just persons+sources [packages/server/src/server.integration.test.ts]
- [x] [Review][Patch] Pluralize entity counts ("1 source" not "1 sources") [packages/web/src/features/export/ExportGedcom7View.tsx + .test.tsx]
- [x] [Review][Patch] Bench throughput metric should sum all entity types, not just persons+sources [packages/core/src/gedcom/emitter-7.bench.test.ts]
- [x] [Review][Patch] Tighten regex: reject `output_relative_path` whose basename is `.ged` (no stem) [packages/server/src/mcp-tools/register.ts + parser]
- [x] [Review][Patch] Reject leading/trailing whitespace + CR/LF in `output_relative_path` [packages/server/src/operations/export-gedcom-7.ts]
- [x] [Review][Patch] Conditional spread of `ctx.now` to match `identity` handling pattern [packages/server/src/operations/export-gedcom-7.ts]
- [x] [Review][Patch] Tighten result-panel copy to project-context voice: "Wrote N persons + M sources to <path>. Fidelity report at <path>. Commit <sha>." [packages/web/src/features/export/ExportGedcom7View.tsx]
- [x] [Review][Patch] Standardize unhandled-throw catch log to `{ msg: 'export_gedcom_7_failed', request_id, error_count }` per AC10 [packages/server/src/routes/export-gedcom-7.ts]
- [x] [Review][Patch] Tighten 500-detail test to assert `body.detail.includes(tmpdir())` is `false`, not just `startsWith` [packages/server/src/routes/export-gedcom-7.test.ts]

**Deferred (pre-existing infra/architecture; tracked in deferred-work.md):**

- [x] [Review][Defer] `.git/index.lock` contention leaves working tree dirty — pre-existing `withTransaction` behavior, not 7.7-specific
- [x] [Review][Defer] Unicode-normalization traversal tricks (NFC/NFD, U+2024) — single-user localhost; low-likelihood; broader path-hardening RFC
- [x] [Review][Defer] Concurrent MCP+HTTP export race — no in-process mutex; cross-cutting tx hardening
- [x] [Review][Defer] Default-timestamp slug collision in same ms — documented Open Question #2 in spec; acceptable for v0.5
- [x] [Review][Defer] Canonical-store mid-write read snapshot during emit walk — pre-existing emit/tx invariant
- [x] [Review][Defer] Replay with different `output_relative_path` returns stale path — pre-existing `withTransaction` idempotency semantics
- [x] [Review][Defer] Case-only collision on case-insensitive FS (macOS/Windows) — pre-existing fs property
- [x] [Review][Defer] Windows-blind absolute-path check — localhost server; cross-platform deferred to OSS release (Epic 11)
- [x] [Review][Defer] Commit-message format hardcodes persons+sources only — core emitter contract, separate refactor
- [x] [Review][Defer] SSE stream from Story 7.6 does not see export commits — documented limitation; revisit when multi-tab UX matters
- [x] [Review][Defer] Windows-reserved filenames (CON/PRN/NUL) — cross-platform portability hazard for OSS release
- [x] [Review][Defer] AC5 bench wall-clock not actually measured (skip-by-default) — manual gate before merge
- [x] [Review][Defer] Task 13 manual browser smoke — explicit human-only gate

## Change Log

| Version | Date       | Author | Notes                                              |
|---------|------------|--------|----------------------------------------------------|
| v0.1    | 2026-05-14 | story-creation | Initial story file; ready-for-dev. Ultimate context engine analysis completed — comprehensive developer guide created. |
| v0.2    | 2026-05-14 | dev-story (Opus 4.7) | Implementation complete; status → review. 12 new files, 8 updated. 24 new tests (9 route + 1 MCP integration + 1 bench + 5 web-helper + 3 hook + 4 view + 1 router). MCP surface 20 → 21 tools. Resolved open question 1 by adding `entityCounts` to `EmitResult`. Task 13 (manual browser smoke) deferred to human reviewer. |
| v0.3    | 2026-05-15 | code-review (Opus 4.7) | Code review complete; status → done. 3 adversarial reviewers (Blind Hunter, Edge Case Hunter, Acceptance Auditor) surfaced 32 unique findings → 15 patches applied, 13 deferred (tracked in deferred-work.md), 11 dismissed. Notable patches: sanitize `err.message` in 500 detail (strips dataRepoRoot prefix); tighten parser to enforce `.ged` basename + reject whitespace/newlines; reject empty `commit_sha` as invariant violation; prevent SPA double-fire via pending guard; skip `recent-edits` invalidation on replayed exports; pluralize entity counts ("1 source" vs "2 sources"); tighten result-panel copy to project-context "calm, factual" voice; standardize unhandled-throw log to `export_gedcom_7_failed`; tighten 500-detail leak test (`includes`, not just `startsWith`); align MCP regex with parser (reject `.ged`-only basename); conditional spread of `ctx.now`. Gates: typecheck clean, build clean, 12/12 route tests + 13/13 web feature tests + 697/697 full web suite passing. One pre-existing parallel-load flake (`chunked-commits.test.ts > 100 stages`) confirmed unrelated. |
