/**
 * Story 26.4 — shared setup for the blob maintenance commands: the data repo
 * (`--repo`), the configured store (environment or `[blob_store]` in the
 * app's `.ancestry-manager.toml`), the server lock and the upstream check.
 */
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ENTITY_DIRECTORIES, STATE_DIR_GITIGNORE, UpstreamFetchError, notOnMainReason, loadBlobStoreConfigFromSettings, noUpstreamMessage, serverLockPath, notLevelMessage, openConfiguredBlobStore, remoteTipsForGc, remoteTipsUnreadMessage, upstreamStatus, type ConfiguredBlobStore, type RemoteTips } from '@ancestry-manager/core';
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
  const configured = await openConfiguredBlobStore({ config: await loadBlobStoreConfigFromSettings(process.env, APP_ROOT), dataRepoRoot: repo });
  if (!configured) throw new UsageError('no blob store is configured (set ANCESTRY_BLOB_DRIVER or [blob_store]); binaries are in git, nothing to do');
  return { repo, configured };
}

const lockPath = (repo: string): string => serverLockPath(repo);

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
  // Story 26.7: a fresh clone has no state folder yet; create it ignoring
  // itself, as the server does.
  const state = path.dirname(lockPath(repo));
  await mkdir(state, { recursive: true });
  await writeFile(path.join(state, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockPath(repo), String(process.pid), { flag: 'wx' });
      return async () => {
        const text = await readFile(lockPath(repo), 'utf8').catch(() => '');
        if (text.trim() === String(process.pid)) await unlink(lockPath(repo)).catch(() => undefined);
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (await serverRunning(repo)) throw new UsageError('the app server is running on this repo; stop it first');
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
 * (The check itself lives in core, shared with the web maintenance screen.)
 */
/**
 * Level with the upstream, or throw. Review 29.10: answers the remote's branch
 * and tag tips (their files count as used; release the private refs after the
 * delete); refuses when some can't be read.
 */
export async function assertLevelWithUpstream(repo: string): Promise<RemoteTips> {
  // Story 31.2: another branch hides the records used only on main.
  const offMain = await notOnMainReason(repo);
  if (offMain) throw new UsageError(offMain);
  let status;
  try {
    status = await upstreamStatus(repo);
  } catch (err) {
    if (err instanceof UpstreamFetchError) throw new UsageError(`${err.message}; nothing was deleted`);
    throw err;
  }
  if (status.upstream === null) {
    if (status.remotes) throw new UsageError(noUpstreamMessage(status.reason));
    say('this data repo has no remotes: the clean-up assumes this is the only clone that uses this blob store');
    return { tips: [], unread: 0, remote: null, release: async () => undefined };
  }
  if (!status.level) throw new UsageError(notLevelMessage(status));
  say(`level with ${status.upstream}. Note: proposals and queued uploads that exist only in other clones are invisible here`);
  let tips: RemoteTips;
  try {
    tips = await remoteTipsForGc(repo);
  } catch (err) {
    throw new UsageError(`could not list or fetch the remote's branches and tags (${(err as Error).message.split('\n')[0]}); nothing was deleted`);
  }
  if (tips.unread > 0) {
    await tips.release();
    throw new UsageError(remoteTipsUnreadMessage(tips.unread, tips.remote));
  }
  say(`read ${tips.tips.length} branch and tag tip(s) on the remote: files used there count as used`);
  return tips;
}
