import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from '../index-db/database.js';
import {
  clearStagedWrites,
  deleteStagedWriteRow,
  upsertStagedWriteRow,
  type StagedWriteRow,
} from '../index-db/staged-writes.js';
import { parseStagingFile, validateStagedWriteFrontmatter } from './serialize.js';
import { proposedByAgentString } from './types.js';
import { extractSuretyFromPayload } from './stage.js';
import { decidedFromHistory } from './history.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';
import { git } from '../git/exec.js';

export interface RebuildResult {
  count: number;
  /** Staging files on disk that could not be loaded. */
  skipped: Array<{ path: string; message: string }>;
  /**
   * Story 26.9 — staging deletions in history that give no decided row (a
   * manual `git rm`, an unreadable old file). Non-fatal.
   */
  historySkipped?: Array<{ path: string; message: string }>;
  /** Story 26.9 — rows recovered from git history (decided proposals). */
  fromHistory?: number;
  /**
   * Story 26.9 review — decided rows recovered from an OLDER deletion because
   * the newest one recorded no decision (a revert of a revert). Non-fatal.
   */
  historyWarnings?: Array<{ path: string; message: string }>;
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
 * Rebuild the `staged_writes` SQLite table. Truncates the table first and
 * re-inserts one row per proposal:
 *   - open proposals (and any decided file not yet archived) from the
 *     markdown files under `staging/`;
 *   - Story 26.9: decided proposals from git history (their file was deleted
 *     by the decision commit). A file on disk wins over history for its
 *     request_id (a reverted decision reopens the proposal).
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

  // Story 26.9: decided proposals from history. Any git error throws, before
  // SQLite is touched.
  const history = await decidedFromHistory(dataRepoRoot);
  const onDisk = new Set(rows.map((r) => r.request_id));
  let fromHistory = 0;
  for (const d of history.decided) {
    const fm = d.frontmatter;
    if (onDisk.has(fm.request_id)) continue;
    onDisk.add(fm.request_id);
    fromHistory++;
    rows.push({
      request_id: fm.request_id,
      batch_id: fm.batch_id,
      status: fm.status,
      proposed_by_agent: proposedByAgentString(fm.proposed_by),
      proposed_at: fm.proposed_at,
      target_entity: fm.target_entity ?? null,
      operation: fm.operation,
      file_path: d.path,
      surety: extractSuretyFromPayload(fm.payload),
    });
  }
  for (const s of history.skipped) options.logger?.warn(s);
  for (const w of history.warnings) options.logger?.warn(w);

  // Truncate + bulk insert in one SQLite transaction.
  index.transaction(() => {
    clearStagedWrites(index);
    for (const row of rows) {
      upsertStagedWriteRow(index, row);
    }
  });

  return { count: rows.length, skipped, historySkipped: history.skipped, fromHistory, historyWarnings: history.warnings };
}

/**
 * Story 25.2 — resync only the given staging files' rows (repo-relative
 * paths) from disk. Recovery paths use this instead of a full `rebuild`:
 * on the real data repo a full rebuild reads ~36k staging files one await at
 * a time, and under concurrent request load that took minutes — the cause of
 * the bulk approval that "never returned" in the 25.1 baseline (S2).
 * Missing or unparseable files are reported in `skipped`; their rows are left
 * as they are.
 */
export async function resyncStagedWriteRows(
  index: IndexDatabase,
  dataRepoRoot: string,
  relativePaths: readonly string[],
): Promise<RebuildResult> {
  const rows: StagedWriteRow[] = [];
  const skipped: Array<{ path: string; message: string }> = [];
  const missingRequestIds: string[] = [];
  const missingPaths: string[] = [];
  for (const relativePath of new Set(relativePaths)) {
    try {
      const raw = await readFile(path.join(dataRepoRoot, relativePath), 'utf8');
      const fm = parseStagingFile(raw).frontmatter;
      const shapeErr = validateStagedWriteFrontmatter(fm);
      if (shapeErr) {
        skipped.push({ path: relativePath, message: shapeErr });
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
        surety: extractSuretyFromPayload(fm.payload),
      });
    } catch (err) {
      skipped.push({ path: relativePath, message: (err as Error).message });
      // Story 25.2 review: a staging file that no longer exists drops its
      // row (as a full rebuild would), so no zombie row points at nothing.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        missingRequestIds.push(path.basename(relativePath, '.md'));
        missingPaths.push(relativePath);
      }
    }
  }
  // Story 26.9 review: a missing file that is still committed at HEAD is an
  // open proposal whose working copy is gone (a failed rollback, a crash
  // mid-decision): keep its row; startup recovery restores the file.
  const atHead = await pathsAtHead(dataRepoRoot, missingPaths);
  const missingIds = missingRequestIds.filter((_, i) => !atHead.has(missingPaths[i]!));
  index.transaction(() => {
    for (const row of rows) upsertStagedWriteRow(index, row);
    for (const id of missingIds) {
      // Story 26.9: a decided proposal's file is gone by design (its
      // decision commit deleted it); only an open row loses its row.
      const existing = getStagedWriteRow(index, id);
      if (existing === undefined || existing.status === 'proposed') deleteStagedWriteRow(index, id);
    }
  });
  return { count: rows.length, skipped };
}

/**
 * Of `relPaths`, those committed at HEAD. On any git failure every path is
 * treated as committed, so a recovery never drops a row it can't check.
 */
async function pathsAtHead(dataRepoRoot: string, relPaths: readonly string[]): Promise<Set<string>> {
  if (relPaths.length === 0) return new Set();
  try {
    const out = new Set<string>();
    for (let i = 0; i < relPaths.length; i += 100) {
      const slice = relPaths.slice(i, i + 100);
      const listed = await git(dataRepoRoot, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...slice]);
      for (const p of listed.split('\0')) if (p) out.add(p);
    }
    return out;
  } catch {
    return new Set(relPaths);
  }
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
