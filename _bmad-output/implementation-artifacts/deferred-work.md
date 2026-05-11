# Deferred Work

Tracks items intentionally deferred from code reviews. Each entry has a one-line description and a pointer to the source review.

## Deferred from: code review of story 1-10-clear-v01-two-path-acceptance-gate (2026-05-11)

- **AC1 wording: roundtrip report in same git commit as import/export.** Spec said "same commit" but implementation produces 3 commits (import, export, roundtrip-report — each owning one logical artifact). Resolved via option 1: accept the 3-commit shape and amend AC1's literal wording. Rationale: cleaner audit-trail granularity, consistent with Story 1.7's pattern that parser/emitter own their own commits.
- **`nestFidelityReport` regex defense-in-depth.** Demotes every `^#` line, including hypothetical `#`-prefixed lines inside fenced code blocks. `formatFidelityReport` doesn't currently emit code blocks, but a future change could surprise this.
- **`canonicalToXref` last-write-wins.** When two import records share a canonical_id, the roundtrip-summary table may attribute the export status to only one of them. Minor presentation issue.
- **`ParseResult.fidelityRecords` / `EmitResult.fidelityRecords` are non-optional.** Strictly speaking not backward-compatible for test doubles that construct these types externally. No such doubles exist in-tree.
- **Markdown `|` escaping in roundtrip-report table cells.** Filenames containing `|` would break the table. Real-world Ancestry export paths almost never contain pipes.
- **`claude-desktop-config.example.json` uses `_comment` keys.** Strict JSON consumers accept them (unknown keys ignored) but the README could note users should remove these before pasting.

## Deferred from: code review of story 1-9-stand-up-fastify-server-with-minimum-mcp-tool-surface (2026-05-11)

- **`human_reasoning` accepts whitespace-only strings** — minLength: 1 doesn't trim. UI input layer should sanitize.
- **Test `now()` ms counter overflows 999** — `server.integration.test.ts` deterministic clock produces invalid ISO 8601 after 1000 calls.
- **`error-handler` logs raw `err` object** — Pino serializes attached properties; risk if a route attaches body to thrown error.
- **TOML reader is cwd-relative and grammar-limited** — workaround via `ANCESTRY_DATA_REPO_ROOT` env var. Replace with `@iarna/toml` when config grows.
- **Shutdown handler doesn't close `ctx.index` if `app.close()` or `mcp.close()` throws; no timeout** — process exit cleans FDs but SQLite WAL may need recovery on next start.
- **`approve_staged_write` without provenance has no explicit test** — implicit coverage via AC9 test.
- **`x-request-id` plugin warn-log emission on substitution not asserted** — behavior verified indirectly via fresh-ULID return.
- **`tools/list_changed` MCP notification not sent on registry mutation** — out of v0.1 scope.
- **`attach_to_entity.attachment_kind` has no escape for `]]` / newlines in body append** — low realistic risk; entity body is user-controlled.
- **`get_entity` POST with empty body triggers Fastify's FST_ERR_CTP_EMPTY_JSON_BODY** — Fastify-default 400 is loud; cosmetic.
- **`list_staged_writes?status=` (empty) produces empty-array filter** — SQL behavior is deterministic; guard in follow-up.
- **`approve_staged_write` on index/file desync returns wrong error category** — `validation` should be `conflict` or `internal`. Requires manual corruption to hit.
- **Invalid `LOG_LEVEL` env crashes bootstrap with opaque error** — validate against `pino.levels.values` keys in a follow-up.
- **`registerWriteRoute` "server misconfigured" message leaks to client as 500 detail** — only reachable via programmer-error in registry wiring.

## Deferred from: code review of story 1-8-implement-staging-area-for-ai-peer-writes (2026-05-11)

- **`withTransaction` SQLite-commits-before-git → orphan staged_writes row on git failure** *(originally decision-needed; resolved via option 3 — accept + document)* — On `gitCommit` failure, `gitResetHard` reverts the file but `staged_writes` (already committed in the SQLite transaction) keeps the row. A retry with the same `request_id` misses the `processed_requests` cache (because `recordProcessedRequest` only runs on success), and `ON CONFLICT DO UPDATE` silently UPSERTs with potentially different content. Architecturally inherited from `withTransaction` — entities have the same property. Fixing only the staging half is incoherent. **Action:** add an "Atomicity caveats" subsection to `architecture.md` documenting (a) the invariant SQLite-commits-before-git; (b) `rebuild()` as the recovery procedure; (c) the implication for retry semantics (same request_id + same args is safe; same request_id + different args is undefined behavior — callers should mint a fresh ULID on payload change).
- **`list()` cannot filter `target_entity IS NULL`** — Missing feature. Will be picked up by Story 7.3 (review-queue UI) when the filter requirements are nailed down.
- **`rebuild()` crashes on broken symlinks under `staging/`** — Low realistic risk for the single-user system. A try/catch around the per-batch `readdir` would gracefully skip them; defer until we see a real occurrence.
- **`stagingFilePath` can exceed Windows MAX_PATH** — MVP targets darwin/linux; Windows support is post-MVP. Will revisit when (if) Docker on Windows becomes a deliverable.
- **`list()` accepts arbitrary `status` strings** — Typos return silent 0 rows. Better enforced at the MCP tool boundary (Story 1.9) where Ajv can validate the enum from the JSON Schema, rather than re-doing the work in the data-access layer.
