import path from 'node:path';

/**
 * Story 29.4 — open branch worktrees and the main checkout they belong to.
 *
 * A worktree is a second checkout of the data repo, but app state (the state
 * folder: upload spools, ledgers, thumbnails, auth, settings) belongs to main.
 * `stateDir()` maps a registered worktree root to main's root, and commit
 * listeners announce a worktree's writes to main's listeners with the branch,
 * so code that holds "the data repo root" of a request needs no special case.
 * The branch pool registers a worktree when it opens and unregisters on close.
 */
const roots = new Map<string, { mainRoot: string; branch: string }>();

export function registerBranchRoot(worktreeRoot: string, mainRoot: string, branch: string): void {
  roots.set(path.resolve(worktreeRoot), { mainRoot: path.resolve(mainRoot), branch });
}

export function unregisterBranchRoot(worktreeRoot: string): void {
  roots.delete(path.resolve(worktreeRoot));
}

/** The main checkout and branch for a registered worktree root, or undefined. */
export function branchOfRoot(root: string): { mainRoot: string; branch: string } | undefined {
  return roots.get(path.resolve(root));
}
