import { rmdir } from 'node:fs/promises';
import path from 'node:path';
import { git } from '../git/exec.js';
import { gitAdd } from '../git/commit.js';
import { identityConfigArgs, type CommitIdentity } from '../git/identity.js';
import { advanceIndexHead, headCommit } from '../git/index-head.js';
import { proposalsCoverCommit } from './rebuild.js';
import type { IndexDatabase } from '../index-db/database.js';

/**
 * Commit staging files that git has not recorded yet (an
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
  identity?: CommitIdentity,
  /** The index that holds these proposals' rows: index-head moves with the commit (I-13). */
  index?: IndexDatabase,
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
    for (const { code, path: p } of parsePorcelainZ(out)) {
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
  // These are someone else's proposals, so no Via-Token of the
  // decider's token on this commit (the decider still authors it).
  const args = [...identityConfigArgs(identity), 'commit', '-m', message, '--pathspec-from-file=-', '--pathspec-file-nul'];
  await git(dataRepoRoot, args, { input: pending.join('\0') });
  // The proposals' rows were indexed when they were staged; index-head moves only
  // when each committed file's row in this index is what a re-index gives. Only
  // with an index (a caller without one leaves index-head for the next catch-up).
  if (index) {
    const commit = await headCommit(dataRepoRoot).catch(() => null);
    if (commit) await advanceIndexHead(dataRepoRoot, commit, { index, covers: (changes, idx) => proposalsCoverCommit(idx, dataRepoRoot, changes) });
  }
  return pending;
}

/**
 * Parse `git status --porcelain=v1 -z`. A rename or copy entry (`R`/`C` in
 * either column) is followed by one more NUL-terminated field, its original
 * path, which is not an entry of its own.
 */
export function parsePorcelainZ(out: string): Array<{ code: string; path: string; origPath?: string }> {
  const fields = out.split('\0');
  const entries: Array<{ code: string; path: string; origPath?: string }> = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]!;
    if (f.length < 4) continue;
    const code = f.slice(0, 2);
    const entry: { code: string; path: string; origPath?: string } = { code, path: f.slice(3) };
    if (code.includes('R') || code.includes('C')) {
      const orig = fields[i + 1];
      if (orig !== undefined) entry.origPath = orig;
      i++;
    }
    entries.push(entry);
  }
  return entries;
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
