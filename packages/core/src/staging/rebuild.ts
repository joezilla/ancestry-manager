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
import { forEachDecidedFromHistory, NO_DECISION, readDecidedStagedWrite, STAGING_PATH, type CommitRange, type DecidedFromHistory } from './history.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';
import { git } from '../git/exec.js';
import { gitBlobId, type CommitChange } from '../git/index-head.js';

export interface RebuildResult {
  count: number;
  /** Staging files on disk that could not be loaded. */
  skipped: Array<{ path: string; message: string }>;
  /**
   * Staging deletions in history that give no decided row (a
   * manual `git rm`, an unreadable old file). Non-fatal.
   */
  historySkipped?: Array<{ path: string; message: string }>;
  /** Rows recovered from git history (decided proposals). */
  fromHistory?: number;
  /**
   * Decided rows recovered from an OLDER deletion because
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
 *   - Decided proposals from git history (their file was deleted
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
          // Reconstruct surety from the staging file's payload.
          surety: extractSuretyFromPayload(fm.payload),
        });
      } catch (err) {
        const e = err as Error;
        skipped.push({ path: relativePath, message: e.message });
        options.logger?.warn({ path: relativePath, message: e.message });
      }
    }
  }

  // Decided proposals from history. Any git error throws, before
  // SQLite is touched. Streamed: only the small row is kept per proposal,
  // never its payload (the 2026-12-30 OOM).
  const onDisk = new Set(rows.map((r) => r.request_id));
  let fromHistory = 0;
  const history = await forEachDecidedFromHistory(dataRepoRoot, (d) => {
    if (onDisk.has(d.frontmatter.request_id)) return;
    onDisk.add(d.frontmatter.request_id);
    fromHistory++;
    rows.push(decidedRow(d));
  });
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

/** The index row of a decided proposal read from history. */
function decidedRow(d: DecidedFromHistory): StagedWriteRow {
  const fm = d.frontmatter;
  return {
    request_id: fm.request_id,
    batch_id: fm.batch_id,
    status: fm.status,
    proposed_by_agent: proposedByAgentString(fm.proposed_by),
    proposed_at: fm.proposed_at,
    target_entity: fm.target_entity ?? null,
    operation: fm.operation,
    file_path: d.path,
    surety: extractSuretyFromPayload(fm.payload),
  };
}

export interface RangeRefreshResult {
  /** Rows written (open from disk, decided from history). */
  upserted: number;
  /** Open rows dropped: their file is gone and no decision was recorded anywhere. */
  deleted: number;
  /** Paths that could not be read or gave no row (repo-relative). */
  skipped: Array<{ path: string; message: string }>;
}

/**
 * The staged-write row a re-index takes from a staging file's text (the
 * range refresh and the index-head check share it), or why it can't.
 */
export function stagedRowFromText(raw: string, rel: string): { row: StagedWriteRow } | { error: string } {
  try {
    const fm = parseStagingFile(raw).frontmatter;
    const shapeErr = validateStagedWriteFrontmatter(fm);
    if (shapeErr) return { error: shapeErr };
    return {
      row: {
        request_id: fm.request_id,
        batch_id: fm.batch_id,
        status: fm.status,
        proposed_by_agent: proposedByAgentString(fm.proposed_by),
        proposed_at: fm.proposed_at,
        target_entity: fm.target_entity ?? null,
        operation: fm.operation,
        file_path: rel,
        surety: extractSuretyFromPayload(fm.payload),
      },
    };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

const ROW_KEYS = ['request_id', 'batch_id', 'status', 'proposed_by_agent', 'proposed_at', 'target_entity', 'operation', 'file_path', 'surety'] as const;

/**
 * For a commit of proposals staged earlier (a batch flush, proposals
 * committed before their decision): true when every change is a proposal
 * file whose committed blob is the file on disk and whose staged-write row
 * in `index` is exactly the row a re-index of that commit would write. Any
 * other path, a missing or different row, or a file changed since, answers
 * false and index-head stays for the next catch-up (I-13).
 */
export async function proposalsCoverCommit(index: IndexDatabase, dataRepoRoot: string, changes: readonly CommitChange[]): Promise<boolean> {
  for (const c of changes) {
    if (!STAGING_PATH.test(c.path) || c.status === 'D' || !/^100(644|755)$/.test(c.newMode)) return false;
    let raw: Buffer;
    try {
      raw = await readFile(path.join(dataRepoRoot, c.path));
    } catch {
      return false;
    }
    if (gitBlobId(raw, c.newBlob) !== c.newBlob) return false;
    const r = stagedRowFromText(raw.toString('utf8'), c.path);
    if ('error' in r) return false;
    const got = getStagedWriteRow(index, r.row.request_id) as Record<string, unknown> | undefined;
    if (!got) return false;
    for (const k of ROW_KEYS) if ((got[k] ?? null) !== (r.row[k] ?? null)) return false;
  }
  return true;
}

/**
 * Bring the `staged_writes` rows in line with the commits in `range` (a pull,
 * a merge, the startup catch-up) without a full rebuild, which re-reads every
 * decided proposal in history (tens of thousands on a real archive).
 *
 * Touched paths are the staging files in `changedPaths` (the net diff) plus
 * every staging file deleted by a commit in the range — the net diff misses
 * proposals created and decided inside the range. For each touched path:
 *   - a file on disk wins (an open proposal, or a reverted decision);
 *   - else the newest decision recorded in the range; when no commit in the
 *     range recorded one, the newest recorded anywhere in the path's history;
 *   - else the path gives no row: an open row for it is dropped, as a full
 *     rebuild would.
 * Any git error throws before SQLite is touched.
 */
export async function refreshStagedWritesForRange(
  index: IndexDatabase,
  dataRepoRoot: string,
  changedPaths: readonly string[],
  range: CommitRange,
): Promise<RangeRefreshResult> {
  const skipped: Array<{ path: string; message: string }> = [];
  const touched = new Set<string>();
  for (const rel of changedPaths) {
    const posix = rel.split(path.sep).join('/');
    if (STAGING_PATH.test(posix)) touched.add(posix);
  }
  const decided = new Map<string, StagedWriteRow>();
  const undecided = new Set<string>();
  const history = await forEachDecidedFromHistory(
    dataRepoRoot,
    (d) => {
      touched.add(d.path);
      decided.set(d.path, decidedRow(d));
    },
    { range },
  );
  for (const s of history.skipped) {
    if (!STAGING_PATH.test(s.path)) continue;
    touched.add(s.path);
    if (s.message === NO_DECISION) undecided.add(s.path);
    else skipped.push(s);
  }

  const upserts: StagedWriteRow[] = [];
  const drop: string[] = [];
  for (const rel of touched) {
    let raw: string | null = null;
    try {
      raw = await readFile(path.join(dataRepoRoot, rel), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (raw !== null) {
      const r = stagedRowFromText(raw, rel);
      if ('error' in r) skipped.push({ path: rel, message: r.error });
      else upserts.push(r.row);
      continue;
    }
    const row = decided.get(rel);
    if (row) {
      upserts.push(row);
      continue;
    }
    if (undecided.has(rel)) {
      // No decision in the range (a revert of a revert across the range
      // boundary): fall back to the path's whole history, like the rebuild.
      const older = await readDecidedStagedWrite(dataRepoRoot, rel).catch((err: Error) => {
        skipped.push({ path: rel, message: err.message });
        return null;
      });
      if (older) {
        upserts.push(decidedRow(older));
        continue;
      }
    }
    drop.push(path.basename(rel, '.md'));
  }

  let deleted = 0;
  index.transaction(() => {
    for (const row of upserts) upsertStagedWriteRow(index, row);
    for (const id of drop) {
      const existing = getStagedWriteRow(index, id);
      if (existing !== undefined && existing.status === 'proposed') {
        deleteStagedWriteRow(index, id);
        deleted++;
      }
    }
  });
  return { upserted: upserts.length, deleted, skipped };
}

/**
 * Resync only the given staging files' rows (repo-relative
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
      // A staging file that no longer exists drops its
      // row (as a full rebuild would), so no zombie row points at nothing.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        missingRequestIds.push(path.basename(relativePath, '.md'));
        missingPaths.push(relativePath);
      }
    }
  }
  // A missing file that is still committed at HEAD is an
  // open proposal whose working copy is gone (a failed rollback, a crash
  // mid-decision): keep its row; startup recovery restores the file.
  const atHead = await pathsAtHead(dataRepoRoot, missingPaths);
  const missingIds = missingRequestIds.filter((_, i) => !atHead.has(missingPaths[i]!));
  index.transaction(() => {
    for (const row of rows) upsertStagedWriteRow(index, row);
    for (const id of missingIds) {
      // A decided proposal's file is gone by design (its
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
