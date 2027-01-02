import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';
import { copyTemplate, makeTestRepo, plumbingCommit, type TestRepo } from './test-repo.js';

/** The fixture helpers other tests trust: a plumbing commit is a normal commit, a template copy is independent. */
describe('test fixtures', () => {
  let repo: TestRepo;
  beforeEach(async () => {
    repo = await makeTestRepo();
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('plumbingCommit: a new branch starts at main, later commits stack, main and the working tree are untouched', async () => {
    const main = await repo.head();
    const first = await plumbingCommit(repo.root, 'side', { 'places/a.md': 'A\n' }, 'add a');
    const second = await plumbingCommit(repo.root, 'side', { 'places/b.md': 'B\n', 'places/a.md': 'A2\n' }, 'add b');
    expect((await git(repo.root, ['rev-list', '--parents', '-n', '1', first])).split(' ')).toEqual([first, main]);
    expect((await git(repo.root, ['rev-list', '--parents', '-n', '1', second])).split(' ')).toEqual([second, first]);
    expect(await git(repo.root, ['show', 'side:places/a.md'])).toBe('A2');
    expect(await git(repo.root, ['show', 'side:places/b.md'])).toBe('B');
    // The parent's files are kept.
    expect(await git(repo.root, ['ls-tree', '-r', '--name-only', 'side'])).toContain('people/');
    expect(await git(repo.root, ['log', '-1', '--format=%s', 'side'])).toBe('add b');
    expect(await repo.head()).toBe(main);
    expect(await git(repo.root, ['status', '--porcelain'])).toBe('');
  });

  it('plumbingCommit: `from` picks the start of a new branch', async () => {
    const start = await repo.head();
    await repo.write('P-01AAAAAAAAAAAAAAAAAAAAAA02', 'Reppot');
    const c = await plumbingCommit(repo.root, 'old-base', { 'x.md': 'x\n' }, 'x', { from: start });
    expect((await git(repo.root, ['rev-parse', `${c}^`])).trim()).toBe(start);
  });

  it('copyTemplate: the copy is a working repo of its own', async () => {
    const copy = await copyTemplate(repo.root);
    try {
      expect(await git(copy, ['rev-parse', 'HEAD'])).toBe(await repo.head());
      await plumbingCommit(copy, 'only-in-copy', { 'c.md': 'c\n' }, 'c');
      await expect(git(repo.root, ['rev-parse', '--verify', '--quiet', 'refs/heads/only-in-copy'])).rejects.toThrow();
      expect(await readFile(path.join(copy, 'people', 'P-01AAAAAAAAAAAAAAAAAAAAAA01.md'), 'utf8')).toContain('Testburg');
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  });

  it('IndexDatabase.snapshot / openInMemoryFrom: an independent copy with the same rows', async () => {
    const image = repo.index.snapshot();
    const copy = await IndexDatabase.openInMemoryFrom(image);
    try {
      const count = (idx: IndexDatabase) => (idx.db.prepare('SELECT count(*) AS c FROM entities').get() as { c: number }).c;
      expect(count(copy)).toBe(1);
      copy.db.prepare('DELETE FROM entities').run();
      expect(count(copy)).toBe(0);
      expect(count(repo.index)).toBe(1);
      expect(copy.db.pragma('foreign_keys', { simple: true })).toBe(1);
    } finally {
      copy.close();
    }
  });
});
