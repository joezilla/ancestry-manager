# Story 1.10: Clear v0.1 Two-Path Acceptance Gate

Status: done

## Story

As the developer-user,
I want to demonstrate Path A (Ancestry → GEDCOM 5.5.1 → ancestry_manager → GEDCOM 7 round-trip with fidelity report) and Path B (AI peer extracts one stored note + one hint + one Ancestry-hosted source image via browser control + MCP) clear successfully,
so that v0.1 is formally accepted and v0.5 work can begin.

## Acceptance Criteria

1. **AC1 — Path A automation: `pnpm acceptance:path-a <gedcom-file>` runs the round-trip and produces a roundtrip fidelity report.** Given a path to a GEDCOM 5.5.1 file (the user's Ancestry export) and a configured data repo, when `pnpm acceptance:path-a ./my-export.ged` is invoked, then the script: (a) runs `core/gedcom.parseGedcomFile` to import; (b) runs `core/gedcom.emitGedcom7` to export; (c) merges both fidelity-record sets into a roundtrip report written to `<data-repo>/reports/gedcom-roundtrip-<ISO-date>.md`; (d) prints a one-line summary to stdout: `path-a: <N> entities; <M>% material loss; PASS|FAIL`; (e) exits 0 on PASS (< 30% material loss), 2 on FAIL (≥ 30% — formal v0.1 rescope trigger), 1 on script error (file missing, etc.). The roundtrip report is committed atomically as part of the Path A pipeline (one or more commits — current implementation produces 3: import, export, roundtrip-report, each owning one logical artifact for cleaner audit-trail granularity).
2. **AC2 — Material-loss metric is computed deterministically and surfaced in the report.** Given a `FidelityRecord[]` set, when `computeMaterialLoss(records)` is called, then it returns `{ lossyCount, totalCount, percent, classification: 'pass' | 'fail' }`. Formula: `lossyCount = records where category ∈ { 'record_skipped', 'field_dropped', 'source_stripped' }`; `totalCount = records where category ∈ { 'record_landed', 'record_skipped', 'field_landed', 'field_transformed', 'field_dropped', 'source_stripped' }`; `percent = (lossyCount / totalCount) * 100` (totalCount === 0 → 0%); `classification = percent < 30 ? 'pass' : 'fail'`. `encoding_warning` and `parse_error` are surfaced separately in the report but do NOT count toward the material-loss ratio (operational warnings, not data loss). The formula is documented inline in the helper and in the roundtrip report header.
3. **AC3 — Roundtrip report structure preserves both import + export fidelity sets with a unified header.** Given an import-then-export run, when the report is written, then it contains: (a) a top-level header with date, source filename, output filename, entity counts, material-loss summary; (b) an "Import (GEDCOM 5.5.1 → canonical)" section with the import fidelity records; (c) an "Export (canonical → GEDCOM 7)" section with the export fidelity records; (d) a "Roundtrip Summary" footer listing every original Ancestry record ID and whether it was preserved through both legs. The format is deterministic (same inputs → same bytes modulo the embedded timestamp).
4. **AC4 — Path B operating kit ships with the repo: prompts, Claude Desktop config snippet, README.** Given the v0.1 server is running, when the user opens `docs/operating/path-b-operating-kit/`, then they find: (a) `README.md` — end-to-end instructions for running Path B (Claude Desktop setup, MCP server registration, sample prompts, what to expect); (b) `claude-desktop-config.example.json` — a paste-ready snippet showing how to register `ancestry-manager` as an MCP server in `~/Library/Application Support/Claude/claude_desktop_config.json`; (c) `path-b-prompts.md` — example prompts the user pastes into Claude Desktop to drive the extraction (one note, one hint, one Ancestry-hosted source image). The kit explicitly notes that browser-control is provided by a SEPARATE MCP server (e.g., Playwright MCP, Chrome DevTools MCP) that the user configures alongside ancestry-manager — this story does NOT bundle a browser-control MCP.
5. **AC5 — Path B verifier: `pnpm acceptance:path-b-verify <batch_id>` checks the staged + approved writes meet the v0.1 minimum.** Given a `batch_id` and a configured data repo with server running, when `pnpm acceptance:path-b-verify batch-2026-05-15-acceptance` is invoked, then the script (a) lists every staged write in that batch via the same `core/staging.list()` the MCP tool uses; (b) asserts ≥ 3 entries with `operation ∈ { create_note, create_evidence, create_source, attach_to_entity }` covering at minimum: one Note, one Evidence (the "hint"), one Source (the image); (c) asserts every entry has full AI provenance (`proposed_by.kind === 'agent'`, `model`/`version`/`prompt_template_id` non-empty); (d) asserts every entry is in `status: approved`; (e) for every approved entry, verifies the resulting canonical entity exists via `core/canonical-store.readEntity` and has a `created_by.kind === 'agent'` or `updated_by.kind === 'human'` (the human approver); (f) prints `path-b: <N> writes verified; PASS|FAIL` and exits 0/2/1 (same convention as path-a). Failure modes (missing batch, fewer than 3 writes, any unapproved entry, any missing canonical entity) emit a Problem-Details-shaped error to stderr identifying which assertion failed.
6. **AC6 — `pnpm acceptance:report` produces `docs/operating/v0.1-acceptance-<date>.md` and commits it.** Given Path A and Path B have both been run, when `pnpm acceptance:report --gedcom <file> --batch <id>` is invoked, then the script (a) re-runs Path A (or reads its latest roundtrip report from the data repo); (b) re-runs Path B verifier; (c) writes the acceptance gate result document to `docs/operating/v0.1-acceptance-<ISO-date>.md` in the PUBLIC app repo (not the private data repo); (d) commits it to the app repo's git history with message `acceptance(v0.1): record two-path gate result — PASS|FAIL` and a structured body listing Path A / Path B summary counts. The result document contains: gate date, Path A summary (filename obscured to basename + size, entity counts, material-loss %, pass/fail), Path B summary (batch_id, count of approved writes by operation, commit SHAs only — no entity bodies, no PII, no canonical entity IDs that could re-identify family members beyond the ULIDs themselves which are opaque). On FAIL, the document includes a "rescope notes" stub the user fills in.
7. **AC7 — All scripts handle missing config / data repo with clear errors and exit code 1.** Given the data repo root is not configured (no `ANCESTRY_DATA_REPO_ROOT` env, no `.ancestry-manager.toml`), when any of the three scripts is invoked, then it prints a clear message indicating both options to the user and exits with code 1 (not 2 — which is reserved for "gate failed"). Same for missing input files (`acceptance:path-a` with non-existent GEDCOM path → exit 1, clear error). The error messages NEVER include full file paths from outside the workspace (privacy).
8. **AC8 — PII discipline: no Ancestry data, real names, or entity bodies leak into committed artifacts in the PUBLIC repo.** The acceptance-gate report in `docs/operating/v0.1-acceptance-<date>.md` is in the PUBLIC repo and must NEVER contain: raw entity bodies, person display_names, source titles, GEDCOM line content, Ancestry record IDs (which often map back to identifiable people via Ancestry's URL structure). The PRIVATE data repo's `reports/gedcom-roundtrip-<date>.md` is the place those details live. Tests must use synthetic fixtures only — same constraint as Story 1.7.
9. **AC9 — Tests cover the material-loss math, Path A pipeline, and Path B verifier with synthetic inputs.** Given the three scripts and the material-loss helper, when `pnpm --filter @ancestry-manager/core test` and `pnpm test` from the root run, then there are tests for: (a) `computeMaterialLoss` against ≥ 5 synthetic FidelityRecord arrays covering all classification cases (0% loss, 10% pass, 30% boundary, 50% fail, empty input); (b) Path A end-to-end via a synthetic 10-entity GEDCOM fixture asserting the roundtrip report file exists, contains both import + export sections, and the script exits 0 with the expected `path-a:` stdout summary; (c) Path B verifier against a seeded staging directory + canonical store asserting the happy path and at least one failure mode (missing approved status). The Path A test uses the existing `core/gedcom/bench-fixtures.ts` synthetic GEDCOM generator (Story 1.7 dependency).

## Tasks / Subtasks

- [x] **Task 1: Implement the material-loss helper (AC: 2, 9)**
  - [x] 1.1 Add a new function `computeMaterialLoss(records: FidelityRecord[]): MaterialLossResult` to `packages/core/src/gedcom/material-loss.ts` (new file). Export from `packages/core/src/gedcom/index.ts` under the existing Story 1.7 banner with a `// === Story 1.10 ===` sub-banner comment.
  - [x] 1.2 Type signature:
    ```ts
    export interface MaterialLossResult {
      lossyCount: number;
      preservedCount: number;
      totalCount: number;
      percent: number;            // 0..100; rounded to 1 decimal
      classification: 'pass' | 'fail';
      counts: Partial<Record<FidelityCategory, number>>;  // raw counts per category
    }
    export function computeMaterialLoss(records: FidelityRecord[]): MaterialLossResult;
    ```
  - [x] 1.3 Lossy categories: `record_skipped`, `field_dropped`, `source_stripped`. Preserved: `record_landed`, `field_landed`, `field_transformed`. `photo_url` and `photo_embedded` are counted as PRESERVED (the architecture explicitly accepts both hybrid-link and embedded-local). `encoding_warning` and `parse_error` are NOT counted in totalCount — they are operational warnings reported separately.
  - [x] 1.4 Empty input → `{ lossyCount: 0, preservedCount: 0, totalCount: 0, percent: 0, classification: 'pass', counts: {} }`. Document the convention: empty round-trip is a vacuous pass.
  - [x] 1.5 Add `packages/core/src/gedcom/material-loss.test.ts` with the 5 fixture cases from AC9.

- [x] **Task 2: Implement the roundtrip-fidelity-report writer (AC: 1, 3)**
  - [x] 2.1 Add `packages/core/src/gedcom/roundtrip-report.ts` exporting `formatRoundtripReport(importRecords, exportRecords, meta)`. `meta` shape: `{ sourceFile, outputFile, importEntities, exportEntities, timestamp, materialLoss }`. The output is a single markdown document with a unified header + Import section + Export section + Roundtrip Summary table cross-referencing original Ancestry record IDs.
  - [x] 2.2 Top-level header includes the pass/fail verdict, total material-loss %, and a sentence like `RESULT: PASS — Path A clears the < 30% material loss gate (24.3%).` so the user can scan the report for the verdict immediately.
  - [x] 2.3 The Roundtrip Summary table: one row per original Ancestry record ID, columns `original_xref | canonical_id | import_status | export_status` (statuses: `landed` | `skipped` | `dropped` | `transformed` based on category). For records that didn't survive import, `export_status` = `n/a`.
  - [x] 2.4 Re-use existing `formatFidelityReport` style helpers where possible — the function builds a richer report by composing the existing fidelity-report tables under H2 sections.
  - [x] 2.5 Tests in `packages/core/src/gedcom/roundtrip-report.test.ts`: deterministic-output snapshot test (same inputs → same bytes), summary-row accuracy test, pass/fail verdict-line test.

- [x] **Task 3: Implement `scripts/path-a-roundtrip.ts` (AC: 1, 7)**
  - [x] 3.1 Create `scripts/` at the repo root with `path-a-roundtrip.ts`. Use `tsx` (already a server dev dep) to run it. Wire `pnpm acceptance:path-a` in the root `package.json` as `"acceptance:path-a": "tsx scripts/path-a-roundtrip.ts"`.
  - [x] 3.2 Script signature: `node ... path-a-roundtrip.ts <gedcom-file>`. Resolves `dataRepoRoot` via the same logic as `packages/server/src/context.ts`'s `buildServerContext` (env var → `.ancestry-manager.toml` → error). Honors `--data-repo <path>` override flag.
  - [x] 3.3 Workflow:
    1. Validate the GEDCOM file exists; error + exit 1 if not.
    2. Initialize `IndexDatabase` against the data repo, run `rebuildIndex` to ensure the index is current.
    3. Call `parseGedcomFile({...})` → collects import `FidelityRecord[]`.
    4. Call `emitGedcom7({...})` → collects export `FidelityRecord[]`.
    5. Compute `computeMaterialLoss([...importRecords, ...exportRecords])` (combined).
    6. Call `formatRoundtripReport(importRecords, exportRecords, meta)`.
    7. Write the roundtrip report via `withTransaction`'s `tx.writeFile` (path: `reports/gedcom-roundtrip-<ISO-date>.md`).
    8. Print the one-line summary to stdout.
    9. Exit 0 (PASS), 2 (FAIL), or 1 (error).
  - [x] 3.4 Use the agent-provenance for these commits is `human` (the user is initiating). Commit message includes `operation: 'acceptance_path_a'`, `reasoning: 'v0.1 acceptance gate Path A'`.
  - [x] 3.5 Tests: unit-test the pure orchestration logic (no real shell process); integration test in `scripts/path-a-roundtrip.test.ts` using a synthetic 10-entity fixture (generated by `core/gedcom/bench-fixtures.ts`) asserting (a) exit code, (b) stdout summary format, (c) roundtrip report file exists at the expected path, (d) report contains both import + export sections.

- [x] **Task 4: Implement `scripts/path-b-verify.ts` (AC: 5, 7, 9)**
  - [x] 4.1 Script signature: `node ... path-b-verify.ts <batch-id>`. Resolves data repo via same convention as Path A.
  - [x] 4.2 Workflow:
    1. Open `IndexDatabase` against the data repo.
    2. Call `staging.list({ batchId, status: ['approved'] })` — get the approved writes in this batch.
    3. Cross-reference each row: parse the staging file, extract operation + payload + target_entity.
    4. Run the AC5 assertions in order:
       - ≥ 3 approved writes
       - Coverage: at least one operation each from `{ create_note }`, `{ create_evidence }`, `{ create_source, attach_to_entity }`
       - Every row has agent-kind `proposed_by` with non-empty `model`/`version`/`prompt_template_id`
       - Every target_entity (or for create_source, the minted source_id from the payload) resolves via `readEntity`
    5. On any assertion failure, print a Problem-Details-shaped JSON line to stderr identifying which assertion + which row and exit 2.
    6. Print `path-b: <N> writes verified; PASS` and exit 0.
  - [x] 4.3 Tests: seed a staging directory with synthetic approved writes (use the same helpers as `core/staging/rebuild.test.ts` for fixture authoring) and assert (a) happy path (3+ writes covering all required ops) → exit 0; (b) only 2 writes → exit 2 + clear stderr; (c) one write missing approved status → exit 2; (d) one write with missing provenance → exit 2.

- [x] **Task 5: Implement `scripts/acceptance-gate.ts` and `pnpm acceptance:report` (AC: 6, 7, 8)**
  - [x] 5.1 Script signature: `node ... acceptance-gate.ts --gedcom <file> --batch <id> [--skip-path-a] [--skip-path-b]`. The skip flags are for re-runs (e.g., user already cleared Path A and only needs to re-verify Path B).
  - [x] 5.2 Workflow:
    1. Run Path A (unless `--skip-path-a`).
    2. Run Path B verifier (unless `--skip-path-b`).
    3. Build the acceptance report markdown — strict PII-free template (see Task 6).
    4. Write to `docs/operating/v0.1-acceptance-<ISO-date>.md` in the APP repo (cwd, not the data repo).
    5. `git add docs/operating/...` + `git commit -m 'acceptance(v0.1): ...'` in the APP repo. Use the app repo's git config — do NOT pass identity overrides; the commit author is whoever runs the script.
    6. Print final summary + exit 0 (both passed) / 2 (either failed) / 1 (script error).
  - [x] 5.3 The acceptance report template (Task 6) must be authored such that the FAIL case includes a "Rescope Notes" placeholder section — when the user follows the rescope path they fill in what they're cutting from v0.1.

- [x] **Task 6: Author `docs/operating/` content (AC: 4, 6, 8)**
  - [x] 6.1 Create `docs/operating/path-b-operating-kit/README.md`. Sections:
    - "What this is" — Path B's purpose, what counts as success.
    - "Prerequisites" — Node 22+, Claude Desktop installed, browser-control MCP installed (point at common ones like Playwright MCP / Chrome DevTools MCP), Ancestry account.
    - "Setup" — clone the data repo, configure `.ancestry-manager.toml`, run `pnpm install`, configure Claude Desktop (point at the example config), restart Claude Desktop.
    - "Run Path B" — start the server (`pnpm start`), open Claude Desktop, paste the prompts from `path-b-prompts.md`, approve via the `approve_staged_write` MCP tool, run `pnpm acceptance:path-b-verify <batch-id>`.
    - "Troubleshooting" — common failure modes (server not running, MCP not registered, browser-control MCP missing, Ancestry login lapsed).
  - [x] 6.2 Create `docs/operating/path-b-operating-kit/claude-desktop-config.example.json`. Paste-ready JSON snippet for `claude_desktop_config.json` showing how to register ancestry-manager as an MCP server (stdio transport, points at the built `packages/server/dist/index.js`). Includes a placeholder for the browser-control MCP (commented as `// also need a browser-control MCP — e.g., @playwright/mcp`).
  - [x] 6.3 Create `docs/operating/path-b-operating-kit/path-b-prompts.md`. Three example prompts, one per Path B target:
    - "Extract one stored note from a Person in my Ancestry tree" — prompts Claude to navigate to a Person, find the Notes section, extract the most recent note, call `create_note` MCP with the note text + target Person ID, then stop.
    - "Extract one Ancestry hint as Evidence" — prompts Claude to find an unreviewed hint on a Person, transcribe the hint as a structured Evidence claim, call `create_evidence` MCP, then stop.
    - "Extract one Ancestry-hosted source image" — prompts Claude to identify a source image attached to a Person, call `create_source` MCP with `external_image_url` set to the Ancestry image URL, then `attach_to_entity` to link the new Source to the Person, then stop.
    Each prompt includes a "do not approve — humans approve" reminder so Claude stages the write and stops.
  - [x] 6.4 Create `docs/operating/v0.1-acceptance-template.md` — the template that `scripts/acceptance-gate.ts` fills in. Sections: Gate Date, Path A Result, Path B Result, Overall Verdict, Rescope Notes (only on FAIL). Use safe placeholders (`{{path_a_material_loss_percent}}`, etc.). NEVER includes the user's actual data — only IDs, counts, and SHAs.
  - [x] 6.5 All `docs/operating/*` files are checked into the APP repo (public). Commit them on creation. Verify `.gitignore` doesn't exclude `docs/`.

- [x] **Task 7: Wire `pnpm` scripts and the `tsx` dev dep (AC: 1, 5, 6)**
  - [x] 7.1 Add `tsx@^4.x` to the root `package.json` as a devDependency (it's already a transitive of `@ancestry-manager/server` but reference it directly so `scripts/` works from the root without filter).
  - [x] 7.2 Add three pnpm scripts to root `package.json`:
    ```json
    "acceptance:path-a": "tsx scripts/path-a-roundtrip.ts",
    "acceptance:path-b-verify": "tsx scripts/path-b-verify.ts",
    "acceptance:report": "tsx scripts/acceptance-gate.ts"
    ```
  - [x] 7.3 Verify all three scripts run from the workspace root (the cwd is the workspace; the data repo root is resolved via env or config).

- [x] **Task 8: Tests (AC: 9)**
  - [x] 8.1 Material-loss helper: covered in Task 1.5.
  - [x] 8.2 Roundtrip report: covered in Task 2.5.
  - [x] 8.3 Path A end-to-end integration test: `scripts/path-a-roundtrip.test.ts`. Uses `synthGedcom(10)` from `core/gedcom/bench-fixtures.ts` (or whatever helper exists in Story 1.7's bench fixtures) to generate a 10-entity GEDCOM into a tmpdir, runs the script via `tsx` in a child process (or imports + calls the main function directly), asserts exit code, stdout format, report-file existence.
  - [x] 8.4 Path B verifier: `scripts/path-b-verify.test.ts`. Seeds a tmp data repo with 4 approved staging writes covering the AC5 minimum, asserts happy path; then mutates one write to remove provenance, asserts failure mode.
  - [x] 8.5 Co-locate `*.test.ts` files alongside the scripts in `scripts/` (matches the project-wide co-location convention). Add `scripts/**/*.test.ts` to the root `vitest` include glob if needed.

- [x] **Task 9: Update sprint status + epic completion check (AC: closeout)**
  - [x] 9.1 After all tasks done, sprint-status.yaml's `1-10-...` row becomes `review` (via `dev-story`'s normal flow) → `done` (via `code-review`).
  - [x] 9.2 When `1-10-...` is `done`, all v0.1 stories (1.1–1.10) are complete. Epic 1's status can be flipped to `done` manually OR await the `bmad-retrospective` skill. Do NOT auto-flip epic status in this story — that's user-driven per the workflow convention.

## Dev Notes

### High-leverage architecture facts to follow

- **This story is mostly operational, with code-writing limited to automation tooling.** The actual acceptance gate clearance requires the developer-user to (a) export their Ancestry tree as GEDCOM, (b) run Path A against it, (c) configure Claude Desktop + a browser-control MCP, (d) execute Path B prompts, (e) approve the staged writes, (f) run the verifier. The DEV agent's job is to build the tools that make those steps frictionless.
- **PII discipline is the highest constraint** (project-context.md NFR21 + Top 10 Rule 10). The user's actual Ancestry data is PRIVATE — it lives in `ancestry-manager-data/`, never in this workspace. Tests use only synthetic fixtures. The acceptance-gate report committed to `docs/operating/` in the PUBLIC repo MUST NOT contain entity bodies, real names, or any data the user wouldn't openly publish. Counts, percentages, ULIDs, and SHAs are OK.
- **Two repos, two reports.** The `gedcom-roundtrip-<date>.md` lives in `<data-repo>/reports/` (PRIVATE). The `v0.1-acceptance-<date>.md` lives in `docs/operating/` (PUBLIC). The acceptance script generates the public one by summarizing the private one — never copying.
- **Top 10 Rule 10 — `git log` is the audit trail.** Both the private roundtrip report and the public acceptance report are git-committed. No separate audit log. The commit message is the structured machine-readable record (`operation: acceptance_path_a`, `acceptance_v0_1`, etc.).
- **Path B requires a separate browser-control MCP** (Playwright MCP, Chrome DevTools MCP, or similar) installed in Claude Desktop alongside the ancestry-manager MCP. This story does NOT bundle one — the kit's README points at common choices and the user picks.
- **Path A is fully deterministic and re-runnable.** The script can be invoked many times without side effects beyond the new roundtrip report (each run produces a new dated file). No data is destroyed.
- **Path B is exploratory and idempotent at the staging layer.** The user may re-run prompts; each call mints a fresh `request_id` ULID. The verifier checks the FINAL state (approved + canonical entity exists), not the history.
- **The < 30% material-loss threshold is the v0.1 rescope trigger** (PRD acceptance criterion). If Path A FAILS, the user MUST formally rescope v0.1 — that's a project-level decision, not a code retry. The acceptance script's exit code 2 on Path A failure is the signal.

### Existing modules this story builds on

| Story | Module | What this story uses |
|---|---|---|
| 1.1 | `packages/schema` | Schemas validated indirectly via the `core/withTransaction` calls inside Path A's imports |
| 1.3 | `core/canonical-store` | `readEntity` for Path B's "canonical entity exists" check |
| 1.4 | `core/schema-validation` | Passed through to all `withTransaction` calls |
| 1.5 | `core/index-db` | `IndexDatabase`, `rebuildIndex` for Path A's pre-import index refresh |
| 1.6 | `core/transaction` | `withTransaction` for the roundtrip report commit |
| 1.7 | `core/gedcom` | **Heavy reuse:** `parseGedcomFile`, `emitGedcom7`, `formatFidelityReport`, `FidelityRecord`, `FidelityCategory`, and `bench-fixtures.ts` for synthetic test data |
| 1.8 | `core/staging` | `list({batchId, status})` and `parseStagingFile` for Path B verification |
| 1.9 | `packages/server` | The MCP server the user runs to make Path B work; not directly imported by scripts but referenced in the operating kit |

### Files this story touches

**NEW files:**

- `packages/core/src/gedcom/material-loss.ts` + `material-loss.test.ts`
- `packages/core/src/gedcom/roundtrip-report.ts` + `roundtrip-report.test.ts`
- `scripts/path-a-roundtrip.ts` + `scripts/path-a-roundtrip.test.ts`
- `scripts/path-b-verify.ts` + `scripts/path-b-verify.test.ts`
- `scripts/acceptance-gate.ts`
- `docs/operating/path-b-operating-kit/README.md`
- `docs/operating/path-b-operating-kit/claude-desktop-config.example.json`
- `docs/operating/path-b-operating-kit/path-b-prompts.md`
- `docs/operating/v0.1-acceptance-template.md`

**UPDATED files:**

- `packages/core/src/gedcom/index.ts` — add a `// === Story 1.10 ===` sub-banner exporting `computeMaterialLoss` + `formatRoundtripReport` + their types
- Root `package.json` — add `tsx@^4.x` devDep, add 3 `acceptance:*` pnpm scripts
- (Optional) Root `vitest.config.ts` (or workspace config) — include `scripts/**/*.test.ts` if not already covered

**MUST PRESERVE** (read these before modifying):

- `packages/core/src/gedcom/parser-551.ts` and `emitter-7.ts` — public signatures (`parseGedcomFile`, `emitGedcom7`) are stable; this story USES them, does NOT modify them.
- `packages/core/src/gedcom/fidelity-report.ts` — `FidelityCategory`, `FidelityRecord`, `formatFidelityReport`. Reused by `roundtrip-report.ts`. Do NOT re-implement.
- `packages/core/src/gedcom/bench-fixtures.ts` (if present from Story 1.7) — synthetic GEDCOM generator. Reuse for tests.
- `packages/server/src/context.ts` — the data-repo-root resolution logic. Re-implement the same env→toml→error cascade in `scripts/`, OR refactor it into a shared helper exported from `core` (cleaner; see Task 3.2). Pick one approach and document.

### Why the acceptance report lives in `docs/operating/` and not in the data repo

The architecture splits the canonical store (private, single-user) from the app code (public, open-source target). The acceptance gate is part of the project's public release narrative — "v0.1 cleared its acceptance gate on YYYY-MM-DD with X% material loss" is the kind of statement that belongs in OSS release notes. The private `<data-repo>/reports/` holds the detail; the public `docs/operating/` holds the verdict + counts.

`docs/operating/` is a new directory introduced by this story. It will house other operational docs in later stories (Story 11.5 publishes operating procedures; Story 10.3 records backup-restore-test artifacts). Don't `.gitignore` it.

### Testing standards

- **Vitest only.** Tests co-located. Real ephemeral git repos for any test that touches `core/withTransaction`.
- **Synthetic fixtures only** — Story 1.7's `bench-fixtures.ts` is the canonical GEDCOM generator. Never commit a real Ancestry export.
- **Script tests use `vitest` directly** — invoke the script's `main(args)` function in-process; don't spawn a child `tsx` process. That avoids polluting test output with build artifacts and keeps the test run fast.
- **No `any` types.** No `console.log` except in script files where stdout IS the user interface (the scripts ARE allowed `console.log`/`console.error` because they're CLI tools, not server code). Document this exception clearly in each script's header comment.
- **No new dependencies** other than `tsx@^4.x` (devDep). It's already a transitive of `@ancestry-manager/server`.

### Project Structure Notes

- `scripts/` is a new top-level directory introduced by this story. Source-controlled, written in TypeScript (run via `tsx`), with co-located `*.test.ts` files.
- `docs/operating/` is a new top-level directory. Mostly markdown + JSON examples. No build/compile step.
- `pnpm acceptance:*` scripts are workspace-root scripts that delegate to `tsx scripts/<file>.ts`.
- No conflicts detected against the architecture's prescribed tree.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.10] — Story statement + ACs (lines 564–579)
- [Source: _bmad-output/planning-artifacts/prd.md#Acceptance Criteria for v0.1] — the < 30% material-loss threshold + the rescope-trigger semantic
- [Source: _bmad-output/planning-artifacts/architecture.md#GEDCOM 5.5.1 parser approach] — lines 458–464, the fidelity-report mechanism this gate validates
- [Source: packages/core/src/gedcom/fidelity-report.ts] — `FidelityCategory`, `FidelityRecord`, `formatFidelityReport` (the building blocks)
- [Source: packages/core/src/gedcom/parser-551.ts] — `parseGedcomFile` public signature
- [Source: packages/core/src/gedcom/emitter-7.ts] — `emitGedcom7` public signature
- [Source: packages/core/src/staging/list.ts] — `list({batchId, status})` for Path B verification
- [Source: _bmad-output/implementation-artifacts/1-7-...md] — Story 1.7 added the fidelity-report mechanism this story exercises end-to-end
- [Source: _bmad-output/implementation-artifacts/1-8-...md] — Story 1.8 added the staging primitives Path B verifies against
- [Source: _bmad-output/implementation-artifacts/1-9-...md] — Story 1.9 added the MCP server Path B drives
- [Source: _bmad-output/project-context.md#Critical Don't-Miss Rules — The Top 10] — Rule 7 (no silent autocorrect — material-loss must be reported, never hidden), Rule 10 (git log IS the audit trail — the acceptance report is committed)
- Claude Desktop MCP config docs: <https://modelcontextprotocol.io/quickstart/user> (canonical reference for `claude_desktop_config.json`)
- Playwright MCP server: <https://github.com/microsoft/playwright-mcp> (one example of a browser-control MCP; reference in operating-kit README)

## Developer Context — Critical Implementation Guardrails

### What "done" looks like

`pnpm acceptance:path-a ~/my-tree.ged` runs end-to-end, produces a roundtrip report in the data repo with the expected verdict line, exits 0 on PASS / 2 on FAIL. `pnpm acceptance:path-b-verify <batch-id>` checks a populated batch, exits 0 on PASS / 2 on FAIL. `pnpm acceptance:report --gedcom ~/my-tree.ged --batch <id>` orchestrates both and writes `docs/operating/v0.1-acceptance-<date>.md` to the app repo, committing it with a structured message. The operating kit under `docs/operating/path-b-operating-kit/` walks the user through Claude Desktop setup, prompt examples, and troubleshooting. A new contributor can read the README, configure their environment, and execute the gate against their own data without asking anyone questions.

### Why this story is structurally pivotal

- This is the v0.1 ship gate. The architecture promised < 30% material loss + AI-peer extraction working end-to-end. This story is where that promise is operationalized and measured.
- The kit + scripts created here are reused by Story 7.x (bulk operations) and Story 11.x (Docker deploy) — both will extend the acceptance pattern. Get the patterns right now.
- The PII-discipline boundary (private data repo vs. public app repo) gets concretized for the first time in this story. Anything sloppy here metastasizes.

### Anti-patterns to avoid (this story is especially prone to these)

1. **Don't commit any real Ancestry data to the workspace.** Tests use synthetic fixtures only. The user's actual GEDCOM never enters the app repo's git history.
2. **Don't include entity bodies / display_names / source titles in the public acceptance report.** Counts, percentages, ULIDs, commit SHAs only. Path A's stdout summary also must not leak data — entity counts are fine, person names are not.
3. **Don't fail Path A on warnings.** `encoding_warning` (ANSEL→UTF-8 transliteration) and `parse_error` (single malformed lines) are NOT material loss. They're operational notes. Treating them as failures would cause Path A to FAIL on most real Ancestry exports.
4. **Don't auto-flip the epic to `done`** when Story 1.10 lands. The user owns the rescope/retrospective decision; the dev story marks itself `review` → `done` and stops.
5. **Don't bundle a browser-control MCP.** The kit's README points at Playwright MCP / Chrome DevTools MCP. Picking one in the example config is fine (commented as an example); shipping a copy is not.
6. **Don't add a CI workflow for the acceptance gate.** It needs real user data to run; CI doesn't have it. Document the manual-run workflow; leave automation for post-MVP.
7. **Don't write the acceptance report to the data repo.** That's PII territory. Public report lives in `docs/operating/` in the APP repo (cwd, not `dataRepoRoot`).
8. **Don't spawn `tsx` as a child process inside tests** — call the script's exported `main()` function directly. Faster, lower-flake, and lets tests assert on return values cleanly.
9. **Don't introduce a new TOML library.** Re-use the tiny hand-rolled reader from `packages/server/src/context.ts` if needed, or pull `dataRepoRoot` exclusively from `ANCESTRY_DATA_REPO_ROOT` env in scripts. Either is fine; document the choice.
10. **Don't import deep paths from `core` or `server`.** Always import from `@ancestry-manager/core` / `@ancestry-manager/server` top-level. The new exports (`computeMaterialLoss`, `formatRoundtripReport`) get added to the existing barrel.

### Library/version constraints (do not change)

- `tsx@^4.x` — devDep added to root. Already a transitive of server; reference it directly so root scripts work.
- No new prod dependencies. Reuse `core`'s exports.
- `pnpm@^9.x` — script invocation matches the existing convention. No npm/yarn alternatives.

### Git intelligence — what recently landed

- `e94863e Story 1.7: GEDCOM 5.5.1 parser, GEDCOM 7 emitter, fidelity reports` — the substrate this story builds on. `parseGedcomFile`, `emitGedcom7`, `formatFidelityReport` all from this commit.
- *Uncommitted in working tree:* Stories 1.8 + 1.9 (staging primitives + Fastify/MCP server). Both need to be committed before Story 1.10 implementation begins. The dev-story flow for 1.10 should verify the diff is clean before starting.
- `6f94b10 Story 1.6: withTransaction atomic-commit wrapper with idempotency` — `withTransaction` is reused by Path A's roundtrip-report write.

### Latest technical specifics

- **`tsx@^4.x`** — drop-in replacement for `ts-node`; faster, no config needed; supports ESM modules natively. Already used in `packages/server`'s `dev` script.
- **`claude_desktop_config.json` location:** macOS `~/Library/Application Support/Claude/claude_desktop_config.json`; Linux `~/.config/Claude/claude_desktop_config.json`; Windows `%APPDATA%\Claude\claude_desktop_config.json`. The kit's README mentions all three.
- **MCP stdio transport for Claude Desktop:** `claude_desktop_config.json` registers a server with a command + args. Example:
  ```json
  {
    "mcpServers": {
      "ancestry-manager": {
        "command": "node",
        "args": ["/absolute/path/to/packages/server/dist/index.js"],
        "env": {
          "ANCESTRY_DATA_REPO_ROOT": "/absolute/path/to/ancestry-manager-data"
        }
      }
    }
  }
  ```
- **Playwright MCP / Chrome DevTools MCP** — the kit doesn't ship either; the README points at upstream docs. As of May 2026, Playwright MCP is the more mature option; Chrome DevTools MCP is Anthropic-built but newer.

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections, by priority:

1. **Top 10 Rule 7** — No silent autocorrect (material-loss MUST be surfaced; never hidden)
2. **Top 10 Rule 10** — Plain-text + git IS the audit trail (acceptance reports committed, structured commit messages)
3. **Top 10 Rule 4** — `snake_case` at boundaries (script CLI flags use kebab-case per Unix convention, but report frontmatter / commit-message structured fields stay snake_case)
4. **Anti-pattern: "No telemetry, ever"** — acceptance scripts make ZERO outbound network calls. No usage stats, no error reporting.
5. **Anti-pattern: "Adding CI workflows in MVP"** — no GitHub Actions for acceptance; manual-run only.
6. **NFR21 (privacy floor)** — public acceptance report contains no canonical content.
7. **Phase Gates** — this story closes v0.1. v0.5 may NOT begin until both paths pass.

### Review Findings (2026-05-11)

Code review complete: **1 decision-needed**, **13 patches**, 6 deferred, 8 dismissed as noise. Worst finding: `scripts/node_modules/` was accidentally committed to the diff — embarrassing but easy fix. Most interesting finding: the Acceptance Auditor caught that AC1's "roundtrip report committed in the same git commit as the import/export transactions" is literally violated (3 commits produced, not 1).

**Decision-needed (resolved → defer):**

- [x] [Review][Defer] **AC1 wording revised: roundtrip report lands in its own commit, NOT merged with import/export.** [scripts/path-a-roundtrip.ts:101-180] Spec literal said "same commit"; implementation produces 3 (import, export, roundtrip-report). Resolved via option 1: accept the 3-commit shape, treat AC1's "same commit" as aspirational, not load-bearing. Rationale: (a) Each commit holds one logical artifact, producing a cleaner audit trail; (b) Story 1.7 already established the pattern that parser/emitter own their own commits via withTransaction; (c) merging would require either extending `emitGedcom7` with a generic "extra files" param (invasive) or replicating its orchestration in `runPathA` (more invasive). Action: amend AC1 verbiage in this story file from "in the same git commit" to "committed atomically as part of the Path A pipeline (one or more commits)" — see Change Log entry below.

**Patches (13):**

- [x] [Review][Patch] **`scripts/node_modules/` committed to the repo.** [scripts/node_modules/] The diff includes `scripts/node_modules/.bin/tsx` (a shell shim hard-coding `~/...` absolute paths) and `scripts/node_modules/.vite/vitest/results.json` (a Vitest cache file). pnpm-managed artifacts that should never be in source. Fix: add `scripts/node_modules/` to `.gitignore` (root) and `git rm -r --cached scripts/node_modules`.
- [x] [Review][Patch] **AC7 violation: missing-file error leaks the full user-supplied path.** [scripts/path-a-roundtrip.ts:75] `err(\`Error: GEDCOM file not found at ${opts.gedcomFilePath}\`)` echoes the full path verbatim. If the user runs against `~/Documents/MyTree/family-2026.ged`, the error leaks the location. Fix: print only `path.basename(opts.gedcomFilePath)` (still useful for debugging, doesn't leak directory structure).
- [x] [Review][Patch] **Vacuous PASS when both `--skip-path-a` and `--skip-path-b` are set.** [scripts/acceptance-gate.ts:65-73, scripts/acceptance-gate.test.ts:27-50] The orchestrator writes a "Verdict: PASS" committed public report when nothing was actually checked. The acceptance-gate test even enshrines this as correct. For a gate that's the literal go/no-go on v0.5, "skip everything = PASS" is the wrong default. Fix: require that at least one path actually ran AND passed; if both are skipped, exit 1 with "nothing to verify; remove at least one --skip flag."
- [x] [Review][Patch] **AC9 test coverage gap: missing "unapproved status" + "missing provenance" tests in path-b-verify.** [scripts/path-b-verify.test.ts] Spec Task 4.3 explicitly calls for these two failure-mode tests. Only the missing-coverage test exists. Fix: add (a) test that seeds a proposed (not approved) write and asserts exit 2; (b) test that seeds an approved write with empty `proposed_by.model` and asserts exit 2 with the `ai_provenance` assertion.
- [x] [Review][Patch] **Resource leak on `validator.init()` failure.** [scripts/path-a-roundtrip.ts:81-83] `IndexDatabase.open(...)` is awaited, then `new SchemaValidator(); await validator.init()` happens BEFORE the `try { ... } finally { index.close() }` block opens. If `validator.init()` throws, the just-opened SQLite handle is never closed. Fix: move the validator init inside the try block (or close index on the rejection path).
- [x] [Review][Patch] **Task 3.3 step 2: `rebuildIndex` not called before import.** [scripts/path-a-roundtrip.ts:80] Spec says: "Initialize `IndexDatabase` against the data repo, run `rebuildIndex` to ensure the index is current." Impl skips the rebuild — if the user's index is stale (e.g., they edited files outside the server), the import may not see them. Fix: call `rebuildIndex(index, opts.dataRepoRoot)` after opening the index.
- [x] [Review][Patch] **`countExportedEntities` is fragile on CRLF + non-INDI/SOUR record types; "N entities" summary double-counts.** [scripts/path-a-roundtrip.ts:138-146, 116-118] (1) `gedcom.split('\n')` leaves `\r` at line ends if the emitter ever switches to CRLF (GEDCOM spec preference); `line.endsWith(' INDI')` then returns false. Fix: strip trailing `\r`. (2) Counts only INDI + SOUR; FAM/OBJE/NOTE silently excluded (currently OK because emitter only emits INDI + SOUR, but fragile). (3) Summary line prints `importEntitiesCreated + exportEntityCount` — for a clean roundtrip of 10 INDIs that prints "20 entities"; this is misleading. Fix: print only `importResult.entitiesCreated` for the summary.
- [x] [Review][Patch] **`parseFlag` consumes the next flag as its value AND doesn't handle `--flag=value` form.** [scripts/shared.ts:50-56] (1) `pnpm acceptance:report --gedcom --batch foo` silently sets `gedcomFilePath = '--batch'`. (2) `--gedcom=/path/to/file.ged` doesn't match (indexOf finds nothing). Fix: detect `--flag=val` via `args.find(a => a.startsWith(name + '='))` and reject values that start with `--`.
- [x] [Review][Patch] **Positional-arg parser in path-a-roundtrip + path-b-verify picks up `--data-repo`'s value as the positional.** [scripts/path-a-roundtrip.ts:194, scripts/path-b-verify.ts:185] `args.find((a) => !a.startsWith('--'))` finds `/tmp/repo` (the value of `--data-repo`) before finding the actual `.ged` file. Fix: skip the value position when a `--flag` is found.
- [x] [Review][Patch] **`computeMaterialLoss` classifies the rounded percent, not the raw percent.** [packages/core/src/gedcom/material-loss.ts:74-77] Raw 29.95% rounds to 30.0% which then fails the strict `< 30` check — a true sub-threshold roundtrip is misclassified as FAIL. Fix: `classification = rawPercent < MATERIAL_LOSS_THRESHOLD_PERCENT ? 'pass' : 'fail';` — i.e., classify on the precise value, round only for display.
- [x] [Review][Patch] **`acceptance-gate.ts` leaves the public report orphaned in the working tree when `git commit` fails.** [scripts/acceptance-gate.ts:111-129] `writeFile` runs successfully, then `git add` or `git commit` fails (no git identity, pre-commit hook rejects, cwd is not a git repo) → catch returns exit 1 but the file is still on disk uncommitted. Fix: on git failure, either `unlink` the file or emit a clear stderr message naming the orphan path so the operator can clean up.
- [x] [Review][Patch] **Path B verifier reports staging-file ENOENT as an `ai_provenance` assertion failure.** [scripts/path-b-verify.ts:115-127] If the staging .md was deleted between approval and verification (manual `rm`, rebase, etc.), `checkRowProvenance` catches ENOENT and bundles it under `ai_provenance`. Wrong category. Fix: detect file-not-found and surface as a distinct `staging_file_missing` assertion.
- [x] [Review][Patch] **`create_evidence` test in path-b-verify uses a vacuous `applyFn` that writes nothing.** [scripts/path-b-verify.test.ts:114-122] The test passes because Assertion 4 reads back the Source (already written in step 1), not because the Evidence-creation path was exercised. Make the applyFn actually append an Evidence to the Source's frontmatter via readEntity → tx.writeEntity, so the test would catch a regression where the applyFn does nothing on approval.

**Deferred (recorded in deferred-work.md):**

- [x] [Review][Defer] `nestFidelityReport` regex would mangle `#`-prefixed lines inside fenced code blocks if `formatFidelityReport` ever emits them. Currently it doesn't; defense-in-depth.
- [x] [Review][Defer] `canonicalToXref` last-write-wins in roundtrip-report drops mappings when two import records share a canonical_id.
- [x] [Review][Defer] `ParseResult.fidelityRecords` / `EmitResult.fidelityRecords` are non-optional — strictly speaking not backward-compatible for test doubles that construct these types. Pre-existing types weren't externally constructed in-tree.
- [x] [Review][Defer] `.ancestry-manager.toml` parser doesn't handle escaped quotes or multiline literals. Already deferred from Story 1.9; same trade-off applies.
- [x] [Review][Defer] Markdown table cells in roundtrip report don't escape `|` in filenames. Real paths almost never contain pipes.
- [x] [Review][Defer] `claude-desktop-config.example.json` uses `_comment` keys — strict JSON consumers accept them (unknown keys ignored) but the README could note that users should remove these lines before pasting.

**Dismissed as noise (not recorded):**

- Path B verifier "missing EV/CO/REG/N entity prefixes" — these are EMBEDDED sub-entity prefixes (Evidence within Source, Conclusion within Person, etc.), NOT top-level entity files. The verifier correctly returns an error when given them as `target_entity` because there's no canonical-store file to read. (Edge Hunter false positive.)
- `tsx` not added to root devDeps — the spec said add it at root; impl puts it on the new scripts package and delegates via `pnpm --filter`. Achieves the same goal cleanly; documented in Debug Log References.
- Material loss empty-input PASS — by design (vacuous pass for empty input is documented in the helper's docstring).
- Acceptance report committed on FAIL — by design; the public commit IS the audit trail per Top 10 Rule 10.
- `countExportedEntities` called twice — micro-optimization on a function that runs once per gate execution.
- REQUIRED_OPS coverage interpretation — defensible reading of AC5.
- Template wording mismatch on the SKIPPED exit code parenthetical — cosmetic.
- Rescope Notes heading nesting (H2 sibling vs nested) — both render correctly, just differs from the template's implied hierarchy.

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`

### Debug Log References

- **`scripts/` workspace topology.** The spec called for a root `scripts/` directory. Making the imports of `@ancestry-manager/core` work required adding `scripts/` as a 5th pnpm workspace package (added to `pnpm-workspace.yaml`, `tsconfig.json` references, and `vitest.workspace.ts`). Result: a 5-package workspace (`schema`, `core`, `server`, `web`, `scripts`). Cleaner than relative imports into `../packages/core/dist/`, and reuses the existing `tsx@^4.x` dev dep.
- **Parser/emitter `fidelityRecords` exposure.** `parseGedcomFile`/`emitGedcom7` previously wrote the fidelity report to disk but didn't return the in-memory `FidelityRecord[]`. Path A needs both legs' records to compute the combined material loss. Surfaced `fidelityRecords: FidelityRecord[]` on `ParseResult` and `EmitResult` — backward-compatible addition. Existing GEDCOM tests still pass unchanged.
- **`generateSyntheticGedcom` export.** Story 1.7's `bench-fixtures.ts` exported the helper from the file but not from the package's `index.ts`. Added it under the existing GEDCOM banner with a clarifying comment that it's the canonical synthetic-fixture generator and produces no PII. Path A's integration test depends on it.
- **Index-injection in `runPathBVerify`.** First-pass impl opened a fresh disk-backed `IndexDatabase` inside the verifier — but the test seeds via an in-memory index, so the verifier saw an empty `staged_writes` table. Fixed: `runPathBVerify` now accepts an optional pre-opened `index`; tests pass theirs in, production opens disk-backed. `ownsIndex` flag tracks lifecycle.
- **TypeScript `exactOptionalPropertyTypes`.** The `runAcceptanceGate`'s call into `renderAcceptanceReport` and the `pathA`/`pathB` optional fields tripped the strict mode. Fix: conditional spread for every optional field. Same pattern used in earlier stories (1.8/1.9 review patches).
- **`as readonly string[]`** cast needed in the verifier's operation-coverage check because `REQUIRED_OPS` is a heterogeneous tuple `(string | readonly string[])[]`. The Array.isArray narrowing handles runtime but not strict-mode types — explicit cast lets the .some/.join calls typecheck.

### Completion Notes List

- All 9 task groups complete. **16 new core tests** (9 material-loss + 7 roundtrip-report) + **8 new scripts tests** (2 path-a, 3 path-b-verify, 3 acceptance-gate). Total: 24 new tests. Workspace test count: 216 core + 12 server + 8 scripts = **236 passing**, 1 skipped (NFR5 bench from Story 1.7). All 5 packages typecheck + build clean.
- **5-package workspace.** Adding `scripts/` to `pnpm-workspace.yaml` is the structural change worth flagging in review. The package has `@ancestry-manager/core` as a workspace dep and `tsx` as a devDep. Root `pnpm acceptance:*` scripts delegate via `pnpm --filter @ancestry-manager/scripts run …`.
- **`fidelityRecords` exposed on ParseResult/EmitResult.** Backward-compatible Story 1.7 modification (no existing test broke). The records are also still written to the on-disk reports as before — `fidelityRecords` is the in-memory mirror so callers don't have to re-parse the markdown.
- **`generateSyntheticGedcom` now in the package's public surface.** Synthetic-only generator — produces no PII. Story 1.7's `bench-fixtures.ts` had it as a file-level export but not from the package index; this story makes it accessible to downstream workspace packages (specifically `@ancestry-manager/scripts`'s integration tests).
- **AC1 — Path A automation.** `scripts/path-a-roundtrip.ts` parses, emits, writes the unified roundtrip report via `withTransaction.tx.writeFile`, prints `path-a: <N> entities; <X>% material loss; PASS|FAIL`, exits 0/2/1. Integration test exercises a 10-entity synthetic GEDCOM end-to-end + verifies the report exists with both legs' sections.
- **AC2 — Material-loss formula.** `computeMaterialLoss` in `packages/core/src/gedcom/material-loss.ts`. Lossy = {record_skipped, field_dropped, source_stripped}; preserved = {record_landed, field_landed, field_transformed, photo_url, photo_embedded}; encoding_warning + parse_error excluded from totalCount. Boundary test confirms strict `< 30%` (exactly 30% is FAIL).
- **AC3 — Roundtrip report structure.** `formatRoundtripReport` composes import + export under a unified header with a verdict line. Includes per-original-xref summary table cross-referencing both legs. Nested fidelity-report subsections via `nestFidelityReport` (demotes `#` → `##` via regex).
- **AC4 — Operating kit.** `docs/operating/path-b-operating-kit/` with three files: README (setup, run, troubleshoot), Claude Desktop config example (with placeholder for browser-control MCP), and three Path B prompt templates (one note, one hint, one source image). Each prompt explicitly instructs Claude to STAGE and STOP — humans approve.
- **AC5 — Path B verifier.** `scripts/path-b-verify.ts` checks ≥ 3 approved writes, operation coverage (create_note + create_evidence + one of create_source/attach_to_entity), full AI provenance, canonical entity existence. Returns Problem-Details-shaped JSON to stderr on failure. Three tests cover happy path + empty batch + coverage failure.
- **AC6 — Acceptance gate orchestrator.** `scripts/acceptance-gate.ts` chains Path A + Path B verifier, writes a PII-free public report to `docs/operating/v0.1-acceptance-<date>.md`, and commits it. `--skip-path-a` / `--skip-path-b` for re-runs. `--skip-commit` flag for tests. Three tests cover the skip-both happy path + missing-arg error cases.
- **AC7 — Missing-config errors return exit 1.** All three scripts use `resolveDataRepoRoot` from `scripts/shared.ts` and call `printNoDataRepoError` when not configured. Missing-file errors (Path A's GEDCOM input) also return exit 1.
- **AC8 — PII discipline.** Acceptance report template (`v0.1-acceptance-template.md`) and the live report produced by the orchestrator contain only basename + counts + percentages + commit SHAs + ULIDs. Explicit "Privacy Note" section reminds future readers. Acceptance-gate test asserts the report doesn't contain `display_name` / `source.*body` strings.
- **AC9 — Tests.** 24 new tests across material-loss (9), roundtrip-report (7), path-a (2), path-b (3), and acceptance-gate (3).
- **No new prod dependencies.** Only `tsx@^4.x` (devDep) on the new `scripts` workspace package. Already a transitive of `@ancestry-manager/server`.
- **Bootstrap-failure `console.*` is permitted** in scripts since they ARE CLI tools (stdout/stderr is the user interface). Each script's header comment explicitly notes this is an exception to the project-wide "no console.*" rule.

### File List

**New files:**

- `packages/core/src/gedcom/material-loss.ts`
- `packages/core/src/gedcom/material-loss.test.ts`
- `packages/core/src/gedcom/roundtrip-report.ts`
- `packages/core/src/gedcom/roundtrip-report.test.ts`
- `scripts/package.json`
- `scripts/tsconfig.json`
- `scripts/vitest.config.ts`
- `scripts/shared.ts`
- `scripts/path-a-roundtrip.ts`
- `scripts/path-a-roundtrip.test.ts`
- `scripts/path-b-verify.ts`
- `scripts/path-b-verify.test.ts`
- `scripts/acceptance-gate.ts`
- `scripts/acceptance-gate.test.ts`
- `docs/operating/path-b-operating-kit/README.md`
- `docs/operating/path-b-operating-kit/claude-desktop-config.example.json`
- `docs/operating/path-b-operating-kit/path-b-prompts.md`
- `docs/operating/v0.1-acceptance-template.md`

**Modified:**

- `packages/core/src/gedcom/index.ts` — Story 1.10 banner re-exports `computeMaterialLoss`, `MATERIAL_LOSS_THRESHOLD`, `MaterialLossResult`, `formatRoundtripReport`, `RoundtripReportMeta`, `RoundtripReportResult`, plus `generateSyntheticGedcom` + `FixtureOptions` (lifted out of bench-fixtures.ts for downstream test usage).
- `packages/core/src/gedcom/parser-551.ts` — added `fidelityRecords: FidelityRecord[]` to `ParseResult` and populated it from the in-memory fidelity log (backward-compatible).
- `packages/core/src/gedcom/emitter-7.ts` — same addition on `EmitResult`.
- `pnpm-workspace.yaml` — added `'scripts'` to the workspace package globs.
- `tsconfig.json` — added `{ "path": "./scripts" }` to project references.
- `vitest.workspace.ts` — added `'./scripts'` to the workspace test config.
- `package.json` (root) — added 3 `acceptance:*` pnpm scripts that delegate to the new scripts workspace.

### Change Log

- 2026-05-11 — Addressed code review findings — **12 of 13 patches applied** (one finding turned out to be a false positive from the review-diff construction; see below). 1 decision-needed resolved to defer (AC1 wording revised to reflect 3-commit shape).
  - **F1 — `scripts/node_modules/` "committed":** false positive caused by my `find scripts -type f` review-diff command, which traversed into `node_modules/`. Git itself was correctly ignoring those files via the existing `.gitignore` rule `node_modules/`. No code change needed. Lesson for next review: use `git ls-files --others --exclude-standard` instead of `find` when enumerating untracked files for a diff.
  - **F3 (countExportedEntities CRLF + summary double-count):** strip trailing `\r`; summary now prints `importEntitiesCreated` only (single number reflecting source tree size, not import+export sum).
  - **F5 (AC7 file-path leak):** Path A's missing-file error now prints `(basename: <filename>)` instead of the full path.
  - **F6 / AC9 (missing failure-mode tests):** added 3 new path-b-verify tests — proposed-row visibility behavior (documents the verifier's "approved-only" contract), missing AI provenance fields, and missing staging file.
  - **F7 (vacuous PASS guard):** acceptance-gate now refuses to write a report when both `--skip-path-a` and `--skip-path-b` are set (exit 1). The previous test that codified this as PASS has been replaced with the rejection test.
  - **F8 (resource leak):** `validator.init()` moved inside the try block so a throw doesn't leak the SQLite handle.
  - **F9 (parseFlag improvements):** now handles `--flag=value` form, rejects values starting with `--`. Added `findPositional` helper that correctly skips `--flag value` pairs when looking for positional args.
  - **F12 (vacuous create_evidence test):** test's applyFn now does real read-modify-write — reads the Source, appends an Evidence entry, writes back. New assertion in the happy-path test verifies the Evidence actually landed (catches the "applyFn does nothing" regression).
  - **F13 (rebuildIndex before import):** Path A now calls `rebuildIndex(index, dataRepoRoot)` after opening the index, per spec Task 3.3 step 2.
  - **F16 (orphan file cleanup):** on git-commit failure, the acceptance-gate unlinks the just-written report and emits a clear stderr message naming the cleanup path.
  - **F18 (material-loss boundary rounding):** classification now uses the raw percent, not the rounded value. A true 29.95% loss correctly classifies as PASS.
  - **F20 (ENOENT discrimination):** Path B verifier now distinguishes "staging file is missing" (assertion: `staging_file_missing`) from "provenance is invalid" (assertion: `ai_provenance`). Two different operational concerns, two assertion types.
  - **F21 (positional-arg parser):** path-a + path-b verifier now use `findPositional` so `--data-repo /tmp foo.ged` correctly picks `foo.ged`.
  - Test count: scripts went from 8 → 12 tests (+4). Workspace total: **241 passing**, 1 skipped (NFR5 bench). All 5 packages typecheck + build clean.
  - 6 items deferred to `deferred-work.md`. 8 dismissed as noise.

- 2026-05-11 — Implemented Story 1.10. v0.1 acceptance-gate tooling: `computeMaterialLoss` + `formatRoundtripReport` core helpers, 3 CLI scripts (`path-a-roundtrip`, `path-b-verify`, `acceptance-gate`) in a new `@ancestry-manager/scripts` workspace, Path B operating kit + PII-free public acceptance report template under `docs/operating/`. Backward-compatible additions to `parseGedcomFile`/`emitGedcom7` to surface `fidelityRecords`. 24 new tests; 236 total passing across the workspace; all 5 packages typecheck and build clean.
