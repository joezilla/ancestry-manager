import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git, gitInit } from '@ancestry-manager/core';
import { buildServerContext } from '../context.js';

/** Story 29.4 AC2/AC8 — at start the data repo's checkout must be on main. */
describe('start-up checkout check', () => {
  let repo: string;
  const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-startup-29-4-'));
    await gitInit(repo);
    await writeFile(path.join(repo, 'notes.md'), 'first\n');
    await git(repo, ['add', 'notes.md']);
    await git(repo, [...G, 'commit', '-q', '-m', 'start']);
    await git(repo, ['checkout', '-q', '-b', 'test']);
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('refuses to start on another branch with uncommitted changes, and leaves it as it was', async () => {
    await writeFile(path.join(repo, 'notes.md'), 'changed, not committed\n');
    await expect(buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 })).rejects.toThrow(/check out main first/);
    expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('test');
    expect(existsSync(path.join(repo, 'notes.md'))).toBe(true);
    expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('M notes.md');
    // the server lock was released: a second try gets the same answer, not "already running"
    await expect(buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 })).rejects.toThrow(/check out main first/);
  });

  it('moves a clean checkout on another branch to main and starts', async () => {
    const ctx = await buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 });
    try {
      expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
      expect((await git(repo, ['branch', '--list', 'test'])).trim()).not.toBe('');
    } finally {
      ctx.branches?.closeAll();
      ctx.index.close();
      ctx.releaseLock?.();
    }
  });
  it('review 29.2: logs how many local branches are named snap/… (shadowed by snapshots), without names', async () => {
    await git(repo, ['checkout', '-q', 'main']);
    await git(repo, ['branch', 'snap/alt-brandt']);
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, new Writable({ write: (c, _e, cb) => { lines.push(String(c)); cb(); } }));
    const ctx = await buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0, logger });
    try {
      const line = lines.map((l) => JSON.parse(l) as { msg: string; count?: number }).find((l) => l.msg.includes('named snap/'));
      expect(line?.count).toBe(1);
      expect(lines.join('\n')).not.toContain('alt-brandt');
    } finally {
      ctx.branches?.closeAll();
      ctx.index.close();
      ctx.releaseLock?.();
    }
  });
});
