import type { Logger } from 'pino';
import { git, gitAdd, gitStatus, resyncStagedWriteRows, withRepoWriteLock, type IndexDatabase } from '@ancestry-manager/core';
import { identityConfigArgs } from '@ancestry-manager/core';

/**
 * Story 7.2 — startup-recovery for orphaned uncommitted staging files.
 *
 * When the chunked-commit path (Story 7.2) defers a git commit and the
 * server crashes (or is killed) before the flush fires, the staging
 * files exist on disk + are indexed in `staged_writes`, but they are NOT
 * git-committed. The working tree has uncommitted `staging/` files.
 *
 * This recovery hook runs once at server startup. It scans for
 * uncommitted `staging/` files and commits them in one rollup commit.
 * The commit message documents the recovery for forensics.
 *
 * Scope: ONLY files under `staging/`. Canonical-store writes (`people/`,
 * `sources/`, etc.) are committed atomically in `withTransaction` and
 * can't end up orphaned by the chunked-commit path. If any are dirty at
 * startup, that's a different problem the operator must resolve.
 */

export interface RecoveryResult {
  /** Number of uncommitted staging files committed. */
  uncommittedFiles: number;
  /** The recovery commit SHA, or `null` if no files needed committing. */
  recoveryCommit: string | null;
  /**
   * Story 26.9 review — committed staging files found deleted but not
   * committed (a decision interrupted between its index update and its
   * commit), restored from HEAD: the proposal is open again.
   */
  restoredFiles?: number;
}

export interface RecoveryOptions {
  dataRepoRoot: string;
  /** Story 26.9 review — when given, restored proposals' rows are resynced. */
  index?: IndexDatabase;
  logger: Logger;
  identity?: { name: string; email: string };
}

export function recoverOrphanStagingFiles(opts: RecoveryOptions): Promise<RecoveryResult> {
  // Story 25.2: startup recovery takes the repo write lock like every writer.
  return withRepoWriteLock(opts.dataRepoRoot, 'recovery', () => recoverLocked(opts));
}

async function recoverLocked(opts: RecoveryOptions): Promise<RecoveryResult> {
  // git status --porcelain returns lines like `?? staging/2026-05-13/req.md`
  // for untracked or `A  staging/...` / ` M staging/...` for staged/modified.
  // The wrapper `gitStatus()` returns parsed { status, path } entries
  // for the entire working tree; we filter to staging/.
  let dirty: Array<{ status: string; path: string }>;
  try {
    dirty = await gitStatus(opts.dataRepoRoot);
  } catch (err) {
    opts.logger.warn(
      { err },
      'staging_recovery: git status failed; skipping recovery scan',
    );
    return { uncommittedFiles: 0, recoveryCommit: null };
  }

  // Story 26.9 review: a decision deletes its staging file and commits the
  // deletion. A deletion still uncommitted at startup means the decision was
  // interrupted (crash between the index update and the commit): restore
  // the file from HEAD and resync its row, so the proposal is open again.
  const interrupted = dirty
    .filter((entry) => entry.path.startsWith('staging/') && entry.status.includes('D'))
    .map((entry) => entry.path);
  let restoredFiles = 0;
  if (interrupted.length > 0) {
    try {
      await git(opts.dataRepoRoot, ['checkout', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: interrupted.join('\0') });
      restoredFiles = interrupted.length;
      if (opts.index) await resyncStagedWriteRows(opts.index, opts.dataRepoRoot, interrupted);
      opts.logger.warn({ msg: 'staging_recovery_restored', restored_files: restoredFiles }, 'staging_recovery: interrupted decisions undone; proposals reopened');
    } catch (err) {
      opts.logger.error({ err, interrupted_files: interrupted.length }, 'staging_recovery: could not restore interrupted staging deletions');
    }
  }

  // P5 review patch: filter on status codes to only accept additions
  // and modifications under `staging/`. Reject `D` (deletion), `R`
  // (rename — the target side flows through the porcelain v1 stream
  // ambiguously). Accept `??` (untracked — the chunked-commit path's
  // typical state), `A ` (staged add), ` M` / `MM` (modified).
  const stagingFiles = dirty
    .filter((entry) => entry.path.startsWith('staging/'))
    .filter((entry) => {
      const s = entry.status;
      // Reject deletions, rename source/target, and any status with 'D' present.
      if (s.includes('D')) return false;
      if (s.includes('R')) return false;
      if (s.includes('C')) return false;
      // Accept the common chunked-commit orphan shapes.
      return s === '??' || s === 'A ' || s === ' M' || s === 'MM' || s === 'M ';
    })
    .map((entry) => entry.path);

  if (stagingFiles.length === 0) {
    return { uncommittedFiles: 0, recoveryCommit: null, ...(restoredFiles > 0 ? { restoredFiles } : {}) };
  }

  try {
    await gitAdd(opts.dataRepoRoot, stagingFiles);
    const message = `stage(recovery): ${stagingFiles.length} orphan file${stagingFiles.length === 1 ? '' : 's'} committed on startup\n\nfiles: ${stagingFiles.length}\nrecovery: server-startup`;
    // Startup: the configured identity, no token (27.4 review: shared helper).
    const args = [...identityConfigArgs(opts.identity), 'commit', '-m', message];
    args.push('--', ...stagingFiles);
    await git(opts.dataRepoRoot, args);
    // P6 review patch: trim trailing newline from rev-parse output.
    const sha = (await git(opts.dataRepoRoot, ['rev-parse', 'HEAD'])).trim();
    opts.logger.info(
      {
        msg: 'staging_recovery',
        uncommitted_files: stagingFiles.length,
        recovery_commit: sha,
      },
      'staging_recovery',
    );
    return { uncommittedFiles: stagingFiles.length, recoveryCommit: sha, ...(restoredFiles > 0 ? { restoredFiles } : {}) };
  } catch (err) {
    opts.logger.error(
      { err, uncommitted_files: stagingFiles.length },
      'staging_recovery: rollup commit failed; orphaned staging files remain uncommitted',
    );
    // On failure, report the actually-committed count (0) rather than
    // the attempted count, so callers checking `recoveryCommit !== null`
    // get an accurate picture.
    return { uncommittedFiles: 0, recoveryCommit: null };
  }
}
