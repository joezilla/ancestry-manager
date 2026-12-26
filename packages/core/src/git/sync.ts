import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { isEntityRelPath } from '../canonical-store/paths.js';
import { stateDir } from '../config/paths.js';
import { writeFileAtomic0600 } from '../config/app-settings.js';
import { STATE_DIR_GITIGNORE, type IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { deleteEntity, upsertEntity } from '../index-db/upsert.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { isRepoBusyError, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { git } from './exec.js';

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

async function revParse(repo: string, ref: string): Promise<string | null> {
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null;
  } catch {
    return null;
  }
}

async function treeIsClean(repo: string): Promise<boolean> {
  return (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim() === '';
}

async function changedPaths(repo: string, from: string | null, to: string): Promise<string[]> {
  const args = from ? ['diff', '--name-only', '--no-renames', '-z', from, to] : ['ls-tree', '-r', '--name-only', '-z', to];
  return (await git(repo, args)).split('\0').filter(Boolean);
}

/**
 * Bring the index up to date with files changed on disk (after a pull or a
 * merge): entity files are upserted or deleted by the counting rule; a change
 * under `staging/` rebuilds the staging rows; very large changes rebuild all.
 */
export async function refreshIndexForPaths(index: IndexDatabase, dataRepoRoot: string, relPaths: readonly string[]): Promise<{ upserted: number; deleted: number; full: boolean; staging: boolean }> {
  if (relPaths.length > 2000) {
    await rebuildIndex(index, dataRepoRoot);
    await rebuildStaging(index, dataRepoRoot);
    return { upserted: 0, deleted: 0, full: true, staging: true };
  }
  let upserted = 0;
  let deleted = 0;
  let staging = false;
  for (const rel of relPaths) {
    const posix = rel.split(path.sep).join('/');
    if (posix.startsWith('staging/')) {
      staging = true;
      continue;
    }
    const m = isEntityRelPath(posix);
    if (!m || m.misplaced) continue;
    const abs = path.join(dataRepoRoot, posix);
    let raw: string | null = null;
    try {
      raw = await readFile(abs, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (raw === null) {
      deleteEntity(index, m.id);
      deleted += 1;
      continue;
    }
    const file = parseFrontmatter(raw);
    if (file.frontmatter.type !== m.type) continue;
    upsertEntity(index, { type: m.type, filePath: posix, file });
    upserted += 1;
  }
  if (staging) await rebuildStaging(index, dataRepoRoot);
  return { upserted, deleted, full: false, staging };
}

const INDEX_HEAD_FILE = 'index-head';

/** The HEAD the index was last brought in line with (server mode), or null. */
export async function readIndexHead(dataRepoRoot: string): Promise<string | null> {
  try {
    const v = (await readFile(path.join(stateDir(dataRepoRoot), INDEX_HEAD_FILE), 'utf8')).trim();
    return /^[0-9a-f]{40,64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function writeIndexHead(dataRepoRoot: string, sha: string): Promise<void> {
  const dir = stateDir(dataRepoRoot);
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
export async function catchUpIndex(index: IndexDatabase, dataRepoRoot: string): Promise<{ action: 'none' | 'recorded' | 'rebuilt' | 'refreshed'; paths?: number }> {
  const head = await revParse(dataRepoRoot, 'HEAD');
  if (!head) return { action: 'none' };
  const recorded = await readIndexHead(dataRepoRoot);
  if (recorded === head) return { action: 'none' };
  if (recorded === null) {
    const count = (index.db.prepare('SELECT COUNT(*) AS n FROM entities').get() as { n: number }).n;
    if (count === 0) {
      await rebuildIndex(index, dataRepoRoot);
      await rebuildStaging(index, dataRepoRoot);
      await writeIndexHead(dataRepoRoot, head);
      return { action: 'rebuilt' };
    }
    await writeIndexHead(dataRepoRoot, head);
    return { action: 'recorded' };
  }
  const known = await revParse(dataRepoRoot, recorded);
  const paths = await changedPaths(dataRepoRoot, known, head);
  await refreshIndexForPaths(index, dataRepoRoot, paths);
  await writeIndexHead(dataRepoRoot, head);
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

  const run = async (attempt: number): Promise<SyncResult> => {
    if (!(await hasRemote(repo, remote))) return { ...base, outcome: 'no-remote' };
    try {
      await git(repo, [...ssh, 'fetch', '--quiet', '--no-tags', remote, `+refs/heads/${branch}:${remoteRef}`], net);
    } catch (err) {
      // An empty remote has no branch to fetch: that is fine, we push it.
      if (!/couldn't find remote ref/i.test(err instanceof Error ? err.message : '')) return { ...base, ...classifyGitNetworkError(err) };
      await git(repo, ['update-ref', '-d', remoteRef]).catch(() => '');
    }
    const head = await revParse(repo, 'HEAD');
    if (!head) return { ...base, outcome: 'blocked', error: 'the server copy has no commits yet' };
    const theirs = await revParse(repo, remoteRef);
    let pulled = 0;
    let outcome: SyncOutcome = 'up-to-date';
    let { ahead, behind } = theirs ? await aheadBehind(repo, 'HEAD', remoteRef) : { ahead: Number.POSITIVE_INFINITY, behind: 0 };

    if (behind > 0) {
      if (!(await treeIsClean(repo))) return { ...base, ahead, behind, outcome: 'blocked', error: 'the server copy has uncommitted changes; the app recovers them on its next start' };
      if (ahead === 0) {
        await git(repo, ['merge', '--ff-only', '--quiet', remoteRef]);
        outcome = 'pulled';
      } else {
        try {
          await git(repo, ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`, 'merge', '--no-ff', '--no-edit', '-m', 'Merge GitHub changes into the server copy\n\nAncestry-Sync: merge', remoteRef]);
        } catch {
          await git(repo, ['merge', '--abort']).catch(() => '');
          return { ...base, ahead, behind, outcome: 'conflict', error: 'GitHub has changes that conflict with this server copy; nothing was lost, pushing is paused' };
        }
        outcome = 'merged';
      }
      pulled = behind;
      const newHead = (await revParse(repo, 'HEAD')) as string;
      await refreshIndexForPaths(opts.index, repo, await changedPaths(repo, head, newHead));
      await writeIndexHead(repo, newHead);
      ({ ahead, behind } = await aheadBehind(repo, 'HEAD', remoteRef));
    }

    if (ahead > 0) {
      try {
        await git(repo, [...ssh, 'push', '--quiet', remote, `HEAD:refs/heads/${branch}`], net);
      } catch (err) {
        const text = err instanceof Error ? err.message : '';
        if (/\[rejected\]|non-fast-forward|fetch first/i.test(text) && attempt === 0) return run(1);
        // Anything pulled or merged is already in place locally; the push is what failed.
        return { ...base, ahead: Number.isFinite(ahead) ? ahead : 0, behind, pulled, ...classifyGitNetworkError(err) };
      }
      await git(repo, ['update-ref', remoteRef, 'HEAD']).catch(() => '');
      return { ...base, ahead: 0, behind: 0, pulled, pushed: true, outcome: outcome === 'up-to-date' ? 'pushed' : outcome };
    }
    const head2 = await revParse(repo, 'HEAD');
    if (head2) await writeIndexHead(repo, head2).catch(() => undefined);
    return { ...base, ahead: 0, behind: 0, pulled, outcome };
  };

  try {
    return await withRepoWriteLock(repo, 'git-sync', () => run(0), { timeoutMs: opts.lockTimeoutMs ?? 30_000 });
  } catch (err) {
    if (isRepoBusyError(err)) return { ...base, outcome: 'busy', error: 'the archive was busy; trying again later' };
    throw err;
  }
}

/** Test helper: forget the recorded index HEAD. */
export async function clearIndexHead(dataRepoRoot: string): Promise<void> {
  await rm(path.join(stateDir(dataRepoRoot), INDEX_HEAD_FILE), { force: true });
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
