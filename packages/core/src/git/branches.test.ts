import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { git } from './exec.js';
import { readIndexHead, writeIndexHead } from './sync.js';
import { BranchError, branchStatus, catchUpLocalIndex, notOnMainReason, resetBranchToMain, switchBranch } from './branches.js';
import { onCommitted } from '../transaction/commit-listeners.js';

/** Story 31.2 — the working branch: switch, create from main, reset to main. */
const C = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
const PL = (n: number) => `PL-01AAAAAAAAAAAAAAAAAAAAAA${String(n).padStart(2, '0')}`;

function placeFile(id: string, name: string): string {
  return `---\nid: ${id}\ntype: place\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\nname: ${name}\n---\n\nbody\n`;
}

describe('working branch', () => {
  let repo: string;
  let index: IndexDatabase;
  const has = (id: string) => index.db.prepare('SELECT id FROM entities WHERE id = ?').get(id) !== undefined;
  const head = async () => (await git(repo, ['rev-parse', 'HEAD'])).trim();

  const commitPlace = async (id: string, name: string, msg = name) => {
    await mkdir(path.join(repo, 'places'), { recursive: true });
    await writeFile(path.join(repo, 'places', `${id}.md`), placeFile(id, name));
    await git(repo, ['add', '-A']);
    await git(repo, [...C, 'commit', '-q', '-m', msg]);
  };
  /** As the app does: write, commit, and index the entity. */
  const appWrite = async (id: string, name: string) => {
    await commitPlace(id, name);
    await rebuildIndex(index, repo);
  };

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-branch-'));
    await git(repo, ['init', '-q', '-b', 'main']);
    await commitPlace(PL(1), 'Köln');
    index = await IndexDatabase.openInMemory();
    await rebuildIndex(index, repo);
    await writeIndexHead(repo, await head());
  });
  afterEach(async () => {
    index.close();
    await rm(repo, { recursive: true, force: true });
  });

  it('creates dev from main; its writes vanish on main and come back on dev', async () => {
    let s = await switchBranch(repo, index, 'dev', { create: true });
    expect(s.current).toBe('dev');
    await appWrite(PL(2), 'Test place');
    s = await branchStatus(repo);
    expect(s.branches).toEqual([
      { name: 'main', ahead: 0, behind: 0 },
      { name: 'dev', ahead: 1, behind: 0 },
    ]);

    await switchBranch(repo, index, 'main');
    expect(has(PL(1))).toBe(true);
    expect(has(PL(2))).toBe(false);
    expect(await readIndexHead(repo)).toBe(await head());

    await switchBranch(repo, index, 'dev');
    expect(has(PL(2))).toBe(true);
  });

  it('reset to main throws the branch’s changes away and keeps a ref to undo it', async () => {
    await switchBranch(repo, index, 'dev', { create: true });
    await appWrite(PL(2), 'Test place');
    const devTip = await head();
    const r = await resetBranchToMain(repo, index, 'dev', () => new Date('2026-12-30T10:00:00Z'));
    expect(r.current).toBe('dev');
    expect(r.branches.find((b) => b.name === 'dev')).toEqual({ name: 'dev', ahead: 0, behind: 0 });
    expect(has(PL(2))).toBe(false);
    expect(r.discarded_ref).toBe('refs/discarded/dev/2026-12-30T10-00-00-000Z');
    expect((await git(repo, ['rev-parse', r.discarded_ref!])).trim()).toBe(devTip);
    expect(await head()).toBe((await git(repo, ['rev-parse', 'main'])).trim());
  });

  it('refuses: main is never reset; only the branch in use; bad or taken names; unknown branches', async () => {
    await expect(resetBranchToMain(repo, index, 'main')).rejects.toThrow(/never reset/);
    await switchBranch(repo, index, 'dev', { create: true });
    await switchBranch(repo, index, 'main');
    await expect(resetBranchToMain(repo, index, 'dev')).rejects.toThrow(/not the branch in use/);
    await expect(switchBranch(repo, index, '-x', { create: true })).rejects.toBeInstanceOf(BranchError);
    await expect(switchBranch(repo, index, 'a b', { create: true })).rejects.toThrow(/not a usable branch name/);
    await expect(switchBranch(repo, index, 'bad..name', { create: true })).rejects.toThrow(/not a usable branch name/);
    await expect(switchBranch(repo, index, 'dev', { create: true })).rejects.toThrow(/already exists/);
    await expect(switchBranch(repo, index, 'nope')).rejects.toThrow(/no branch named/);
  });

  it('refuses to switch with uncommitted changes or an open batch', async () => {
    await switchBranch(repo, index, 'dev', { create: true });
    await writeFile(path.join(repo, 'places', `${PL(1)}.md`), placeFile(PL(1), 'changed'));
    await expect(switchBranch(repo, index, 'main')).rejects.toThrow(/uncommitted change/);
    await git(repo, ['checkout', '--', '.']);
    await mkdir(path.join(repo, 'staging', 'batch-1'), { recursive: true });
    await writeFile(path.join(repo, 'staging', 'batch-1', 'r.md'), 'x');
    await expect(switchBranch(repo, index, 'main')).rejects.toThrow(/batch is still open/);
    await expect(resetBranchToMain(repo, index, 'dev')).rejects.toThrow(/batch is still open/);
  });

  it('tells the live-update listeners what changed', async () => {
    await switchBranch(repo, index, 'dev', { create: true });
    await appWrite(PL(2), 'Test place');
    const seen: string[] = [];
    const off = onCommitted(repo, (info) => seen.push(`${info.operation}:${info.changes.map((c) => `${c.op} ${c.id}`).join(',')}`));
    await switchBranch(repo, index, 'main');
    off();
    expect(seen).toEqual([`branch-switch:delete ${PL(2)}`]);
  });

  it('local start: records HEAD the first time, then catches up after a checkout by hand', async () => {
    await rm(path.join(repo, '.ancestry-manager-state', 'index-head'), { force: true });
    expect(await catchUpLocalIndex(repo, index)).toEqual({ action: 'recorded' });
    expect(await catchUpLocalIndex(repo, index)).toEqual({ action: 'none' });
    await git(repo, ['checkout', '-q', '-b', 'dev']);
    await commitPlace(PL(3), 'By hand');
    expect(has(PL(3))).toBe(false);
    expect(await catchUpLocalIndex(repo, index)).toEqual({ action: 'refreshed', paths: 1 });
    expect(has(PL(3))).toBe(true);
  });

  it('blob clean-up waits for main', async () => {
    expect(await notOnMainReason(repo)).toBeNull();
    await switchBranch(repo, index, 'dev', { create: true });
    expect(await notOnMainReason(repo)).toMatch(/on branch "dev"/);
  });
});
