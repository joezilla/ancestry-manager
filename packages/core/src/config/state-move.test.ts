import Database from 'better-sqlite3';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateMoveError, moveStateDir } from './state-move.js';

/** Story 28.2 — `state:move` (server-deployment-spec §5). */
describe('moveStateDir', () => {
  let base: string;
  let repo: string;
  let legacy: string;
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'ancestry-state-move-'));
    repo = path.join(base, 'repo');
    legacy = path.join(repo, '.ancestry-manager-state');
    await mkdir(path.join(legacy, 'blob-outbox', 'ab'), { recursive: true });
    await writeFile(path.join(legacy, '.gitignore'), '*\n');
    await writeFile(path.join(legacy, 'mcp-http.json'), '{"x":1}\n', { mode: 0o600 });
    await writeFile(path.join(legacy, 'blob-outbox', 'ab', 'queued'), 'not yet uploaded');
    const db = new Database(path.join(legacy, 'auth.db'));
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE t (v TEXT); INSERT INTO t VALUES (\'kept\');');
    db.close();
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('copies databases and files, checks them, and keeps the old folder aside', async () => {
    const to = path.join(base, 'state');
    const r = await moveStateDir({ dataRepoRoot: repo, to, env: {}, now: () => new Date('2026-12-25T00:00:00Z') });
    expect(r).toMatchObject({ from: legacy, to, databases: 1, files: 3 });
    const db = new Database(path.join(to, 'auth.db'), { readonly: true });
    expect(db.prepare('SELECT v FROM t').get()).toEqual({ v: 'kept' });
    db.close();
    expect(await readFile(path.join(to, 'blob-outbox', 'ab', 'queued'), 'utf8')).toBe('not yet uploaded');
    expect((await stat(path.join(to, 'mcp-http.json'))).mode & 0o777).toBe(0o600);
    expect(r.movedAside).toBe(`${legacy}.moved-2026-12-25T00-00-00-000Z`);
    expect(await readdir(r.movedAside)).toContain('auth.db');
    await expect(stat(legacy)).rejects.toThrow();
  });

  it('does not copy server.lock or SQLite sidecar files', async () => {
    await writeFile(path.join(legacy, 'server.lock'), '999999999');
    const to = path.join(base, 'state');
    await moveStateDir({ dataRepoRoot: repo, to, env: {} });
    const names = await readdir(to);
    expect(names).not.toContain('server.lock');
    expect(names.some((n) => n.endsWith('-wal') || n.endsWith('-shm'))).toBe(false);
  });

  it('refuses while a live server holds the lock', async () => {
    await writeFile(path.join(legacy, 'server.lock'), String(process.pid));
    await expect(moveStateDir({ dataRepoRoot: repo, to: path.join(base, 'state'), env: {} })).rejects.toThrow(/server is running/);
  });

  it('refuses a non-empty target, a relative target and a target inside the repo', async () => {
    const to = path.join(base, 'busy');
    await mkdir(to);
    await writeFile(path.join(to, 'x'), 'x');
    await expect(moveStateDir({ dataRepoRoot: repo, to, env: {} })).rejects.toBeInstanceOf(StateMoveError);
    await expect(moveStateDir({ dataRepoRoot: repo, to: 'rel', env: {} })).rejects.toThrow(/absolute/);
    await expect(moveStateDir({ dataRepoRoot: repo, to: path.join(repo, 'state'), env: {} })).rejects.toThrow(/would be committed/);
  });

  it('refuses a target inside the current folder (would copy into itself)', async () => {
    await expect(moveStateDir({ dataRepoRoot: repo, to: path.join(legacy, 'new'), env: {} })).rejects.toThrow(/must not be inside/);
  });

  it('on a failed copy, removes what it created and leaves the old folder alone', async () => {
    await symlink(path.join(base, 'nowhere'), path.join(legacy, 'zz-link'));
    const to = path.join(base, 'state');
    await expect(moveStateDir({ dataRepoRoot: repo, to, env: {} })).rejects.toThrow(/symbolic link/);
    await expect(stat(to)).rejects.toThrow();
    expect(await readdir(legacy)).toContain('auth.db');
    await expect(stat(path.join(legacy, 'server.lock'))).rejects.toThrow(); // lock released
  });
});

describe('moveStateDir with branch worktrees (Story 29.4)', () => {
  it('skips clean branch checkouts, keeps their index files, prunes git; a dirty one stops the move', async () => {
    const { makeTestRepo } = await import('../git/test-repo.js');
    const { BranchPool } = await import('../git/branch-context.js');
    const { createBranch } = await import('../git/branches.js');
    const { git } = await import('../git/exec.js');
    const repo = await makeTestRepo();
    const base = await mkdtemp(path.join(tmpdir(), 'ancestry-state-move-wt-'));
    try {
      await createBranch(repo.root, 'dev');
      const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
      const ctx = await pool.open('dev');
      const key = path.basename(path.dirname(ctx.root));
      await writeFile(path.join(ctx.root, 'scratch.md'), 'x');
      await expect(moveStateDir({ dataRepoRoot: repo.root, to: path.join(base, 'a'), env: {} })).rejects.toThrow(/uncommitted changes/);
      await rm(path.join(ctx.root, 'scratch.md'));
      pool.closeAll();
      const to = path.join(base, 'b');
      await moveStateDir({ dataRepoRoot: repo.root, to, env: {} });
      expect((await readdir(path.join(to, 'worktrees', key))).sort()).toEqual(['.gitignore', 'index-head', 'index.db', 'ref']);
      expect((await git(repo.root, ['worktree', 'list', '--porcelain'])).match(/^worktree /gm)).toHaveLength(1);
    } finally {
      await repo.cleanup();
      await rm(base, { recursive: true, force: true });
    }
  });
});
