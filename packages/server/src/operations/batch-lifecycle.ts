import {
  createBatch,
  finishBatch,
  flushBatchCommits,
  getBatch,
  isRepoBusyError,
  listBatches,
  withRepoWriteLock,
  newBatchId,
  type BatchRow,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import type { ProvenanceEnvelope } from '../provenance/validate.js';
import {
  busyProblem,
  ERROR_TYPES,
  notFoundProblem,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentityOpt } from '../auth/acting.js';

/**
 * Story 7.1 — `start_batch`, `end_batch`, `list_batches` operation executors.
 *
 * These are NOT staged writes. They are direct synchronous writes to the
 * index DB (mirroring `approve_staged_write` / `reject_staged_write`).
 * Coordination constructs, not canonical-store mutations.
 *
 * `start_batch` and `end_batch` REQUIRE AI provenance per Top-10 Rule 2.
 * `list_batches` is a read tool — no provenance.
 *
 * All three are registered as both HTTP routes and MCP tools. The 3-tool
 * addition moves the MCP surface from 18 → 21.
 */

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const DESCRIPTION_MAX_LENGTH = 500;
const LIST_LIMIT_MAX = 500;
const LIST_LIMIT_DEFAULT = 50;

// ── start_batch ───────────────────────────────────────────────────────

export interface StartBatchArgs {
  description?: string;
}

export interface StartBatchResult {
  batch_id: string;
  started_at: string;
  description: string | null;
}

export function parseStartBatchArgs(
  input: unknown,
  requestId: string,
): StartBatchArgs | ProblemDetails {
  if (input === undefined || input === null) {
    return {};
  }
  if (typeof input !== 'object') {
    return validationProblem(requestId, 'start_batch: args must be an object');
  }
  const v = input as Record<string, unknown>;
  if (v.description !== undefined) {
    if (typeof v.description !== 'string') {
      return validationProblem(requestId, 'start_batch: description must be a string');
    }
    if (v.description.length > DESCRIPTION_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `start_batch: description exceeds maximum length of ${DESCRIPTION_MAX_LENGTH} characters`,
      );
    }
    return { description: v.description };
  }
  return {};
}

export function executeStartBatch(
  ctx: ServerContext,
  args: StartBatchArgs,
  provenance: ProvenanceEnvelope,
): StartBatchResult {
  const batch_id = newBatchId();
  const started_at = ctx.now();
  const started_by_agent = `${provenance.model}@${provenance.version}/${provenance.prompt_template_id}`;
  const description = args.description ?? null;
  createBatch(ctx.index, {
    batch_id,
    description,
    started_by_agent,
    started_at,
  });
  ctx.eventHub.publish({
    type: 'batch_started',
    batch_id,
    started_at,
    started_by_agent,
    description,
  });
  ctx.logger.info(
    { msg: 'batch_started', batch_id, started_by_agent },
    'batch_started',
  );
  return { batch_id, started_at, description };
}

// ── end_batch ─────────────────────────────────────────────────────────

export interface EndBatchArgs {
  batch_id: string;
}

export interface EndBatchResult {
  batch_id: string;
  finished_at: string;
  total_writes: number;
}

export function parseEndBatchArgs(
  input: unknown,
  requestId: string,
): EndBatchArgs | ProblemDetails {
  if (!input || typeof input !== 'object') {
    return validationProblem(requestId, 'end_batch: args must be an object');
  }
  const v = input as Record<string, unknown>;
  if (typeof v.batch_id !== 'string' || !ULID_PATTERN.test(v.batch_id)) {
    return validationProblem(
      requestId,
      'end_batch: batch_id must be a 26-char Crockford-base32 ULID',
    );
  }
  return { batch_id: v.batch_id };
}

export function executeEndBatch(
  ctx: ServerContext,
  requestId: string,
  args: EndBatchArgs,
): Promise<EndBatchResult | ProblemDetails> {
  // Story 25.2 review: flush + drop the buffer + close the batch as one step
  // under the repo write lock, so a concurrent stage for this batch can't
  // append between the flush and the close (its file would be orphaned).
  return withRepoWriteLock(ctx.dataRepoRoot, 'end_batch', () => endBatchLocked(ctx, requestId, args));
}

