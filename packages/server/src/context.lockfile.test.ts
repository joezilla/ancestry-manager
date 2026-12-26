// Single-writer enforcement tests — covers `acquireServerLock()` in context.ts.
//
// Three cases that match the diagnostic flow for the
// "MCP from Claude Desktop can read but not write" failure:
//   1. Happy path — acquire, release, re-acquire.
//   2. Concurrent open rejected — second acquire from a forked child fails
//      while the parent holds the lock.
//   3. Stale lock auto-recovery — a lockfile containing a dead PID is
//      silently overwritten.

import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { acquireServerLock } from './context.js';

describe('acquireServerLock (single-writer enforcement)', () => {
  let dataRepoRoot: string;

  beforeEach(async () => {
    dataRepoRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-lockfile-'));
  });
  afterEach(async () => {
    await rm(dataRepoRoot, { recursive: true, force: true });
  });

  it('happy path: acquire + release + re-acquire succeeds', async () => {
    const lockPath = path.join(dataRepoRoot, '.ancestry-manager-state', 'server.lock');

    const release1 = await acquireServerLock(dataRepoRoot);
    expect(existsSync(lockPath)).toBe(true);
    const recordedPid = Number.parseInt(await readFile(lockPath, 'utf8'), 10);
    expect(recordedPid).toBe(process.pid);

    release1();
    expect(existsSync(lockPath)).toBe(false);

    // Re-acquire — must succeed cleanly.
    const release2 = await acquireServerLock(dataRepoRoot);
    expect(existsSync(lockPath)).toBe(true);
    release2();
    expect(existsSync(lockPath)).toBe(false);
  });

  it('a lock holding our own pid is a leftover from a killed run (container restart) and is taken over', async () => {
    const lockPath = path.join(dataRepoRoot, '.ancestry-manager-state', 'server.lock');
    await mkdir(path.dirname(lockPath), { recursive: true });
    await writeFile(lockPath, String(process.pid));
    const release = await acquireServerLock(dataRepoRoot);
    expect(Number.parseInt(await readFile(lockPath, 'utf8'), 10)).toBe(process.pid);
    release();
  });

  it('release is idempotent — calling twice is safe', async () => {
    const release = await acquireServerLock(dataRepoRoot);
    release();
    expect(() => release()).not.toThrow();
  });

  it('concurrent open rejected: second acquire throws with the holder PID + path', async () => {
    const release = await acquireServerLock(dataRepoRoot);
    try {
      await expect(acquireServerLock(dataRepoRoot)).rejects.toThrow(
        /ancestry-manager server is already running \(pid \d+\) against data_repo_root=/,
      );
      // The error message must include the actual data_repo_root so the
      // user can immediately tell which repo the conflict is on.
      await expect(acquireServerLock(dataRepoRoot)).rejects.toThrow(dataRepoRoot);
    } finally {
      release();
    }
  });

  it('concurrent open from a child process is rejected by the parent', async () => {
    // Fork a child that acquires the lock and signals readiness, then idles.
    // Parent attempts to acquire the same lock and must be rejected.
    const helperPath = fileURLToPath(new URL('./context.lockfile.test-helper.mjs', import.meta.url));
    // Write the helper inline so the test is self-contained — vitest copies
    // the directory but doesn't bundle ESM helpers.
    await writeFile(
      helperPath,
      [
        "import { acquireServerLock } from './context.js';",
        'const dataRepoRoot = process.argv[2];',
        'const release = await acquireServerLock(dataRepoRoot);',
        "process.send?.({ status: 'locked', pid: process.pid });",
        "process.on('SIGTERM', () => { release(); process.exit(0); });",
        "process.on('message', (msg) => { if (msg === 'release') { release(); process.exit(0); } });",
        '',
      ].join('\n'),
      'utf8',
    );

    // The helper imports the BUILT `./context.js` from this same directory.
    // Resolve through tsx so the .ts source loads under test.
    //
    // Resolve tsx to an ABSOLUTE URL rather than passing the bare specifier
    // `--import tsx`. Node resolves bare `--import` specifiers relative to the
    // child's cwd, and `tsx` is only installed in packages/server/node_modules
    // — so the bare form silently fails (child exits 1) whenever vitest runs
    // from the repo root, and only works when cwd is inside this package.
    const tsxUrl = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const child = fork(helperPath, [dataRepoRoot], {
      execArgv: ['--import', tsxUrl],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    // Capture the child's stderr so a premature exit reports WHY, instead of
    // just surfacing an opaque exit code.
    let childStderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      childStderr += chunk.toString();
    });

    try {
      const childPid: number = await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('child did not signal locked')), 5_000);
        child.once('message', (msg: { status: string; pid: number }) => {
          clearTimeout(t);
          if (msg.status === 'locked') resolve(msg.pid);
          else reject(new Error(`unexpected child message: ${JSON.stringify(msg)}`));
        });
        child.once('error', reject);
        child.once('exit', (code) => {
          clearTimeout(t);
          reject(
            new Error(
              `child exited prematurely with code ${code}${
                childStderr ? `\nchild stderr:\n${childStderr}` : ''
              }`,
            ),
          );
        });
      });

      // Parent attempts to acquire — must reject with the child's PID in
      // the message.
      await expect(acquireServerLock(dataRepoRoot)).rejects.toThrow(
        new RegExp(`already running \\(pid ${childPid}\\)`),
      );
    } finally {
      // Clean shutdown of the helper.
      if (child.connected) child.send('release');
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2_000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
      await rm(helperPath, { force: true });
    }
  }, 15_000);

  it('stale lock auto-recovery: a lockfile with a dead PID is silently overwritten', async () => {
    const lockDir = path.join(dataRepoRoot, '.ancestry-manager-state');
    const lockPath = path.join(lockDir, 'server.lock');
    await mkdir(lockDir, { recursive: true });

    // PID 999999 is well above the default Linux/macOS pid_max (~32768 / ~99998),
    // so it's effectively guaranteed-dead. process.kill(999999, 0) throws ESRCH.
    writeFileSync(lockPath, '999999');

    const release = await acquireServerLock(dataRepoRoot);
    try {
      const recordedPid = Number.parseInt(await readFile(lockPath, 'utf8'), 10);
      expect(recordedPid).toBe(process.pid);
    } finally {
      release();
    }
    expect(existsSync(lockPath)).toBe(false);
  });

  it('stale lock auto-recovery: an unparseable lockfile is silently overwritten', async () => {
    const lockDir = path.join(dataRepoRoot, '.ancestry-manager-state');
    const lockPath = path.join(lockDir, 'server.lock');
    await mkdir(lockDir, { recursive: true });
    writeFileSync(lockPath, 'not-a-pid');

    const release = await acquireServerLock(dataRepoRoot);
    try {
      const recordedPid = Number.parseInt(await readFile(lockPath, 'utf8'), 10);
      expect(recordedPid).toBe(process.pid);
    } finally {
      release();
    }
  });
});
