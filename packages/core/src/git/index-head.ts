import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from '../config/paths.js';
import { writeFileAtomic0600 } from '../config/app-settings.js';
import { STATE_DIR_GITIGNORE, type IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';

/**
 * `index-head`: the commit an index was last brought in line with. Start-up
 * catch-up and sync re-index `index-head..HEAD`; the app's own commits move it
 * forward (compare-and-set on the parent), so sync does not re-index what the
 * app already indexed (I-13).
 *
 * Invariant: index-head = X means the index reflects commit X. A commit C
 * moves index-head from P only when P is C's single parent and C's changes
 * were put into the index by the code that made C. Anything else leaves it
 * behind, and the next catch-up re-indexes from there.
 */

const INDEX_HEAD_FILE = 'index-head';

/**
 * Where an index keeps its `index-head`. Main uses the repo's state
 * folder; a branch worktree passes its own folder (never `stateDir(worktreeRoot)`,
 * which points inside the worktree or throws under `ANCESTRY_STATE_DIR`).
 */
export interface StateFolderOption {
  stateFolder?: string;
}

function headFolder(dataRepoRoot: string, opts: StateFolderOption): string {
  return opts.stateFolder ?? stateDir(dataRepoRoot);
}

/** The HEAD the index was last brought in line with (server mode), or null. */
export async function readIndexHead(dataRepoRoot: string, opts: StateFolderOption = {}): Promise<string | null> {
  try {
    const v = (await readFile(path.join(headFolder(dataRepoRoot, opts), INDEX_HEAD_FILE), 'utf8')).trim();
    return /^[0-9a-f]{40,64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function writeIndexHead(dataRepoRoot: string, sha: string, opts: StateFolderOption = {}): Promise<void> {
  const dir = headFolder(dataRepoRoot, opts);
  await mkdir(dir, { recursive: true });
  // The folder ignores itself (it may be the repo's own state folder, created here first).
  await writeFile(path.join(dir, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
  await writeFileAtomic0600(path.join(dir, INDEX_HEAD_FILE), `${sha}\n`);
}

/** Test helper: forget the recorded index HEAD. */
export async function clearIndexHead(dataRepoRoot: string, opts: StateFolderOption = {}): Promise<void> {
  await rm(path.join(headFolder(dataRepoRoot, opts), INDEX_HEAD_FILE), { force: true });
}

/**
 * Checkouts whose index-head this process keeps (set by catch-up and sync).
 * Main's entry has no folder: its state folder is looked up at each use (it
 * can move at run time). A branch entry carries the worktree's own folder.
 */
const tracked = new Map<string, { index: IndexDatabase; stateFolder?: string }>();

/** Called where an index was brought in line with a checkout's HEAD (catch-up, sync). */
export function trackIndexHead(root: string, index: IndexDatabase, opts: StateFolderOption = {}): void {
  tracked.set(path.resolve(root), { index, ...(opts.stateFolder ? { stateFolder: opts.stateFolder } : {}) });
}

/** A closed branch worktree: its index-head is no longer moved. */
export function untrackIndexHead(root: string): void {
  tracked.delete(path.resolve(root));
}

/** The commit HEAD names and its parents, in one git call (after a commit). */
export async function headWithParents(cwd: string): Promise<{ sha: string; parents: string[] }> {
  const [sha, ...parents] = (await git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(/\s+/);
  return { sha: sha!, parents };
}

/**
 * After the app made commit `sha` (parents `parents`) in `root` and already put
 * its changes into the index: move index-head from the single parent to `sha`.
 * Returns whether it moved. Never throws (a failure only leaves index-head
 * behind, which the next catch-up handles). `index`, when the caller has it,
 * must be the index tracked for `root`.
 */
export async function advanceIndexHead(root: string, commit: { sha: string; parents: readonly string[] }, index?: IndexDatabase): Promise<boolean> {
  try {
    const entry = tracked.get(path.resolve(root));
    if (!entry || (index !== undefined && index !== entry.index)) return false;
    if (commit.parents.length !== 1 || !/^[0-9a-f]{40,64}$/.test(commit.sha)) return false;
    const opts = entry.stateFolder ? { stateFolder: entry.stateFolder } : {};
    if ((await readIndexHead(root, opts)) !== commit.parents[0]) return false;
    await writeIndexHead(root, commit.sha, opts);
    return true;
  } catch {
    return false;
  }
}