async function endBatchLocked(
  ctx: ServerContext,
  requestId: string,
  args: EndBatchArgs,
): Promise<EndBatchResult | ProblemDetails> {
  const row = getBatch(ctx.index, args.batch_id);
  if (!row) {
    return notFoundProblem(requestId, `end_batch: batch not found: ${args.batch_id}`);
  }
  if (row.finished_at !== null) {
    return problem({
      type: ERROR_TYPES.conflict,
      title: 'Batch is already closed',
      status: 409,
      detail: `end_batch: batch ${args.batch_id} is already closed (finished_at=${row.finished_at})`,
      requestId,
    });
  }
  // Story 7.2: flush any pending chunked commits BEFORE closing the
  // batch. The flush must succeed atomically with the close — a partial
  // close (finished_at flipped, files still uncommitted) would orphan
  // staging files in a way that isn't easily recoverable via the
  // startup hook (which can't tell which files belong to which batch
  // after the row is marked closed). If the flush throws, surface 500
  // and leave the batch open for retry.
  try {
    const flushInfo = await flushBatchCommits(
      {
        dataRepoRoot: ctx.dataRepoRoot,
        buffer: ctx.batchCommitBuffer,
        ...actingIdentityOpt(ctx),
      },
      args.batch_id,
    );
    if (flushInfo) {
      ctx.logger.info(
        {
          msg: 'batch_chunk_flushed',
          batch_id: flushInfo.batch_id,
          chunk_index: flushInfo.chunk_index,
          chunk_size: flushInfo.chunk_size,
          commit_sha: flushInfo.commit_sha,
          request_ids: flushInfo.request_ids,
          trigger: 'end_batch',
        },
        'batch_chunk_flushed',
      );
    }
  } catch (err) {
    // Story 25.2 — waited too long for the write lock: tell the caller to
    // retry (busy), the batch stays open.
    if (isRepoBusyError(err)) return busyProblem(requestId, err.waitedMs);
    ctx.logger.error(
      { err, batch_id: args.batch_id },
      'end_batch: final flush failed; leaving batch open for retry',
    );
    return problem({
      type: ERROR_TYPES.internal,
      title: 'end_batch flush failed',
      status: 500,
      detail: `end_batch: final chunk flush failed for batch ${args.batch_id}: ${(err as Error).message}`,
      requestId,
    });
  }
  // Buffer drained — drop the per-batch chunk counter so a future
  // start_batch with the same id (unlikely with ULIDs but cheap to
  // clean) starts from chunk_index 1.
  ctx.batchCommitBuffer.removeBatch(args.batch_id);

  const finished_at = ctx.now();
  const flipped = finishBatch(ctx.index, args.batch_id, finished_at);
  if (!flipped) {
    // Concurrent close — re-read to confirm and surface as 409. Defensive;
    // shouldn't happen in single-user MVP but cheap to handle correctly.
    ctx.logger.warn(
      { batch_id: args.batch_id },
      'end_batch: finishBatch returned false despite open status (concurrent close?)',
    );
    return problem({
      type: ERROR_TYPES.conflict,
      title: 'Batch is already closed',
      status: 409,
      detail: `end_batch: batch ${args.batch_id} was closed concurrently`,
      requestId,
    });
  }
  // P2 review patch: re-fetch AFTER finishBatch so the returned
  // `total_writes` reflects ANY in-flight stages that landed between
  // the initial getBatch and finishBatch. (Combined with the P1 guard
  // on incrementBatchWriteCount that rejects post-close increments, the
  // re-fetched value is the authoritative final count.)
  const post = getBatch(ctx.index, args.batch_id);
  const finalTotalWrites = post?.total_writes ?? row.total_writes;
  ctx.eventHub.publish({
    type: 'batch_finished',
    batch_id: args.batch_id,
    finished_at,
    total_writes: finalTotalWrites,
  });
  ctx.logger.info(
    { msg: 'batch_finished', batch_id: args.batch_id, total_writes: finalTotalWrites },
    'batch_finished',
  );
  return {
    batch_id: args.batch_id,
    finished_at,
    total_writes: finalTotalWrites,
  };
}

// ── list_batches ──────────────────────────────────────────────────────

export interface ListBatchesArgsParsed {
  status: 'open' | 'closed' | 'all';
  limit: number;
  offset: number;
}

export interface ListBatchesResult {
  batches: BatchRow[];
  total: number;
}

export function parseListBatchesArgs(
  input: unknown,
  requestId: string,
): ListBatchesArgsParsed | ProblemDetails {
  // P8 review patch: reject non-object truthy primitives + arrays.
  // Previously a body of `42` or `"hello"` or `[1,2,3]` silently
  // resolved to the default page; inconsistent with parseStartBatchArgs
  // and parseEndBatchArgs which both reject non-objects up front.
  if (
    input !== undefined &&
    input !== null &&
    (typeof input !== 'object' || Array.isArray(input))
  ) {
    return validationProblem(requestId, 'list_batches: args must be an object');
  }
  const v = (input ?? {}) as Record<string, unknown>;
  let status: 'open' | 'closed' | 'all' = 'all';
  if (v.status !== undefined) {
    if (v.status !== 'open' && v.status !== 'closed' && v.status !== 'all') {
      return validationProblem(
        requestId,
        "list_batches: status must be one of 'open', 'closed', 'all'",
      );
    }
    status = v.status;
  }
  let limit = LIST_LIMIT_DEFAULT;
  if (v.limit !== undefined) {
    if (typeof v.limit !== 'number' || !Number.isInteger(v.limit) || v.limit < 1) {
      return validationProblem(
        requestId,
        'list_batches: limit must be a positive integer',
      );
    }
    if (v.limit > LIST_LIMIT_MAX) {
      return validationProblem(
        requestId,
        `list_batches: limit exceeds maximum of ${LIST_LIMIT_MAX}`,
      );
    }
    limit = v.limit;
  }
  let offset = 0;
  if (v.offset !== undefined) {
    if (typeof v.offset !== 'number' || !Number.isInteger(v.offset) || v.offset < 0) {
      return validationProblem(
        requestId,
        'list_batches: offset must be a non-negative integer',
      );
    }
    offset = v.offset;
  }
  return { status, limit, offset };
}

export function executeListBatches(
  ctx: ServerContext,
  args: ListBatchesArgsParsed,
): ListBatchesResult {
  const result = listBatches(ctx.index, args);
  return { batches: result.rows, total: result.total };
}
