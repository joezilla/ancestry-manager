import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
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
 * moves index-head from P only when P is C's single parent and the code that
 * made C proves, path by path against what C records (blob ids included),
 * that C's changes are in the index as a re-index would put them. Anything
 * else leaves it behind, and the next catch-up re-indexes from there.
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
 * Keyed by the real path, so two spellings of one checkout are one entry.
 */
const tracked = new Map<string, { index: IndexDatabase; stateFolder?: string }>();

function keyOf(root: string): string {
  try {
    return realpathSync.native(root);
  } catch {
    return path.resolve(root);
  }
}

/**
 * Called where an index was just brought in line with a checkout's HEAD
 * (after catch-up and sync succeeded, never before). An entry with its own
 * state folder (a branch worktree) is never replaced by one without.
 */
export function trackIndexHead(root: string, index: IndexDatabase, opts: StateFolderOption = {}): void {
  const key = keyOf(root);
  const had = tracked.get(key);
  if (had?.stateFolder && !opts.stateFolder) return;
  tracked.set(key, { index, ...(opts.stateFolder ? { stateFolder: opts.stateFolder } : {}) });
}

/** A closed branch worktree (or a failed catch-up): its index-head is no longer moved. */
export function untrackIndexHead(root: string): void {
  tracked.delete(keyOf(root));
  tracked.delete(path.resolve(root));
}

/** The commit HEAD names and its parents, in one git call (after a commit). */
export async function headWithParents(cwd: string): Promise<{ sha: string; parents: string[] }> {
  const [sha, ...parents] = (await git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD'])).trim().split(/\s+/);
  return { sha: sha!, parents };
}

/** One path a commit changed against its parent (`git log --raw`). */
export interface CommitChange {
  /** Repo-relative, `/`-separated. */
  path: string;
  /** A (added), M (modified), D (deleted), T (type changed)… */
  status: string;
  /** The new side's mode (`000000` when deleted). */
  newMode: string;
  /** The new side's blob id (all zeros when deleted). */
  newBlob: string;
}

/** A commit the app just made: its sha, parents and what it changed. */
export interface AppCommit {
  sha: string;
  parents: string[];
  changes: CommitChange[];
}

/**
 * HEAD's sha, parents and changed paths (with the new blob ids), in one git
 * call: what an index-head advance checks against what the site indexed. A
 * merge commit lists no changes (it never advances anyway).
 */
export async function headCommit(cwd: string): Promise<AppCommit> {
  const out = await git(cwd, ['log', '-1', '--no-show-signature', '--format=%H %P', '--raw', '--no-renames', '--no-abbrev', '-z', 'HEAD']);
  return parseRawCommit(out);
}

/** Parses `git log -1 --format='%H %P' --raw --no-abbrev -z` output (exported for tests). */
export function parseRawCommit(out: string): AppCommit {
  const nul = out.indexOf('\0');
  const header = (nul < 0 ? out : out.slice(0, nul)).trim().split(/\s+/).filter(Boolean);
  const [sha = '', ...parents] = header;
  const changes: CommitChange[] = [];
  if (nul >= 0) {
    const tokens = out.slice(nul + 1).replace(/^\n/, '').split('\0');
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])/.exec(tokens[i]!);
      // Output we can't read never fails the write that made the commit: no parents, so it never advances.
      if (!m) return { sha, parents: [], changes: [] };
      changes.push({ path: tokens[i + 1]!, status: m[4]!, newMode: m[2]!, newBlob: m[3]! });
    }
  }
  return { sha, parents, changes };
}

/** The git blob id of `content` (sha1, or sha256 for a sha256 repository: `like` is an id from it). */
export function gitBlobId(content: string | Buffer, like: string): string {
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  return createHash(like.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

/** True when `index` is an index file kept in `folder` (the folder its index-head lives in). */
function indexLivesIn(index: IndexDatabase, folder: string): boolean {
  const file = (index.db as { name?: string }).name;
  if (!file || file === ':memory:' || !path.isAbsolute(file)) return false;
  return keyOf(path.dirname(file)) === keyOf(folder);
}

/**
 * Proves that the index already holds everything `changes` records, exactly as
 * a re-index of that commit would put it there (given the tracked index).
 */
export type CoverageCheck = (changes: readonly CommitChange[], index: IndexDatabase) => boolean | Promise<boolean>;

/**
 * After the app made `commit` in `root`: move index-head from the commit's
 * single parent to it, when all of these hold (anything else leaves index-head
 * behind, and the next catch-up re-indexes from there):
 * - this process tracks `root` (its catch-up succeeded), with `index` when the
 *   site has one, and that index is the file kept beside the index-head file
 *   (an in-memory index, another process's or a moved one never advances);
 * - index-head records the commit's only parent (compare-and-set);
 * - `covers` proves the index holds every change the commit records.
 * Returns whether it moved. Never throws.
 */
export async function advanceIndexHead(
  root: string,
  commit: AppCommit,
  opts: { index?: IndexDatabase; covers: CoverageCheck },
): Promise<boolean> {
  try {
    const entry = tracked.get(keyOf(root));
    if (!entry || (opts.index !== undefined && opts.index !== entry.index)) return false;
    if (commit.parents.length !== 1 || !/^[0-9a-f]{40,64}$/.test(commit.sha)) return false;
    const headOpts = entry.stateFolder ? { stateFolder: entry.stateFolder } : {};
    if (!indexLivesIn(entry.index, headFolder(root, headOpts))) return false;
    if ((await readIndexHead(root, headOpts)) !== commit.parents[0]) return false;
    if (!(await opts.covers(commit.changes, entry.index))) return false;
    await writeIndexHead(root, commit.sha, headOpts);
    return true;
  } catch {
    return false;
  }
}
