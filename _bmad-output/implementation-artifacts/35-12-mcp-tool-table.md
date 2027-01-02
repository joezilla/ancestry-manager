# Story 35.12: MCP tool table

Status: review

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story, authorised by the owner; conservative choices recorded instead of stopping to ask). Built in the lane worktree ~/src/am-lane-a (branch lane/a = dev at be5e110, includes 35.9, 35.10, 35.19) while lanes B (35.13, web) and C (35.11 review fixes, core git) run in parallel. Source: epics.md Story 35.12; architecture-review-2027-01-01.md C-2 (and C-1, C-4, C-7 context); deferred-work.md (tool-count pin hygiene); stories 35.2–35.6, 35.10. Surveyed at be5e110. -->

## Story

As the maintainer of the MCP server,
I want `mcp-tools/register.ts` to be one tool table (each tool's published definition next to the code that runs it) plus one problem mapper shared with the HTTP error handler,
so that adding or changing a tool is one entry in one place, no tool can skip the gate, the branch lease or the branch-write policy, and thrown errors answer the same over both transports without two copies of the mapping.

## Scope

**In:** `packages/server/src/mcp-tools/` (register.ts split into a table, shared schema pieces and the handlers), a shared thrown-error → Problem mapper used by `plugins/error-handler.ts` (`sendBusyIfBusy`) and the MCP call handler, startup and test checks that every tool is in the table, `MCP_PERMISSIONS` and (non-reads) `MCP_WRITE_POLICY` exactly once, "Review 29.x / Story 29.x" archaeology in the moved code (C-4, only in the files this story rewrites).

**Out (recorded, not done here):** capabilities stay in `auth/permissions.ts` and the write policy in `auth/branch-write-policy.ts` (CLAUDE.md: routes and tools must be listed in permissions.ts; 35.3 made those tables the single source; duplicating the capability into the tool table would make two sources again — the table is joined to them by name and checked). Tool definitions that already live with their feature (`photos/mcp.ts`, `collections/mcp.ts`, `quality/mcp.ts`, `attachments/blob-mcp.ts`, `operations/todos.ts`, `operations/bulk-mcp.ts`, `mcp-tools/upload-attachment-tool.ts`) stay there; the table wraps them. The MCP server instructions text (`mcp-text-format.ts`) is unchanged. No new tool, route, capability, schema field, setting or dependency. `packages/web`, `packages/core/src/git` untouched. The `server.integration.test.ts` name pin stays (deliberate second pin; its title is made to not carry a count that drifts — deferred-work item).

## Evidence (verified against the code at be5e110)

- **register.ts is 1,113 lines doing three jobs (C-2, confirmed).** (1) JSON schemas: `READ_TOOL_DEFS`, `STAGING_TOOL_DEFS`, `LIFECYCLE_TOOL_DEFS`, `EXPORT_TOOL_DEFS`, 14 inline branch/snapshot defs inside `registerAllTools`, `PROVENANCE_SCHEMA`, `REQUEST_ID_SCHEMA`, `BRANCH_ARG_SCHEMA`, `buildWriteInputSchema`; (2) per-call policy: `_request_id` check, `mcpToolGate`, the branch-argument rules for `create_snapshot` / `open_branch` / `discard_branch` / `merge_branch` / `update_branch_from_main` / `request_branch_review` (hard-coded `name === …` chains), `MAIN_ONLY_TOOLS` (a separate hand-kept set), `acquireBranch`, `decideRefWrite`; (3) `dispatchTool`, a ~180-line `switch` + `if` chain, and a catch that maps `isRepoBusyError`, `BlobUnavailableError`, `BlobNotFoundError`, `BlobIntegrityError`, `AttachmentContentError`, `RequestIdReusedError` — the same six cases, same problem builders, same log messages as `plugins/error-handler.ts` `sendBusyIfBusy`.
- **Four hand-kept lists must agree by name:** the `tools` array order, `MCP_PERMISSIONS` (permissions.ts), `MCP_WRITE_POLICY` (branch-write-policy.ts), `MAIN_ONLY_TOOLS`. Today: startup asserts each listed tool that isn't a read has a policy entry of the right scope (35.3); `permissions.test.ts` checks permissions ⇔ tools/list; `branch-write-policy.test.ts` checks policy ⇔ permissions and scope ⇔ `MAIN_ONLY_TOOLS`. A tool in `MCP_PERMISSIONS` but missing from the dispatch chain answers `unknown MCP tool` at call time only.
- **71 tools** (`tools/list` as local). Order: read defs, registry writes (registry order), staging, bulk, upload, to-dos, quality, blob, photo reads, collection reads, `get_attachment_translation`, lifecycle, export, then the 14 branch/snapshot tools. Every schema gets `branch` appended (copies).
- **Importers of register.ts exports:** `mcp.ts` (`registerAllTools`), `auth/permissions.test.ts` (`mcpToolGate`, `principalFromAuthInfo`), `auth/branch-write-policy.test.ts` and `routes/snapshots.test.ts` (`MAIN_ONLY_TOOLS`, `mcpToolGate`). Keep these exports (names and behaviour).

## Acceptance Criteria

1. **Tool table (C-2).** One ordered table of entries `{ def: { name, description, inputSchema }, run(call), mainOnly?, branch? }`, where `branch` declares the per-tool branch-argument rule (fill `at` / `name` from the branch the call is on; refuse a foreign `branch` always or unless it names the branch in `name`) instead of `name === …` chains. Registry operations become generated entries. The call handler looks the tool up in the table and runs it; the ~180-line dispatch chain is gone. `MAIN_ONLY_TOOLS` is derived from the table (still exported from register.ts).
2. **Shared problem mapper.** One function maps a thrown busy / blob-unavailable / blob-missing / blob-integrity / attachment-content / request-id-reused error to its Problem (and logs it at today's level and message); `sendBusyIfBusy` and the MCP catch both use it. HTTP answers, headers (Retry-After), log lines and the 35.6 once-only logging (`markLogged`) unchanged.
3. **Identical surface.** The full `tools/list` output (names, order, descriptions, input schemas incl. `branch`) is byte-identical to the snapshot taken before the change (`mcp-tools/__snapshots__/tools-list.json`, captured at be5e110 before any edit); the per-principal filtering, the 35.2 token rule (`runAsTokenWrite`), the 35.3 policy decisions, the 35.4 replay/ledger answers, the 35.6 redaction, tool-call answers and error answers unchanged — proven by the existing suites, unchanged.
4. **Exactly once, checked.** A table-driven test: every tool appears exactly once in the table, once in `MCP_PERMISSIONS` (no extra keys), and — when its capability isn't a read — once in `MCP_WRITE_POLICY` (no extra keys), with `mainOnly` ⇔ policy scope is not `ref`. Startup also refuses a duplicate name in the table and a table tool with no capability (in addition to the 35.3 policy check).
5. **Smaller and cleaner.** register.ts keeps only the handlers (list, call, gate, principal parsing, answer formatting); story/review archaeology in the rewritten code is replaced by the *why*. Report lines removed/added.
6. **Verification.** `pnpm -s build`, `pnpm -s typecheck` (exit 0), `pnpm lint` (0 errors), full Vitest, full Playwright on `E2E_PORT=3996`.

## Tasks / Subtasks

- [x] T1 Snapshot first (AC3): `mcp-tools/tool-table.test.ts` pins `tools/list` to `__snapshots__/tools-list.json` before any code change.
- [x] T2 `mcp-tools/schemas.ts`: `PROVENANCE_SCHEMA`, `REQUEST_ID_SCHEMA`, `BRANCH_ARG_SCHEMA`, `BATCH_ID_SCHEMA`, `buildWriteInputSchema` (same objects, same property order).
- [x] T3 `mcp-tools/tool-table.ts`: `ToolEntry`, `ToolCall`, the static entries (definitions moved verbatim, each with its `run`), `registryEntries(registry)`, `buildToolTable(registry)` in today's order, `MAIN_ONLY_TOOLS`, the helpers `withProvenance` / `withToolLedger` / `omitMcpExtensions`. Branch tools may go to `mcp-tools/branch-tools.ts` if the file is too long.
- [x] T4 `problem-mapper.ts` (server/src): `thrownProblem(err, requestId, log, fields)`; `sendBusyIfBusy` and the MCP catch use it.
- [x] T5 register.ts: handlers over the table; branch-argument rules from `entry.branch`; startup checks (duplicate, capability, policy).
- [x] T6 Tests (AC4): exactly-once table check; keep every existing test green unchanged (the integration title drops its literal count, assertions unchanged).
- [x] T7 Verify (AC6); compare the snapshot with `/tmp/tools-list-before-35-12.json`.

## Dev Notes

- **Keep every answer.** Move code, don't rewrite it: each `run` is the former `case`/`if` body. Watch the subtle ones: `list_branches` boolean check; `start_batch` `DuplicateBatchError` → inline 409 body (not `problem()`; keep the exact shape incl. `instance`); `get_attachment_translation` not-found text; registry writes validate `_batch_id` with `validateBatchId` and strip MCP extensions before `stageOperation`; `withToolLedger` uses main's ledger; `merge_branch` / `update_branch_from_main` / `undo_merge` use `withProvenance` (core keeps their ledger).
- **Branch argument order** (today): `create_snapshot` fills `at` first; then the foreign-`branch` refusal (`open_branch`: always for a non-main branch, own message; `discard_branch`, `merge_branch`: unless it equals `name`; `update_branch_from_main`: unless it equals `name` or `name` is absent); then `request_branch_review` / `update_branch_from_main` fill `name`; main-only tools never lease a branch.
- **Order of checks in the call handler stays:** `_request_id` format → gate (403, logged warn) → branch rules + lease (BranchError → problem with `code`, logged if 5xx; anything else → internal) → ref write policy (`scope === 'ref'` and not a read) → run as principal inside `runAsTokenWrite`, in the branch context → answer / mapped error → release lease, perf span (`mcp.tool.<known name>|unknown`).
- **Mapper logging:** HTTP logs with `request.log` and no extra fields; MCP with `{ tool, request_id }`. The mapper takes the extra fields. Busy is `markLogged` (HTTP preSerialization relies on it; MCP's catch path never re-logs — harmless there, the symbol is not serialised).
- **Privacy:** invented names only in tests.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.12]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md#C-2, C-1, C-4]
- [Source: packages/server/src/mcp-tools/register.ts; auth/permissions.ts; auth/branch-write-policy.ts; plugins/error-handler.ts]
- [Source: CLAUDE.md "Routes and MCP tools must be listed in permissions.ts; tests pin the full MCP tool list"]
- [Source: _bmad-output/implementation-artifacts/35-10-one-direct-write-path-dead-code.md (previous story: behaviour-preserving refactor pattern, verify with existing suites unchanged)]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Snapshot `packages/server/src/mcp-tools/__snapshots__/tools-list.json` written at be5e110 before any source edit (71 tools); a copy kept at `/tmp/tools-list-before-35-12.json`. After the change `cmp` reports the two files identical, and the test runs with `CI=1` (no snapshot writing).
- One type error on the way (`exactOptionalPropertyTypes` on `BranchRule['foreign']`), fixed with `NonNullable<…>`.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- **Table shape.** `ToolEntry = { def: { name, description, inputSchema }, run(call: ToolCall), mainOnly?: true, branch?: { fill?: 'at' | 'name'; foreign?: { refuse: 'always' | 'unless-name'; detail } } }` (`mcp-tools/tool-entry.ts`). `buildToolTable(registry)` (`mcp-tools/tool-table.ts`) = read entries, generated registry entries, then staging, bulk, upload, to-dos, quality, blob, photo and collection reads, `get_attachment_translation`, lifecycle, export, and the 12 branch/snapshot entries (`mcp-tools/branch-tools.ts`) — the `tools/list` order of before. Definitions were moved verbatim; each group's runs sit next to it in a name-keyed map joined to the definitions (a definition without a run throws at load).
- **What it replaced.** The ~180-line `dispatchTool` switch/if chain; the hard-coded `name === 'create_snapshot' | 'open_branch' | …` branch-argument rules (now `entry.branch`); the hand-kept `MAIN_ONLY_TOOLS` set (now derived from `mainOnly`, still exported from register.ts); the in-function `tools` array; the six-case thrown-error mapping duplicated in register.ts and `sendBusyIfBusy` (now `problem-mapper.ts` `thrownProblem`, used by both; `requestIdReusedProblem` moved there and re-exported from error-handler.ts).
- **Capability and policy stay in their tables** (conservative choice, recorded in Scope): CLAUDE.md requires tools in permissions.ts, and 35.3 made MCP_PERMISSIONS / MCP_WRITE_POLICY the single sources. The table joins them by name: `assertToolTable` at startup refuses a duplicate name, a tool without a capability and (35.3 rule, unchanged) a non-read without a policy entry of the right scope; `tool-table.test.ts` checks every direction (table ⇔ MCP_PERMISSIONS, non-reads ⇔ MCP_WRITE_POLICY, `mainOnly` ⇔ non-`ref` scope, each exactly once, plus one `it.each` row per permission key).
- **Unchanged:** `tools/list` output (byte-identical snapshot), the order of checks in the call handler, the gate, lease, 35.3 policy call, `runAs` + `runAsTokenWrite` (35.2), the ledgers (35.4: `withToolLedger` and core's merge ledger moved verbatim), 35.6 redaction (`formatToolError`/`safeServerProblem`, `logServerError`), log messages and levels (the mapper takes the MCP's `{ tool, request_id }` fields), HTTP answers and Retry-After. No test assertions changed; only the `server.integration.test.ts` title lost its literal tool count (deferred-work item "hard-coded tool count in it() title").
- **Archaeology (C-4):** story/review tags removed from the moved and rewritten code, the *why* kept.
- **Lines:** register.ts 1,113 → 277. `git diff --stat` on tracked files: 86 insertions, 959 deletions (register.ts, error-handler.ts, integration title). New source: tool-table.ts 441, branch-tools.ts 301, tool-entry.ts 75, schemas.ts 62, problem-mapper.ts 64 (943); new test 101 lines + snapshot. Net source about +70 lines: the definitions (the bulk) moved, not shrunk; the dispatch chain, branch chains and the duplicate mapper are gone. The review's "roughly halve" estimate holds for register.ts, not for the total.

- **Verification (worktree, Node 24):** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing no-console warnings); Vitest `--maxWorkers=2` with CI=1: 483 files passed, 2 skipped; 4,609 tests passed, 39 skipped; Playwright `E2E_PORT=3996`: 192 passed, 4 skipped (3.8 min), no flakes this run.
- Correction to Evidence: the branch/snapshot group has 12 tools, not 14.

### Change Log

- 2027-01-01: Story 35.12 implemented: MCP tool table, shared problem mapper, tools/list snapshot and exactly-once checks. Status → review.

### File List

- packages/server/src/mcp-tools/register.ts (modified: handlers over the table, `assertToolTable`)
- packages/server/src/mcp-tools/tool-table.ts (new)
- packages/server/src/mcp-tools/branch-tools.ts (new)
- packages/server/src/mcp-tools/tool-entry.ts (new)
- packages/server/src/mcp-tools/schemas.ts (new)
- packages/server/src/problem-mapper.ts (new)
- packages/server/src/plugins/error-handler.ts (modified: `sendBusyIfBusy` uses the mapper)
- packages/server/src/mcp-tools/tool-table.test.ts (new)
- packages/server/src/mcp-tools/__snapshots__/tools-list.json (new)
- packages/server/src/server.integration.test.ts (modified: test title only)
