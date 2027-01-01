import Database from 'better-sqlite3';
import { git } from '../git/exec.js';
import { chmod, copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { lockHolderAlive, parseServerLock, serverLockContent } from './server-lock.js';
import { STATE_OWNER_FILE, isInsideOrEqual, realpathDeepSync, serverLockPath, stateDir } from './paths.js';

/**
 * Story 28.2 — move a state folder to a new place (`pnpm state:move`,
 * server-deployment-spec §5). The old folder is renamed, never deleted, so a
 * mistake is recoverable; the owner deletes it.
 *
 * - SQLite databases (found by their header) are copied with `VACUUM INTO`
 *   (the WAL is folded in, the copy is consistent) and checked with
 *   `integrity_check`; other files are copied with their mode, checked by size.
 * - The repo's server lock is held for the whole move, so a server can't
 *   start halfway (28.2 review).
 * - On failure, what this run created in the target is removed again; the old
 *   folder is untouched.
 */

export class StateMoveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StateMoveError';
  }
}

export interface StateMoveResult {
  from: string;
  to: string;
  /** Where the old folder now is; null when it could not be renamed (copy done; see `warning`). */
  movedAside: string | null;
  databases: number;
  files: number;
  bytes: number;
  warning?: string;
}

/** The pid in a lock file when that process is alive, else null. */
export async function liveLockPid(lockFile: string): Promise<number | null> {
  let raw: string;
  try {
    raw = (await readFile(lockFile, 'utf8')).trim();
  } catch {
    return null;
  }
  const holder = parseServerLock(raw);
  return holder && lockHolderAlive(holder) ? holder.pid : null;
}

const SQLITE_SIDECAR = /-(wal|shm|journal)$/;

