import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';
import { parseStagingFile } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';

/**
 * Locate, read, and parse a staging file by its `request_id`.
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
