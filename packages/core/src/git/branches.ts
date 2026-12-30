import type { IndexDatabase } from '../index-db/database.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { notifyCommitted } from '../transaction/commit-listeners.js';
import type { Provenance } from '../types/frontmatter.js';
import { git } from './exec.js';
import { changedPaths, readIndexHead, refreshIndexForPaths, revParse, writeIndexHead } from './sync.js';

/**
 * Story 31.2 — the working branch: which branch of the data repo the app
 * reads and writes. `main` holds the research; a branch such as `dev` keeps
 * experiments apart and can be reset to match `main` again. Branches stay
 * local (never pushed). Every operation runs under the repo write lock, so no
 * write lands half-way through a switch, and brings the index in line with
 * the new checkout (only the files that differ).
 */

export const MAIN_BRANCH = 'main';
export const BRANCH_OPERATION = 'branch-switch';

export class BranchError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 409,
  ) {
    super(message);
    this.name = 'BranchError';
  }
}

export interface BranchInfo {
  name: string;
  /** Commits on this branch that main doesn't have. */
  ahead: number;
  /** Commits on main that this branch doesn't have. */
  behind: number;
}

export interface BranchStatus {
  /** null when HEAD is detached. */
  current: string | null;
  branches: BranchInfo[];
}

/** The branch HEAD points at, or null (detached HEAD, or no commits). */
export async function currentBranch(repo: string): Promise<string | null> {
  try {
    return (await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim() || null;
  } catch {
    return null;
  }
}

async function counts(repo: string, branch: string): Promise<{ ahead: number; behind: number }> {
  if (branch === MAIN_BRANCH) return { ahead: 0, behind: 0 };
  try {
    const out = (await git(repo, ['rev-list', '--left-right', '--count', `refs/heads/${branch}...refs/heads/${MAIN_BRANCH}`])).trim();
    const [a, b] = out.split(/\s+/).map((n) => Number.parseInt(n, 10));
    return { ahead: a ?? 0, behind: b ?? 0 };
  } catch {
    return { ahead: 0, behind: 0 };
  }
}

export async function branchStatus(repo: string): Promise<BranchStatus> {
  const names = (await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').map((s) => s.trim()).filter(Boolean);
  // main first, then the others alphabetically
  names.sort((a, b) => (a === MAIN_BRANCH ? -1 : b === MAIN_BRANCH ? 1 : a.localeCompare(b)));
  const branches: BranchInfo[] = [];
  for (const name of names) branches.push({ name, ...(await counts(repo, name)) });
  return { current: await currentBranch(repo), branches };
}

/** A branch name git accepts, that doesn't look like an option, and isn't too long. */
export async function validBranchName(repo: string, name: string): Promise<boolean> {
  if (!name || name.length > 100 || name.startsWith('-') || /\s/.test(name)) return false;
  try {
    await git(repo, ['check-ref-format', '--branch', name]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Why the checkout can't change now, or null. Changed tracked files, or new
 * files under staging/ (an open batch's proposals, not committed yet), would
 * be carried over to the other branch.
 */
async function workingTreeProblem(repo: string): Promise<string | null> {
  const lines = (await git(repo, ['status', '--porcelain', '--untracked-files=all'])).split('\n').filter(Boolean);
  const tracked = lines.filter((l) => !l.startsWith('??'));
  if (tracked.length) return `the data repo has ${tracked.length} uncommitted change${tracked.length === 1 ? '' : 's'}; commit or undo them first`;
  if (lines.some((l) => l.slice(3).startsWith('staging/'))) return 'an AI batch is still open (its proposals are not committed yet); end the batch first';
  return null;
}

async function realign(repo: string, index: IndexDatabase, before: string | null): Promise<void> {
  const after = await revParse(repo, 'HEAD');
  if (!after) return;
  // The index reflects the old checkout (or the HEAD it last recorded): refresh what differs.
  const from = before ?? (await readIndexHead(repo));
  const result = await refreshIndexForPaths(index, repo, from && from !== after ? await changedPaths(repo, from, after) : []);
  await writeIndexHead(repo, after);
  notifyCommitted(repo, { changes: result.changes, stagedWrites: [], operation: BRANCH_OPERATION, requestId: `branch-${Date.now()}`, provenance: { kind: 'human' } as Provenance });
}

/** Work on another branch; with create, make it from main first. */
export async function switchBranch(repo: string, index: IndexDatabase, name: string, opts: { create?: boolean } = {}): Promise<BranchStatus> {
  if (!(await validBranchName(repo, name))) throw new BranchError(`"${name}" is not a usable branch name`, 400);
  return withRepoWriteLock(repo, 'branch', async () => {
    const exists = (await revParse(repo, `refs/heads/${name}`)) !== null;
    if (opts.create && exists) throw new BranchError(`a branch named "${name}" already exists`);
    if (!opts.create && !exists) throw new BranchError(`there is no branch named "${name}"`, 404);
    if (opts.create && !(await revParse(repo, `refs/heads/${MAIN_BRANCH}`))) throw new BranchError('the data repo has no main branch to start from');
    if (!opts.create && (await currentBranch(repo)) === name) return branchStatus(repo);
    const problem = await workingTreeProblem(repo);
    if (problem) throw new BranchError(`can't switch branches: ${problem}`);
    const before = await revParse(repo, 'HEAD');
    try {
      await git(repo, opts.create ? ['checkout', '--quiet', '-b', name, MAIN_BRANCH] : ['checkout', '--quiet', name]);
    } catch (err) {
      // e.g. an untracked file the other branch would overwrite; git changed nothing.
      throw new BranchError(`git could not switch to "${name}": ${(err as Error).message.split('\n').find((l) => l.trim()) ?? 'unknown error'}`);
    }
    await realign(repo, index, before);
    return branchStatus(repo);
  });
}

/**
 * Throw away everything on a branch: it is reset to match main. Only the
 * current branch, never main. The old tip is kept as refs/discarded/<name>/<time>
 * so git can still bring it back.
 */
export async function resetBranchToMain(repo: string, index: IndexDatabase, name: string, now: () => Date = () => new Date()): Promise<BranchStatus & { discarded_ref: string | null }> {
  if (name === MAIN_BRANCH) throw new BranchError('main is never reset');
  return withRepoWriteLock(repo, 'branch', async () => {
    if ((await currentBranch(repo)) !== name) throw new BranchError(`"${name}" is not the branch in use; switch to it first`);
    const main = await revParse(repo, `refs/heads/${MAIN_BRANCH}`);
    if (!main) throw new BranchError('the data repo has no main branch');
    const problem = await workingTreeProblem(repo);
    if (problem) throw new BranchError(`can't discard: ${problem}`);
    const before = await revParse(repo, 'HEAD');
    let saved: string | null = null;
    if (before && before !== main) {
      saved = `refs/discarded/${name}/${now().toISOString().replace(/[:.]/g, '-')}`;
      await git(repo, ['update-ref', saved, before]);
    }
    await git(repo, ['reset', '--quiet', '--hard', MAIN_BRANCH]);
    await realign(repo, index, before);
    return { ...(await branchStatus(repo)), discarded_ref: saved };
  });
}

/**
 * Local mode, at start: bring the index in line with HEAD if it changed while
 * the app was stopped (e.g. `git checkout` by hand). With no record yet, the
 * current HEAD is recorded as is (no surprise full rebuild).
 */
export async function catchUpLocalIndex(repo: string, index: IndexDatabase): Promise<{ action: 'none' | 'recorded' | 'refreshed'; paths?: number }> {
  const head = await revParse(repo, 'HEAD');
  if (!head) return { action: 'none' };
  const recorded = await readIndexHead(repo);
  if (recorded === head) return { action: 'none' };
  const known = recorded ? await revParse(repo, recorded) : null;
  if (!known) {
    await writeIndexHead(repo, head);
    return { action: 'recorded' };
  }
  const paths = await changedPaths(repo, known, head);
  await refreshIndexForPaths(index, repo, paths);
  await writeIndexHead(repo, head);
  return { action: 'refreshed', paths: paths.length };
}

/**
 * Blob clean-up only sees the checked-out branch's records: on another branch,
 * files used only on main would look unused. Why deleting must wait, or null.
 */
export async function notOnMainReason(repo: string): Promise<string | null> {
  const branch = await currentBranch(repo);
  if (branch === null || branch === MAIN_BRANCH) return null;
  if (!(await revParse(repo, `refs/heads/${MAIN_BRANCH}`))) return null; // a repo without main: nothing to protect
  return `the data repo is on branch "${branch}", so files used only on main would look unused; switch to main first (nothing was deleted)`;
}
