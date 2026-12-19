# Story 20.1: Safe Retries for MCP Writes

Status: review

## Story

**As** an AI peer, **I want** a retried write recognised as a retry, **so that** a dropped connection never stages a duplicate. From connector feedback 2026-12-19 ("Safe retries for writes").

## Tasks / Subtasks

- [x] `_request_id` added to every registry write tool's published inputSchema (it was accepted but unpublished under `additionalProperties: false`, so strict clients dropped it)
- [x] `stage()` stores an optional request `fingerprint` (sha256 of operation + args with sorted keys) in the idempotency record
- [x] `stageOperation`: a replay is honoured only when the staged row exists for the same operation and the fingerprint matches; otherwise 409 "Request id reused"
- [x] Malformed `_request_id` → 400 (was silently replaced by a fresh id)
- [x] Server instructions: "Retries" paragraph (also names approval/rejection request ids)
- [x] Tests: `mcp-tools/connector-feedback.test.ts` (6)

## Dev Notes

- Records written before this story have no fingerprint; their replays fall back to the operation check.
- The fingerprint covers raw args, not the built payload, because payloads embed server-minted ids and timestamps.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### File List

- packages/core/src/staging/stage.ts
- packages/server/src/operations/execute.ts, mcp-tools/register.ts, mcp-text-format.ts
- packages/server/src/mcp-tools/connector-feedback.test.ts (new)
