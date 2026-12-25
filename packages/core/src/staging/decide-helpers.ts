import { rmdir } from 'node:fs/promises';
import path from 'node:path';
import { git } from '../git/exec.js';
import { gitAdd } from '../git/commit.js';

/**
 * Story 26.9 — commit staging files that git has not recorded yet (an
 * unflushed batched proposal, or a modified one) BEFORE their decision
 * deletes them. Otherwise the proposal would never appear in history and an
 * index rebuild could not recover the decided row.
 *
 * Call it under the repo write lock, before the decision's transaction.
 * Returns the paths it committed (empty when all were already committed).
 */
export async function commitUntrackedProposals(
  dataRepoRoot: string,
  relPaths: readonly string[],
  identity?: { name: string; email: string },
): Promise<string[]> {
  const unique = [...new Set(relPaths)];
  if (unique.length === 0) return [];
  // Untracked (`??`) or added/modified but not committed — the ones git has
  // not recorded as they are. Paths go on argv in slices (a bulk chunk is at
  // most 50; `git status` has no --pathspec-from-file).
  const pending: string[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    const slice = unique.slice(i, i + 100);
    const out = await git(dataRepoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...slice]);
    for (const entry of out.split('\0').filter(Boolean)) {
      const code = entry.slice(0, 2);
      const p = entry.slice(3);
      if (code.includes('D') || code.includes('R') || code.includes('C')) continue;
      if (slice.includes(p)) pending.push(p);
    }
  }
  if (pending.length === 0) return [];
  await gitAdd(dataRepoRoot, pending);
  const batches = [...new Set(pending.map((p) => p.split('/')[1] ?? ''))];
  const message = [
    `stage(pre-decision): ${pending.length} proposal${pending.length === 1 ? '' : 's'} committed before decision`,
    '',
    `batch_id: ${batches.length === 1 ? batches[0] : '(mixed)'}`,
    `files: ${pending.length}`,
  ].join('\n');
  const args = ['commit', '-m', message, '--pathspec-from-file=-', '--pathspec-file-nul'];
  if (identity) args.unshift('-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`);
  await git(dataRepoRoot, args, { input: pending.join('\0') });
  return pending;
}

/**
 * Remove batch folders under `staging/` that the decisions left empty. Git
 * does not track folders; this only keeps `readdir` of `staging/` small.
 * Best effort: a folder that is not empty (or already gone) is left alone.
 */
export async function removeEmptyBatchFolders(dataRepoRoot: string, relPaths: readonly string[]): Promise<void> {
  const dirs = new Set(
    relPaths.filter((p) => p.startsWith('staging/') && p.split('/').length === 3).map((p) => path.join(dataRepoRoot, path.dirname(p))),
  );
  for (const d of dirs) {
    try {
      await rmdir(d);
    } catch {
      // not empty, or already removed
    }
  }
}
