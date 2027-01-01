import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { isEntityRelPath } from '../canonical-store/paths.js';
import { stateDir } from '../config/paths.js';
import { writeFileAtomic0600 } from '../config/app-settings.js';
import { STATE_DIR_GITIGNORE, type IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { deleteEntity, upsertEntity } from '../index-db/upsert.js';
import { rebuild as rebuildStaging, refreshStagedWritesForRange } from '../staging/rebuild.js';
import type { CommitRange } from '../staging/history.js';
import { isRepoBusyError, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { notifyCommitted, type CommittedEntityChange } from '../transaction/commit-listeners.js';
import type { Provenance } from '../types/frontmatter.js';
import { git } from './exec.js';
import { syncRefs, type RefsSyncResult } from './sync-refs.js';

/**
 * Story 28.5 — keep a server's checkout in step with its GitHub remote
 * (ADR-P5 decision 7, server-deployment-spec §6). One run:
 *
 *   fetch → up to date | ahead (push) | behind (fast-forward) | both moved (merge commit, push)
 *
 * Never a rebase: the index and the staging decision history reference commit
 * SHAs. A merge conflict is aborted and reported; nothing is lost and the
 * caller stops pushing until the owner resumes. Everything runs under the
 * repo's write lock, so no app write interleaves.
 */

export type SyncOutcome = 'up-to-date' | 'pushed' | 'pulled' | 'merged' | 'conflict' | 'blocked' | 'offline' | 'auth-failed' | 'no-remote' | 'busy';

export interface SyncResult {
  outcome: SyncOutcome;
  ahead: number;
  behind: number;
  /** Commits brought in from the remote. */
  pulled: number;
  /** Whether the remote received our commits in this run. */
  pushed: boolean;
  /** A plain message for the owner (never raw stderr, never a URL with credentials). */
  error?: string;
  /**
   * Story 29.10 — the branches and tags step after a successful main run
   * (absent when it was skipped). Never changes main's outcome.
   */
  refs?: RefsSyncResult;
}

export interface SyncOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  identity?: { name: string; email: string } | undefined;
  /** Value for `core.sshCommand` (deploy key); null/undefined uses git's default. */
  sshCommand?: string | null;
  remote?: string;
  branch?: string;
  networkTimeoutMs?: number;
  lockTimeoutMs?: number;
  /** Shutdown: push what we have, no fetch or merge. */
  pushOnly?: boolean;
  /** Story 29.10 — push branches and tags after main (default true; the scheduler passes false while that step backs off). */
  refs?: boolean;
}

const DEFAULT_IDENTITY = { name: 'Ancestry Server', email: 'server@localhost' };

/** Git network errors → a plain message and an outcome. Raw stderr is never returned. */
export function classifyGitNetworkError(err: unknown): { outcome: 'offline' | 'auth-failed'; error: string } {
  const text = err instanceof Error ? err.message : String(err);
  if (/Permission denied \(publickey\)|ERROR: Repository not found|Could not read from remote repository.*\n?.*access rights|access denied|The requested URL returned error: 40[13]|Authentication failed/i.test(text)) {
    if (/Repository not found/i.test(text)) return { outcome: 'auth-failed', error: 'the repository was not found, or the deploy key has no access to it' };
    return { outcome: 'auth-failed', error: 'permission denied: the deploy key is not added to the repository (or has no write access)' };
  }
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(text)) return { outcome: 'auth-failed', error: "the server's host key does not match the pinned key" };
  if (/Could not resolve host|Network is unreachable|Connection timed out|Connection refused|Operation timed out|timed out|ETIMEDOUT|ENETUNREACH|EAI_AGAIN|SIGTERM/i.test(text)) return { outcome: 'offline', error: 'the remote cannot be reached (network down?)' };
  return { outcome: 'offline', error: 'git could not talk to the remote' };
}

function sshArgs(sshCommand: string | null | undefined): string[] {
  return sshCommand ? ['-c', `core.sshCommand=${sshCommand}`] : [];
}

