/**
 * Story 13.6 — staged-write lookup helpers for the upload → create_attachment
 * → attach_to_entity chain.
 *
 * `attach_to_entity.validateAsync` (Story 13.5) checks for an Attachment in
 * the canonical store. When the chain is being staged within a single
 * `_batch_id`, the Attachment does NOT yet exist in the canonical store at
 * propose time — it's a sibling staged `create_attachment` proposal.
 *
 * `findStagedAttachmentInBatch` answers: "is there a sibling
 * `create_attachment` staged write in `batchId` whose payload proposes
 * the given `attachmentId`?" Used to permit forward-references during
 * batch chaining.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import { getStagedWritesByBatchAndOperation } from '../index-db/staged-writes.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';

/**
 * Optional logger sink for find-staged diagnostics. Story 13.6 review P13
 * surfaces malformed-payload skips so an operator debugging a chained-batch
 * 404 has a forensic trail. Callers pass `ctx.logger` (or any Pino-like
 * `warn(obj, msg)` signature); omit for silent operation.
 */
export interface FindStagedLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

/**
 * Find a sibling `create_attachment` staged write in the same batch that
 * proposes the given `attachmentId`.
 *
 * Returns true iff:
 *   - a staged_writes row exists with batch_id = batchId AND operation = 'create_attachment'
 *   - its status is 'proposed' (rejected/approved siblings don't count)
 *   - the staged file's frontmatter `payload.attachment_id` matches `attachmentId`
 *
 * On any per-row read error (missing file, malformed YAML, malformed payload
 * shape), that row is skipped. With an optional `logger`, skips are surfaced
 * as `warn` log lines (Story 13.6 review P13) so an operator debugging a
 * chained-batch 404 has visibility into WHY no sibling was found.
 */
export async function findStagedAttachmentInBatch(
  dataRepoRoot: string,
  idx: IndexDatabase,
  batchId: string,
  attachmentId: string,
  logger?: FindStagedLogger,
): Promise<boolean> {
  return findStagedPayloadInBatch(
    dataRepoRoot,
    idx,
    batchId,
    'create_attachment',
    (payload) => payload['attachment_id'] === attachmentId,
    logger,
  );
}

/**
 * Story 20.5 — is there a still-proposed `attach_to_entity` in `batchId` that
 * binds `attachmentId` to `targetEntity`? Lets evidence and regions cite a
 * scan that is attached to their Source in the same batch.
 */
export async function findStagedAttachToEntityInBatch(
  dataRepoRoot: string,
  idx: IndexDatabase,
  batchId: string,
  targetEntity: string,
  attachmentId: string,
  logger?: FindStagedLogger,
): Promise<boolean> {
  return findStagedPayloadInBatch(
    dataRepoRoot,
    idx,
    batchId,
    'attach_to_entity',
    (payload) => payload['attachment_id'] === attachmentId && payload['target_entity'] === targetEntity,
    logger,
  );
}

/**
 * Generic form: does any still-proposed `operation` staged write in `batchId`
 * have a payload matching `predicate`? Unreadable rows are skipped (and
 * logged when a logger is given).
 */
export async function findStagedPayloadInBatch(
  dataRepoRoot: string,
  idx: IndexDatabase,
  batchId: string,
  operation: string,
  predicate: (payload: Record<string, unknown>) => boolean,
  logger?: FindStagedLogger,
): Promise<boolean> {
  // Story 13.6 review P8: push the proposed-status filter into SQL so we don't
  // pay for reads of approved/rejected rows.
  const candidates = getStagedWritesByBatchAndOperation(idx, batchId, operation, 'proposed');
  for (const row of candidates) {
    let raw: string;
    try {
      raw = await readFile(path.join(dataRepoRoot, row.file_path), 'utf8');
    } catch {
      logger?.warn(
        { batch_id: batchId, request_id: row.request_id, file_path: row.file_path },
        'find_staged_attachment_skipped: staged file missing on disk',
      );
      continue;
    }
    let parsed: ReturnType<typeof parseFrontmatter>;
    try {
      parsed = parseFrontmatter(raw);
    } catch {
      logger?.warn(
        { batch_id: batchId, request_id: row.request_id, file_path: row.file_path },
        'find_staged_attachment_skipped: malformed YAML frontmatter',
      );
      continue;
    }
    const payload = parsed.frontmatter['payload'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      logger?.warn(
        {
          batch_id: batchId,
          request_id: row.request_id,
          payload_type: Array.isArray(payload) ? 'array' : typeof payload,
        },
        'find_staged_attachment_skipped: payload shape mismatch (expected object)',
      );
      continue;
    }
    if (predicate(payload as Record<string, unknown>)) return true;
  }
  return false;
}
