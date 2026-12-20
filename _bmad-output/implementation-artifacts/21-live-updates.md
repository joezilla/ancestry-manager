# Epic 21 Stories 21.1–21.4: Live Updates

Status: review

## Story

**As** the user, **I want** the UI to show changes automatically as Claude (MCP) or API calls change the data. Requested 2026-12-20; plan approved (app writes only; refresh in place plus a notice for others' changes).

## Tasks / Subtasks

- [x] 21.1 core `transaction/commit-listeners.ts` (`onCommitted`, `notifyCommitted`); `withTransaction` notifies after commit (not failure/replay); `TransactionResult.changes`
- [x] 21.2 hub `ChangedEvent`; server `live-events.ts` attached in `buildApp` (detached on close); `update_staged_payload` notifies; `/api/events` alias
- [x] 21.3 web `live/LiveUpdatesProvider.tsx` (one stream, 250 ms coalescing, refetch active queries on reconnect, subscribe API), `live/live-invalidation.ts`; `api/sse.ts` handles `changed` + `onReconnect`; Review-queue hook shares the stream; review-count poll 60 s → 5 min fallback
- [x] 21.4 `live/LiveChangeNotice.tsx` in the shell; own-write detection in `api/client.ts` (request ids + 8 s window for server-side chunk ids)
- [x] Tests: core commit listeners (4), server live events (5, shared MCP harness moved to `mcp-tools/test-harness.ts`), stream replay test updated, web invalidation (4), provider (3), notice (5), sse (1)

## Dev Notes

- Single process (web + MCP HTTP + stdio) with a data-repo lockfile, so no cross-process bridge.
- Hand edits / git pulls are out of scope (no file watcher), per the user.
- Approvals commit as `human`; an MCP agent approving appears as "Changes … were applied".

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)
