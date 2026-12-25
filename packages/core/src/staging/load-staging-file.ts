import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';
import { parseStagingFile } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';

/**
 * Story 26.9 — the staged write is already decided. Its file was deleted by
 * the decision commit (or will be by the archive), so the terminal check
 * comes from the index row, before any disk read. Callers map this to the
 * same "already <status>; terminal" response as before.
 */
export class StagedWriteDecidedError extends Error {
  constructor(
    readonly requestId: string,
    readonly status: 'approved' | 'rejected',
  ) {
    super(`staging row is already ${status}; terminal`);
    this.name = 'StagedWriteDecidedError';
  }
}

/**
 * Locate, read, and parse an OPEN staging file by its `request_id`.
 * Throws `StagedWriteDecidedError` when the row is already decided.
 *
 * Looks up the `staged_writes` row first for a fast path to the file path.
 * Returns the parsed frontmatter, body, the relative path, and the index row
 * (so callers can re-use the cached metadata without a second query).
 *
 * Throws if the row is missing from the index (caller must validate the
 * staged write exists before approve/reject — this is a hard error, not a
 * silent skip).
 */
export async function loadStagingFile(
  index: IndexDatabase,
  dataRepoRoot: string,
  requestId: string,
): Promise<{
  frontmatter: StagedWriteFrontmatter;
  body: string;
  relativePath: string;
  rowOperation: string;
  rowTargetEntity: string | null;
  rowBatchId: string;
}> {
  const row = getStagedWriteRow(index, requestId);
  if (!row) {
    throw new Error(`no staged_writes row found for request_id ${requestId}`);
  }
  if (row.status !== 'proposed') throw new StagedWriteDecidedError(requestId, row.status);
  const absPath = path.join(dataRepoRoot, row.file_path);
  const raw = await readFile(absPath, 'utf8');
  const parsed = parseStagingFile(raw);
  return {
    frontmatter: parsed.frontmatter,
    body: parsed.body,
    relativePath: row.file_path,
    rowOperation: row.operation,
    rowTargetEntity: row.target_entity,
    rowBatchId: row.batch_id,
  };
}
