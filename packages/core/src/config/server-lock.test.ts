import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lockHolderAlive, parseServerLock, processStartTime, serverLockContent } from './server-lock.js';

const hasProc = existsSync(`/proc/${process.pid}/stat`);
const DEAD_PID = 2 ** 22 - 7; // above Linux's pid_max default and macOS's 99998

describe('server lock holder', () => {
  it('parses "<pid>" (older versions, macOS) and "<pid> <start>"', () => {
    expect(parseServerLock('123\n')).toEqual({ pid: 123, start: null });
    expect(parseServerLock('8 4711')).toEqual({ pid: 8, start: '4711' });
    expect(parseServerLock('')).toBeNull();
    expect(parseServerLock('0')).toBeNull();
    expect(parseServerLock('abc')).toBeNull();
    expect(parseServerLock('8 4711 extra')).toBeNull();
  });

  it('a running pid without a start time is alive; a gone pid is not', () => {
    expect(lockHolderAlive({ pid: process.pid, start: null })).toBe(true);
    expect(lockHolderAlive({ pid: DEAD_PID, start: null })).toBe(false);
  });

  it('writes the start time where /proc has it, else the pid alone', () => {
    const content = serverLockContent();
    if (hasProc) expect(content).toMatch(new RegExp(`^${process.pid} \\d+$`));
    else expect(content).toBe(String(process.pid));
    expect(parseServerLock(content)?.pid).toBe(process.pid);
  });

  it.skipIf(!hasProc)('Linux: a recycled pid (same number, other start time) is not the lock holder', () => {
    const start = processStartTime(process.pid);
    expect(start).toMatch(/^\d+$/);
    expect(lockHolderAlive({ pid: process.pid, start: start! })).toBe(true);
    // A container recreated by Unraid: the old lock says pid N started at T; pid N now is another process.
    expect(lockHolderAlive({ pid: process.pid, start: String(Number(start) + 1) })).toBe(false);
  });
});