async function hasRemote(repo: string, remote: string): Promise<boolean> {
  const remotes = (await git(repo, ['remote'])).split('\n').map((s) => s.trim());
  return remotes.includes(remote);
}

export async function revParse(repo: string, ref: string): Promise<string | null> {
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null;
  } catch {
    return null;
  }
}

async function treeIsClean(repo: string): Promise<boolean> {
  return (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim() === '';
}

export async function changedPaths(repo: string, from: string | null, to: string): Promise<string[]> {
  const args = from ? ['diff', '--name-only', '--no-renames', '-z', from, to] : ['ls-tree', '-r', '--name-only', '-z', to];
  return (await git(repo, args)).split('\0').filter(Boolean);
}

/**
 * Bring the index up to date with files changed on disk (after a pull or a
 * merge): entity files are upserted or deleted by the counting rule; a change
 * under `staging/` rebuilds the staging rows; very large changes rebuild all.
 */
export interface IndexRefreshResult {
  upserted: number;
  deleted: number;
  full: boolean;
  staging: boolean;
  /** Files that could not be read or parsed (skipped; repo-relative paths only). */
  skipped: string[];
  changes: CommittedEntityChange[];
}

/**
 * `range` names the commits the paths came from (`from..to`). With it, the
 * staged-write rows are refreshed for that range only; without it, a change
 * under `staging/` rebuilds every staged-write row from all of git history,
 * which on a real archive (tens of thousands of decided proposals) is slow
 * and memory-hungry — the cause of the 2026-12-30 OOM crash loop.
 */
export async function refreshIndexForPaths(
  index: IndexDatabase,
  dataRepoRoot: string,
  relPaths: readonly string[],
  range?: CommitRange,
): Promise<IndexRefreshResult> {
  if (relPaths.length > 2000) {
    await rebuildIndex(index, dataRepoRoot);
    if (range) await refreshStagedWritesForRange(index, dataRepoRoot, relPaths, range);
    else await rebuildStaging(index, dataRepoRoot);
    return { upserted: 0, deleted: 0, full: true, staging: true, skipped: [], changes: [] };
  }
  let staging = false;
  const gone: Array<{ posix: string; id: string; type: CommittedEntityChange['type'] }> = [];
  const present: Array<{ posix: string; id: string; type: CommittedEntityChange['type']; raw: string }> = [];
  for (const rel of relPaths) {
    const posix = rel.split(path.sep).join('/');
    if (posix.startsWith('staging/')) {
      staging = true;
      continue;
    }
    const m = isEntityRelPath(posix);
    if (!m || m.misplaced) continue;
    try {
      present.push({ posix, id: m.id, type: m.type, raw: await readFile(path.join(dataRepoRoot, posix), 'utf8') });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      gone.push({ posix, id: m.id, type: m.type });
    }
  }
  // 28.5 review: deletions first, and only when the index points at THIS path; a moved
  // file (old path gone, new path present) must never lose its entity.
  const changes: CommittedEntityChange[] = [];
  const skipped: string[] = [];
  let deleted = 0;
  let upserted = 0;
  const pathOf = index.db.prepare('SELECT file_path FROM entities WHERE id = ?');
  for (const g of gone) {
    const row = pathOf.get(g.id) as { file_path: string } | undefined;
    if (!row || row.file_path.split(path.sep).join('/') !== g.posix) continue;
    deleteEntity(index, g.id);
    deleted += 1;
    changes.push({ type: g.type, id: g.id, op: 'delete' });
  }
  for (const f of present) {
    try {
      const file = parseFrontmatter(f.raw);
      if (file.frontmatter.type !== f.type) {
        skipped.push(f.posix);
        continue;
      }
      upsertEntity(index, { type: f.type, filePath: f.posix, file });
      upserted += 1;
      changes.push({ type: f.type, id: f.id, op: 'upsert' });
    } catch {
      skipped.push(f.posix); // a broken file from GitHub: keep going, report it
    }
  }
  if (range) {
    // Always, even when the net diff shows nothing under staging/: proposals
    // created and decided inside the range leave no trace in it.
    const r = await refreshStagedWritesForRange(index, dataRepoRoot, relPaths, range);
    staging = staging || r.upserted > 0 || r.deleted > 0;
  } else if (staging) await rebuildStaging(index, dataRepoRoot);
  return { upserted, deleted, full: false, staging, skipped, changes };
}

const INDEX_HEAD_FILE = 'index-head';

/**
 * Story 29.4 — where an index keeps its `index-head`. Main uses the repo's state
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

/**
 * Story 28.5 AC 4 — at server start, make the index match HEAD: a fresh clone
 * (no record, empty index) is rebuilt in full; a recorded HEAD that differs
 * refreshes only the changed paths; no record with a filled index records HEAD.
 */
export async function catchUpIndex(index: IndexDatabase, dataRepoRoot: string, opts: StateFolderOption = {}): Promise<{ action: 'none' | 'rebuilt' | 'refreshed'; paths?: number }> {
  const head = await revParse(dataRepoRoot, 'HEAD');
  if (!head) return { action: 'none' };
  const recorded = await readIndexHead(dataRepoRoot, opts);
  if (recorded === head) return { action: 'none' };
  // 28.5 review: with no record (first server start, or an index kept elsewhere) or a recorded
  // commit that no longer exists (history rewrite), only a full rebuild is safe.
  const known = recorded === null ? null : await revParse(dataRepoRoot, recorded);
  if (known === null) {
    await rebuildIndex(index, dataRepoRoot);
    await rebuildStaging(index, dataRepoRoot);
    await writeIndexHead(dataRepoRoot, head, opts);
    return { action: 'rebuilt' };
  }
  const paths = await changedPaths(dataRepoRoot, known, head);
  await refreshIndexForPaths(index, dataRepoRoot, paths, { from: known, to: head });
  await writeIndexHead(dataRepoRoot, head, opts);
  return { action: 'refreshed', paths: paths.length };
}

async function aheadBehind(repo: string, local: string, remoteRef: string): Promise<{ ahead: number; behind: number }> {
  const out = (await git(repo, ['rev-list', '--left-right', '--count', `${local}...${remoteRef}`])).trim();
  const [a, b] = out.split(/\s+/).map((n) => Number.parseInt(n, 10));
  return { ahead: a ?? 0, behind: b ?? 0 };
}

export async function syncWithRemote(opts: SyncOptions): Promise<SyncResult> {
  const repo = opts.dataRepoRoot;
  const remote = opts.remote ?? 'origin';
  const branch = opts.branch ?? 'main';
  const net = { timeoutMs: opts.networkTimeoutMs ?? 60_000 };
  const ssh = sshArgs(opts.sshCommand);
  const identity = opts.identity ?? DEFAULT_IDENTITY;
  const remoteRef = `refs/remotes/${remote}/${branch}`;
  const base: SyncResult = { outcome: 'up-to-date', ahead: 0, behind: 0, pulled: 0, pushed: false };
  const notify = (changes: CommittedEntityChange[]): void => {
    if (changes.length === 0) return;
    // The UI (live events) and the quality caches listen to committed writes.
    notifyCommitted(repo, { changes, stagedWrites: [], operation: SYNC_OPERATION, requestId: `sync-${Date.now()}`, provenance: { kind: 'human' } as Provenance });
  };

  const run = async (attempt: number): Promise<SyncResult> => {
    if (!(await hasRemote(repo, remote))) return { ...base, outcome: 'no-remote' };
    const before = await revParse(repo, remoteRef);
    // Network outside the write lock (28.5 review): writes never wait on a slow fetch.
    if (!opts.pushOnly) {
      try {
        await git(repo, [...ssh, 'fetch', '--quiet', '--no-tags', remote, `+refs/heads/${branch}:${remoteRef}`], net);
      } catch (err) {
        // An empty remote has no branch to fetch: that is fine, we push it.
        if (!/couldn't find remote ref/i.test(err instanceof Error ? err.message : '')) return { ...base, ...classifyGitNetworkError(err) };
        await git(repo, ['update-ref', '-d', remoteRef]).catch(() => '');
      }
    }

    // Story 35.4 (I-4) — `pushSha` is main's tip resolved inside the lock: the push sends it and the
    // remote-tracking ref records it, so a write committing during the push is never recorded as pushed.
    // Review 35.4 — `tracked` is the remote-tracking ref as read inside the lock (null: none yet).
    let locked: SyncResult & { push?: boolean; pushSha?: string | null; tracked?: string | null };
    try {
      locked = await withRepoWriteLock(
        repo,
        'git-sync',
        async () => {
          const onBranch = (await git(repo, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim();
          if (onBranch !== `refs/heads/${branch}`) return { ...base, outcome: 'blocked' as const, error: `this copy is not on the ${branch} branch; switch back to ${branch}, then sync again` };
          const head = await revParse(repo, 'HEAD');
          if (!head) return { ...base, outcome: 'blocked' as const, error: 'this copy has no commits yet' };
          // An earlier pull whose index refresh failed is finished first.
          if ((await readIndexHead(repo)) !== head) await catchUpIndex(opts.index, repo);
          const theirs = await revParse(repo, remoteRef);
          // 28.5 review: a rewritten remote history must never be merged back in (that would undo the rewrite).
          if (before && theirs && before !== theirs && !(await isAncestor(repo, before, theirs))) {
            return { ...base, outcome: 'blocked' as const, error: "GitHub's history was rewritten; re-clone this copy (see the runbook) instead of merging" };
          }
          let pulled = 0;
          let outcome: SyncOutcome = 'up-to-date';
          let { ahead, behind } = theirs ? await aheadBehind(repo, 'HEAD', remoteRef) : { ahead: Number.POSITIVE_INFINITY, behind: 0 };
          if (behind > 0 && !opts.pushOnly) {
            if (!(await treeIsClean(repo))) return { ...base, ahead, behind, outcome: 'blocked' as const, error: 'this copy has uncommitted changes to tracked files; commit or discard them in the data folder, then sync again' };
            if (ahead === 0) {
              try {
                await git(repo, ['merge', '--ff-only', '--quiet', remoteRef]);
              } catch {
                return { ...base, ahead, behind, outcome: 'blocked' as const, error: 'git could not fast-forward (untracked files in the way?); tidy the data folder, then sync again' };
              }
              outcome = 'pulled';
            } else {
              try {
                await git(repo, ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`, 'merge', '--no-ff', '--no-edit', '-m', 'Merge GitHub changes into this copy\n\nAncestry-Sync: merge', remoteRef]);
              } catch (err) {
                const conflicted = (await git(repo, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).trim() !== '' || /CONFLICT/.test(err instanceof Error ? err.message : '');
                await git(repo, ['merge', '--abort']).catch(() => '');
                return conflicted
                  ? { ...base, ahead, behind, outcome: 'conflict' as const, error: 'GitHub has changes that conflict with this copy; nothing was lost, and nothing was pushed' }
                  : { ...base, ahead, behind, outcome: 'blocked' as const, error: 'git could not merge (untracked files in the way?); tidy the data folder, then sync again' };
              }
              outcome = 'merged';
            }
            pulled = behind;
            const newHead = (await revParse(repo, 'HEAD')) as string;
            const refreshed = await refreshIndexForPaths(opts.index, repo, await changedPaths(repo, head, newHead), head ? { from: head, to: newHead } : undefined);
            await writeIndexHead(repo, newHead);
            notify(refreshed.changes);
            ({ ahead, behind } = await aheadBehind(repo, 'HEAD', remoteRef));
          }
          const now = await revParse(repo, 'HEAD');
          if (now) await writeIndexHead(repo, now).catch(() => undefined);
          return { ...base, ahead: Number.isFinite(ahead) ? ahead : 0, behind, pulled, outcome, push: ahead > 0 && now !== null, pushSha: now, tracked: theirs };
        },
        { timeoutMs: opts.lockTimeoutMs ?? 30_000 },
      );
    } catch (err) {
      if (isRepoBusyError(err)) return { ...base, outcome: 'busy', error: 'the archive was busy; trying again later' };
      throw err;
    }
    if (!locked.push || !locked.pushSha) {
      const { push: _p, pushSha: _s, tracked: _t, ...res } = locked;
      return res;
    }
    const pushSha = locked.pushSha;
    // Push outside the lock too; a rejection (the remote moved meanwhile) retries once from the fetch.
    try {
      await git(repo, [...ssh, 'push', '--quiet', remote, `${pushSha}:refs/heads/${branch}`], net);
    } catch (err) {
      const text = err instanceof Error ? err.message : '';
      if (/\[rejected\]|Updates were rejected|non-fast-forward|fetch first|incorrect old value|cannot lock ref/i.test(text) && attempt === 0 && !opts.pushOnly) return run(1);
      return { ...base, ahead: locked.ahead, behind: locked.behind, pulled: locked.pulled, ...classifyGitNetworkError(err) };
    }
    // Review 35.4 — only over the value read in the lock: a newer tip another fetch recorded meanwhile is
    // kept, never moved back (a failure leaves the ref for the next fetch to put right).
    await git(repo, ['update-ref', remoteRef, pushSha, locked.tracked ?? '0'.repeat(pushSha.length)]).catch(() => '');
    // A commit that landed during the push is still ahead (the next run, which its commit schedules, sends it).
    // Review 35.4: counted against the sha that was pushed, not a ref whose update may have failed.
    const after = await aheadBehind(repo, 'HEAD', pushSha).catch(() => ({ ahead: 0, behind: 0 }));
    return { ...base, ahead: after.ahead, behind: 0, pulled: locked.pulled, pushed: true, outcome: locked.outcome === 'up-to-date' ? 'pushed' : locked.outcome };
  };

  const result = await run(0);
  if (opts.refs === false || !MAIN_SYNCED.has(result.outcome)) return result;
  // Story 29.10 — after main, and never blocking it: a failure here is counted, not thrown.
  let refs: RefsSyncResult;
  try {
    refs = await syncRefs({ dataRepoRoot: repo, remote, sshArgs: ssh, networkTimeoutMs: net.timeoutMs, fetchSnapshots: !opts.pushOnly, classify: classifyGitNetworkError, mainBranch: branch });
  } catch {
    refs = { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 1, conflicted: 0, error: 'branches and snapshots could not be sent (unexpected error)' };
  }
  return { ...result, refs };
}

/** Main outcomes after which branches and tags are pushed (Story 29.10). */
const MAIN_SYNCED = new Set<SyncOutcome>(['up-to-date', 'pushed', 'pulled', 'merged']);

/** The `operation` of the commit notification a pull sends (the scheduler ignores its own). */
export const SYNC_OPERATION = 'git-sync';

async function isAncestor(repo: string, a: string, b: string): Promise<boolean> {
  try {
    await git(repo, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

/** Test helper: forget the recorded index HEAD. */
export async function clearIndexHead(dataRepoRoot: string, opts: StateFolderOption = {}): Promise<void> {
  await rm(path.join(headFolder(dataRepoRoot, opts), INDEX_HEAD_FILE), { force: true });
}

/** True when `dir` holds a git work tree at its top level. */
export async function isGitWorkTree(dir: string): Promise<boolean> {
  try {
    if (!(await stat(dir)).isDirectory()) return false;
    const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    const { realpath } = await import('node:fs/promises');
    return (await realpath(top)) === (await realpath(dir));
  } catch {
    return false;
  }
}
