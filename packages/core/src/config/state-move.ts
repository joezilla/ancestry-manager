import Database from 'better-sqlite3';
import { chmod, copyFile, lstat, mkdir, open, readFile, readdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from './paths.js';

/**
 * Story 28.2 — move a state folder to a new place (`pnpm state:move`,
 * server-deployment-spec §5). The old folder is renamed, never deleted, so a
 * mistake is recoverable; the owner deletes it.
 *
 * SQLite databases are copied with `VACUUM INTO` (the WAL is folded in and the
 * copy is consistent) and checked with `integrity_check`; other files are
 * copied with their mode and checked by size. `server.lock` is not copied.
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
  /** Where the old folder now is. */
  movedAside: string;
  databases: number;
  files: number;
  bytes: number;
}

/** The pid in `<state>/server.lock` when that process is alive, else null. */
export async function liveServerPid(state: string): Promise<number | null> {
  let raw: string;
  try {
    raw = (await readFile(path.join(state, 'server.lock'), 'utf8')).trim();
  } catch {
    return null;
  }
  const pid = Number.parseInt(raw, 10);
  if (!Number.isFinite(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM' ? pid : null;
  }
}

const SQLITE_SIDECAR = /-(wal|shm|journal)$/;

async function isSqlite(file: string): Promise<boolean> {
  if (!file.endsWith('.db')) return false;
  try {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(16);
      await fh.read(buf, 0, 16, 0);
      return buf.toString('latin1') === 'SQLite format 3\u0000';
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

export async function moveStateDir(args: { dataRepoRoot: string; to: string; env?: Record<string, string | undefined>; now?: () => Date }): Promise<StateMoveResult> {
  const env = args.env ?? process.env;
  const from = stateDir(args.dataRepoRoot, env);
  if (!path.isAbsolute(args.to)) throw new StateMoveError('--to must be an absolute path');
  // The target must satisfy the same rules as ANCESTRY_STATE_DIR.
  const to = stateDir(args.dataRepoRoot, { ANCESTRY_STATE_DIR: args.to });
  if (path.resolve(from) === path.resolve(to)) throw new StateMoveError('the state folder is already there');
  const fromStat = await stat(from).catch(() => null);
  if (!fromStat?.isDirectory()) throw new StateMoveError(`there is no state folder at ${from}`);
  const pid = await liveServerPid(from);
  if (pid !== null) throw new StateMoveError(`a server is running on this state folder (pid ${pid}); stop it first`);
  const existing = await readdir(to).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? null : Promise.reject(err)));
  if (existing && existing.length > 0) throw new StateMoveError(`${to} is not empty`);
  await mkdir(to, { recursive: true, mode: 0o700 });

  let databases = 0;
  let files = 0;
  let bytes = 0;
  const walk = async (rel: string): Promise<void> => {
    const src = path.join(from, rel);
    for (const name of await readdir(src)) {
      const r = path.join(rel, name);
      const s = path.join(from, r);
      const d = path.join(to, r);
      const st = await lstat(s);
      if (st.isSymbolicLink()) throw new StateMoveError(`the state folder holds a symbolic link (${r}); move it by hand`);
      if (st.isDirectory()) {
        await mkdir(d, { recursive: true, mode: st.mode & 0o777 });
        await walk(r);
        continue;
      }
      if (rel === '' && name === 'server.lock') continue;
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
      await copyFile(s, d);
      await chmod(d, st.mode & 0o777);
      const ds = await stat(d);
      if (ds.size !== st.size) throw new StateMoveError(`the copy of ${r} has the wrong size; the old folder is untouched`);
      files += 1;
      bytes += st.size;
    }
  };
  await walk('');
  const stamp = (args.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const movedAside = `${from}.moved-${stamp}`;
  await rename(from, movedAside);
  return { from, to, movedAside, databases, files, bytes };
}
