/**
 * Story 26.4 — shared setup for the blob maintenance commands: the data repo
 * (`--repo`), the configured store (environment or `[blob_store]` in the
 * app's `.ancestry-manager.toml`), the server lock and the upstream check.
 */
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ENTITY_DIRECTORIES, git, loadBlobStoreConfig, openConfiguredBlobStore, type ConfiguredBlobStore } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { APP_ROOT, UsageError, fail as failBase, say as sayBase } from '../backup/cli.js';

export const say = (message: string): void => sayBase(message, 'blobs');
export const fail = (err: unknown, usage: string): void => failBase(err, usage, 'blobs');

const isDir = async (p: string): Promise<boolean> => (await stat(p).catch(() => null))?.isDirectory() ?? false;

/**
 * Refuse a path that is not a data repo: a wrong `--repo` would find no
 * records and no proposals, and every stored blob would look unreferenced.
 */
export async function assertDataRepo(repo: string): Promise<void> {
  if (!(await isDir(path.join(repo, '.git')))) throw new UsageError(`${repo} is not a git repository; --repo must be the data repo`);
  const dirs = await Promise.all(Object.values(ENTITY_DIRECTORIES).map((d) => isDir(path.join(repo, d))));
  if (!dirs.some(Boolean)) throw new UsageError(`${repo} has none of the data repo folders (attachment-records/, persons/, …); --repo must be the data repo`);
}

export async function openStoreForRepo(repoFlag: string | undefined): Promise<{ repo: string; configured: ConfiguredBlobStore }> {
  if (!repoFlag) throw new UsageError('--repo <data repo> is required');
  const repo = path.resolve(expandHome(repoFlag));
  await assertDataRepo(repo);
  const toml = await readFile(path.join(APP_ROOT, '.ancestry-manager.toml'), 'utf8').catch(() => undefined);
  const configured = await openConfiguredBlobStore({ config: loadBlobStoreConfig(process.env, toml), dataRepoRoot: repo });
  if (!configured) throw new UsageError('no blob store is configured (set ANCESTRY_BLOB_DRIVER or [blob_store]); binaries are in git, nothing to do');
  return { repo, configured };
}

const lockPath = (repo: string): string => path.join(repo, '.ancestry-manager-state', 'server.lock');

/** True when an app server holds the repo's PID lock (and that process is alive). */
export async function serverRunning(repo: string): Promise<boolean> {
  const text = await readFile(lockPath(repo), 'utf8').catch(() => '');
  const pid = Number.parseInt(text.trim().split(/\s+/)[0] ?? '', 10);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Take the server's PID lock for the duration of a clean-up, so the app server
 * can't start (and no upload or proposal can arrive) while blobs are deleted.
 * Same protocol as the server's own lock: a dead PID's lock is stale.
 */
export async function holdServerLock(repo: string): Promise<() => Promise<void>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockPath(repo), String(process.pid), { flag: 'wx' });
      return async () => {
        const text = await readFile(lockPath(repo), 'utf8').catch(() => '');
        if (text.trim() === String(process.pid)) await unlink(lockPath(repo)).catch(() => undefined);
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (await serverRunning(repo)) throw new UsageError('the app server is running on this repo; stop it first (the clean-up commits a report)');
      await unlink(lockPath(repo)).catch(() => undefined); // stale
    }
  }
  throw new UsageError('could not take the server lock; is another clean-up running?');
}

/**
 * The store may be shared with other clones of the data repo (other machines,
 * other users of one bucket), and the clean-up only sees THIS clone's records,
 * proposals and queued uploads. Refuse unless this clone is level with its
 * upstream, so at least everything pushed is known here. No upstream: warn.
 */
export async function assertLevelWithUpstream(repo: string): Promise<void> {
  let upstream: string;
  try {
    upstream = (await git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim();
  } catch {
    say('this data repo has no upstream: the clean-up assumes this is the only clone that uses this blob store');
    return;
  }
  const remote = upstream.split('/')[0] ?? 'origin';
  try {
    await git(repo, ['fetch', '--quiet', remote]);
  } catch (err) {
    throw new UsageError(`could not fetch ${remote} to check this clone is up to date (${(err as Error).message.split('\n')[0]}); nothing was deleted`);
  }
  const [ahead, behind] = (await git(repo, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`])).trim().split(/\s+/).map(Number);
  if (ahead || behind) {
    throw new UsageError(
      `this clone is ${ahead ?? 0} commit(s) ahead of and ${behind ?? 0} behind ${upstream}; pull and push first. The clean-up only knows this clone's records, so other clones must have pushed their work (nothing was deleted)`,
    );
  }
  say(`level with ${upstream}. Note: proposals and queued uploads that exist only in other clones are invisible here`);
}
