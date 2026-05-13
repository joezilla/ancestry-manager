import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import {
  clearStagedWrites,
  upsertStagedWriteRow,
  type StagedWriteRow,
} from '../index-db/staged-writes.js';
import { parseStagingFile, validateStagedWriteFrontmatter } from './serialize.js';
import { proposedByAgentString } from './types.js';
import { extractSuretyFromPayload } from './stage.js';

export interface RebuildResult {
  count: number;
  skipped: Array<{ path: string; message: string }>;
}

export interface RebuildOptions {
  /**
   * Optional logger for skipped files. If absent, parse errors are silently
   * skipped (canonical store is the source of truth — a malformed staging
   * file is loud-but-not-fatal at the system level).
   */
  logger?: { warn: (entry: { path: string; message: string }) => void };
}

/**
 * Rebuild the `staged_writes` SQLite table from the markdown files under
 * `staging/`. Truncates the table first and re-inserts one row per parseable
 * file.
 *
 * Idempotent across re-runs. Used on startup (when the SQLite index has been
 * deleted or might be stale) and in tests.
 */
export async function rebuild(
  index: IndexDatabase,
  dataRepoRoot: string,
  options: RebuildOptions = {},
): Promise<RebuildResult> {
  const stagingRoot = path.join(dataRepoRoot, 'staging');
  const stagingExists = await directoryExists(stagingRoot);

  // Build the row set BEFORE touching SQLite, so a failure mid-walk leaves
  // the existing table intact.
  const rows: StagedWriteRow[] = [];
  const skipped: Array<{ path: string; message: string }> = [];

  if (stagingExists) {
    const files = await listStagingFiles(stagingRoot);
    for (const file of files) {
      const relativePath = path.relative(dataRepoRoot, file).split(path.sep).join('/');
      try {
        const raw = await readFile(file, 'utf8');
        const parsed = parseStagingFile(raw);
        const fm = parsed.frontmatter;
        // Defensive shape validation BEFORE pushing into the row set. A file
        // that parses structurally but is missing required columns would crash
        // the SQLite upsert with an opaque NOT NULL violation; route those into
        // `skipped` so the caller sees them in the result.
        const shapeErr = validateStagedWriteFrontmatter(fm);
        if (shapeErr) {
          skipped.push({ path: relativePath, message: shapeErr });
          options.logger?.warn({ path: relativePath, message: shapeErr });
          continue;
        }
        rows.push({
          request_id: fm.request_id,
          batch_id: fm.batch_id,
          status: fm.status,
          proposed_by_agent: proposedByAgentString(fm.proposed_by),
          proposed_at: fm.proposed_at,
          target_entity: fm.target_entity ?? null,
          operation: fm.operation,
          file_path: relativePath,
          // Story 7.3: reconstruct surety from the staging file's payload.
          surety: extractSuretyFromPayload(fm.payload),
        });
      } catch (err) {
        const e = err as Error;
        skipped.push({ path: relativePath, message: e.message });
        options.logger?.warn({ path: relativePath, message: e.message });
      }
    }
  }

  // Truncate + bulk insert in one SQLite transaction.
  index.transaction(() => {
    clearStagedWrites(index);
    for (const row of rows) {
      upsertStagedWriteRow(index, row);
    }
  });

  return { count: rows.length, skipped };
}

async function directoryExists(p: string): Promise<boolean> {
  try {
    const st = await stat(p);
    return st.isDirectory();
  } catch {
    return false;
  }
}

async function listStagingFiles(stagingRoot: string): Promise<string[]> {
  const out: string[] = [];
  const batches = await readdir(stagingRoot, { withFileTypes: true });
  for (const batch of batches) {
    if (!batch.isDirectory()) continue;
    const batchDir = path.join(stagingRoot, batch.name);
    const entries = await readdir(batchDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(path.join(batchDir, entry.name));
      }
    }
  }
  return out;
}
