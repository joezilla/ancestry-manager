import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { git } from '../git/exec.js';
import { gitAdd, gitCommit } from '../git/commit.js';
import { newRequestId } from '../ids/index.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { mapLimit } from '../util/map-limit.js';
import { removeEmptyBatchFolders } from './decide-helpers.js';
import { parseStagingFile, validateStagedWriteFrontmatter } from './serialize.js';
import { STAGING_PATH, repoHasCommits } from './history.js';
import type { CommitIdentity } from '../git/identity.js';

export interface ArchiveDecidedOptions {
  dataRepoRoot: string;
  identity?: CommitIdentity;
  /** Count only; change nothing. */
  dryRun?: boolean;
}

export interface ArchiveDecidedResult {
  /** Decided files removed from `staging/` (or that would be, in a dry run). */
  archived: number;
  /** Open (proposed) files kept. */
  kept_open: number;
  /** Files that could not be read or parsed: kept, never deleted. */
  skipped: Array<{ path: string; message: string }>;
  /** The archive commit; absent in a dry run or when nothing was archived. */
  commit_sha?: string;
}

/**
 * Story 26.9 — the one-time archive (26.7 stage D): remove every decided
 * proposal from `staging/` in ONE commit. Their content stays in history and
 * an index rebuild recovers them (they are already terminal in the file, so
 * no decision trailers are needed). Index rows are not touched: their status
 * is already terminal and their `file_path` stays the historical path.
 *
 * Refuses when `staging/` has uncommitted changes (the files read from disk
 * must be the ones at HEAD).
 */
export function archiveDecidedStagingFiles(opts: ArchiveDecidedOptions): Promise<ArchiveDecidedResult> {
  return withRepoWriteLock(opts.dataRepoRoot, 'archive', () => archiveLocked(opts));
}

async function archiveLocked(opts: ArchiveDecidedOptions): Promise<ArchiveDecidedResult> {
  const root = opts.dataRepoRoot;
  // Story 26.9 review: HEAD first. An unborn HEAD means nothing to archive;
  // any other git failure throws (never read as "nothing to archive").
  const hasCommits = await repoHasCommits(root);
  const dirty = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', 'staging/']);
  if (dirty.length > 0) {
    const n = dirty.split('\0').filter(Boolean).length;
    throw new Error(`staging archive: staging/ has ${n} uncommitted change(s); commit or end open batches first`);
  }
  const tracked = hasCommits
    ? (await git(root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', 'staging/'])).split('\0').filter(Boolean)
    : [];
  const decided: string[] = [];
  const skipped: Array<{ path: string; message: string }> = [];
  let keptOpen = 0;
  await mapLimit(tracked, 32, async (rel) => {
    if (!rel.endsWith('.md')) return;
    // Story 26.9 review: only paths the history reader reads back are
    // archived; anything else is kept and reported.
    if (!STAGING_PATH.test(rel)) {
      skipped.push({ path: rel, message: 'not a staging/<batch>/<request_id>.md path; kept' });
      return;
    }
    try {
      const parsed = parseStagingFile(await readFile(path.join(root, rel), 'utf8'));
      const err = validateStagedWriteFrontmatter(parsed.frontmatter);
      if (err) {
        skipped.push({ path: rel, message: err });
        return;
      }
      if (parsed.frontmatter.status === 'approved' || parsed.frontmatter.status === 'rejected') decided.push(rel);
      else keptOpen++;
    } catch (e) {
      skipped.push({ path: rel, message: (e as Error).message });
    }
  });
  decided.sort();
  skipped.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const result: ArchiveDecidedResult = { archived: decided.length, kept_open: keptOpen, skipped };
  if (opts.dryRun || decided.length === 0) return result;

  const headBefore = await git(root, ['rev-parse', 'HEAD']);
  await mapLimit(decided, 32, (rel) => rm(path.join(root, rel), { force: true }));
  try {
    await gitAdd(root, decided);
    result.commit_sha = await gitCommit(
      root,
      {
        operation: 'archive',
        scope: 'staging',
        summary: `${decided.length} decided proposal${decided.length === 1 ? '' : 's'} moved to history`,
        requestId: newRequestId(),
        provenance: { kind: 'human' },
        trailers: [['files', String(decided.length)]],
      },
      opts.identity,
      decided,
    );
  } catch (err) {
    // Put the files back exactly as they were at HEAD — unless the archive
    // commit landed and something after it failed.
    const headNow = await git(root, ['rev-parse', 'HEAD']).catch(() => headBefore);
    if (headNow !== headBefore) {
      throw new Error(`staging archive: the archive commit ${headNow.slice(0, 12)} was made, then failed: ${(err as Error).message}`, { cause: err });
    }
    await git(root, ['checkout', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: decided.join('\0') }).catch(() => undefined);
    throw err;
  }
  await removeEmptyBatchFolders(root, decided);
  return result;
}
