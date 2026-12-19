# Story 20.3: Bulk Approve and Reject over MCP

Status: review

## Story

**As** an AI peer drafting a sub-tree with the user, **I want** to approve a whole batch in one call. From connector feedback 2026-12-19 ("Approving a whole batch in one call (this import took about 230 approvals)").

The user decided agents may approve, including whole batches, with no extra gate. This reverses Story 7.5 AC16 (bulk operations HTTP-only); the integration tests now assert the new surface (29 tools).

## Tasks / Subtasks

- [x] `bulk_approve_staged_writes` / `bulk_reject_staged_writes` MCP tools (`operations/bulk-mcp.ts`) wrapping the Story 13.6 bulk code; select by `batch_id` (all still-proposed writes, in proposal order, any size in 500-item runs) or `staged_request_ids` (≤500, with `bulk_request_id`)
- [x] Core `getProposedStagedWriteIdsByBatch()` (ordered by proposed_at, rowid)
- [x] **Bug fix — lost updates in bulk approve:** a chunk applies up to 50 writes in one transaction, but each op's `apply()` read its entity from disk, so several writes to the same person (notes, relations) kept only the last. New `transaction/pending-overlay.ts` (AsyncLocalStorage, scoped to the transaction callback) makes `readEntity()` see the transaction's queued writes and deletes. Affected the Review screen's bulk approve too.
- [x] **Bug fix — one bad write failed its whole chunk:** a failed chunk transaction (nothing written) now retries its writes one by one, so only the bad write fails
- [x] Server instructions: agents may approve; stage and approve people before the relations/notes/evidence that reference them
- [x] Tests: connector-feedback (+5, incl. same-person regression verified to fail without the fix), pending-overlay (3), server.integration updated

## Dev Notes

- Writes still can't reference records that only exist as proposals (stage-time checks read the canonical store), hence the two-batch guidance.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### File List

- packages/core/src/transaction/pending-overlay.ts (new), pending-overlay.test.ts (new), with-transaction.ts
- packages/core/src/canonical-store/read.ts
- packages/core/src/staging/bulk-approve.ts
- packages/core/src/index-db/staged-writes.ts, index-db/index.ts
- packages/server/src/operations/bulk-mcp.ts (new), mcp-tools/register.ts, mcp-text-format.ts
- packages/server/src/mcp-tools/connector-feedback.test.ts, server.integration.test.ts