async function isSqlite(file: string): Promise<boolean> {
  try {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(16);
      const { bytesRead } = await fh.read(buf, 0, 16, 0);
      return bytesRead === 16 && buf.toString('latin1') === 'SQLite format 3\u0000';
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

async function takeLock(lockFile: string): Promise<() => Promise<void>> {
  await mkdir(path.dirname(lockFile), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockFile, serverLockContent(), { flag: 'wx' });
      return async () => {
        await unlink(lockFile).catch(() => undefined);
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const pid = await liveLockPid(lockFile);
      if (pid !== null) throw new StateMoveError(`a server is running on this data repo (pid ${pid}); stop it first`);
      await unlink(lockFile).catch(() => undefined); // stale lock after a crash
    }
  }
  throw new StateMoveError('could not take the server lock');
}

export async function moveStateDir(args: { dataRepoRoot: string; to: string; env?: Record<string, string | undefined>; now?: () => Date }): Promise<StateMoveResult> {
  const env = args.env ?? process.env;
  const from = stateDir(args.dataRepoRoot, env);
  if (!path.isAbsolute(args.to)) throw new StateMoveError('--to must be an absolute path');
  // The target must satisfy the same rules as ANCESTRY_STATE_DIR (without recording an owner yet).
  const to = path.resolve(args.to);
  stateDir(args.dataRepoRoot, { ANCESTRY_STATE_DIR: path.join(to, '.probe-not-created') });
  const fromReal = realpathDeepSync(from);
  const toReal = realpathDeepSync(to);
  if (isInsideOrEqual(toReal, fromReal) || isInsideOrEqual(fromReal, toReal)) {
    throw new StateMoveError('the new state folder must not be inside the current one, or contain it');
  }
  const fromStat = await stat(from).catch(() => null);
  if (!fromStat?.isDirectory()) throw new StateMoveError(`there is no state folder at ${from}`);
  const toStat = await stat(to).catch(() => null);
  if (toStat && !toStat.isDirectory()) throw new StateMoveError(`${to} exists and is not a folder`);
  const existing = toStat ? await readdir(to) : [];
  if (existing.length > 0) throw new StateMoveError(`${to} is not empty`);

  const release = await takeLock(serverLockPath(args.dataRepoRoot));
  const created: string[] = []; // top-level entries this run created in `to`, for cleanup
  const createdTo = !toStat;
  let databases = 0;
  let files = 0;
  let bytes = 0;
  const trees: string[] = []; // clean branch worktrees left behind (removed once the copy is done)
  try {
    await mkdir(to, { recursive: true, mode: 0o700 });
    await chmod(to, fromStat.mode & 0o777);
    const walk = async (rel: string): Promise<void> => {
      for (const name of await readdir(path.join(from, rel))) {
        const r = path.join(rel, name);
        const s = path.join(from, r);
        const d = path.join(to, r);
        if (rel === '') {
          if (name === 'server.lock' || name === STATE_OWNER_FILE) continue; // per repo / re-recorded on first use
          created.push(d);
        }
        // Story 29.4 — a branch worktree is a checkout, not state: it is not
        // copied (reopened from git on next use); one with uncommitted changes stops the move.
        if (name === 'tree' && /^worktrees[\\/][0-9a-f]{12}$/.test(rel)) {
          const dirty = (await git(s, ['status', '--porcelain', '--untracked-files=all']).catch(() => '')).trim();
          if (dirty) throw new StateMoveError(`a branch folder (${r}) has uncommitted changes; commit or discard them first (nothing was changed)`);
          trees.push(s);
          continue;
        }
        const st = await lstat(s);
        if (st.isSymbolicLink()) throw new StateMoveError(`the state folder holds a symbolic link (${r}); move it by hand`);
        if (st.isDirectory()) {
          await mkdir(d, { recursive: true, mode: st.mode & 0o777 });
          await walk(r);
          continue;
        }
        if (SQLITE_SIDECAR.test(name) && (await isSqlite(s.replace(SQLITE_SIDECAR, '')))) continue;
        if (await isSqlite(s)) {
          const db = new Database(s, { readonly: true, fileMustExist: true });
          try {
            db.prepare('VACUUM INTO ?').run(d);
          } finally {
            db.close();
          }
          await chmod(d, st.mode & 0o777);
          const copy = new Database(d, { readonly: true, fileMustExist: true });
          try {
            const ok = copy.pragma('integrity_check', { simple: true });
            if (ok !== 'ok') throw new StateMoveError(`the copy of ${r} failed its integrity check; the old folder is untouched`);
          } finally {
            copy.close();
          }
          databases += 1;
          continue;
        }
        // Copy into a 0600 file first so a secret is never readable by others, then set the real mode.
        const fh = await open(d, 'wx', 0o600);
        await fh.close();
        await copyFile(s, d);
        await chmod(d, st.mode & 0o777);
        if ((await stat(d)).size !== st.size) throw new StateMoveError(`the copy of ${r} has the wrong size; the old folder is untouched`);
        files += 1;
        bytes += st.size;
      }
    };
    await walk('');
  } catch (err) {
    for (const p of created) await rm(p, { recursive: true, force: true }).catch(() => undefined);
    if (createdTo) await rm(to, { recursive: true, force: true }).catch(() => undefined);
    await release();
    if (err instanceof StateMoveError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    throw new StateMoveError(`the copy failed (${code ?? (err as Error).message}); nothing was changed in the old folder`);
  }

  // Story 29.4 review — unregister the old worktrees now, so a branch can reopen
  // at the new folder even if the old one can't be renamed below (git refuses a
  // branch that is still checked out somewhere else).
  for (const t of trees) await git(args.dataRepoRoot, ['worktree', 'remove', '--force', t]).catch(() => undefined);

  const stamp = (args.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const aside = `${from}.moved-${stamp}`;
  let movedAside: string | null = aside;
  let warning: string | undefined;
  try {
    await rename(from, aside);
  } catch (err) {
    movedAside = null;
    warning = `the copy is complete, but the old folder could not be renamed (${(err as NodeJS.ErrnoException).code ?? 'error'}); rename or remove ${from} by hand before starting the server`;
  }
  // Story 29.4 — the old worktrees moved aside with the folder: forget them in git.
  await git(args.dataRepoRoot, ['worktree', 'prune']).catch(() => undefined);
  await release();
  return { from, to, movedAside, databases, files, bytes, ...(warning ? { warning } : {}) };
}
