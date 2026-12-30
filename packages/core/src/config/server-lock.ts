/**
 * Who holds a data repo's server lock (`.ancestry-manager-state/server.lock`)?
 *
 * The lock records the holder's pid and, on Linux, the process's start time
 * (field 22 of /proc/<pid>/stat, in clock ticks since boot): "<pid> <start>".
 * A pid alone isn't enough in a container: every container numbers its
 * processes from 1, so after a recreate (Unraid's Update, `docker rm -f`) a
 * leftover lock's pid often belongs to some other process in the new container,
 * and the server refused to start. With the start time, a recycled pid is told
 * apart from the process that wrote the lock.
 *
 * A plain "<pid>" lock (older versions, macOS) is still read: pid only.
 */
import { readFileSync } from 'node:fs';

/** Start time of a process from /proc (Linux), or null where there is no /proc. */
export function processStartTime(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // "pid (comm) state ppid …": comm may hold spaces and parentheses, so split after the last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const start = fields[19]; // field 22 overall; fields[0] is field 3 (state)
    return start && /^\d+$/.test(start) ? start : null;
  } catch {
    return null;
  }
}

/** The text this process writes into a lock it takes. */
export function serverLockContent(pid: number = process.pid): string {
  const start = processStartTime(pid);
  return start ? `${pid} ${start}` : String(pid);
}

export interface ServerLockHolder {
  pid: number;
  /** Start time recorded in the lock, if any. */
  start: string | null;
}

/** Parse a lock file's text; null when it isn't a lock this app wrote. */
export function parseServerLock(raw: string): ServerLockHolder | null {
  const m = /^(\d+)(?:\s+(\d+))?\s*$/.exec(raw.trim());
  if (!m) return null;
  const pid = Number.parseInt(m[1]!, 10);
  if (!Number.isFinite(pid) || pid <= 0) return null;
  return { pid, start: m[2] ?? null };
}

/**
 * Is the process that wrote this lock still running? A different start time
 * for the same pid means the pid was recycled: the writer is gone.
 */
export function lockHolderAlive(holder: ServerLockHolder): boolean {
  try {
    process.kill(holder.pid, 0);
  } catch (err) {
    // ESRCH → gone; EPERM → exists under another user: count it as alive.
    if ((err as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  if (holder.start !== null) {
    const now = processStartTime(holder.pid);
    if (now !== null && now !== holder.start) return false;
  }
  return true;
}
