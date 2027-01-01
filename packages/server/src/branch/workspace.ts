import { git, workspaceUserOf } from '@ancestry-manager/core';

/**
 * Story 29.9 (git-refs-spec §2, §6, §11; ADR-P6 decisions 6 and 13) — per-person
 * workspaces. Who may change a workspace, and what a workspace user may do on
 * main, is decided by the branch-write policy (auth/branch-write-policy.ts,
 * Story 35.3); this file keeps the repo helper the account routes need.
 */

/**
 * Review 29.9 (D8) — how many branches `work/<username>/…` exist in the repo at
 * `root`, in any letter case (one `for-each-ref`). A repo that can't be read counts none.
 */
export async function countWorkspaceBranches(root: string, username: string): Promise<number> {
  const u = username.toLowerCase();
  try {
    const out = await git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']);
    return out.split('\n').filter((n) => n.trim() && workspaceUserOf(n.trim()) === u).length;
  } catch {
    return 0;
  }
}
