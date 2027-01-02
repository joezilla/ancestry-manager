import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';
import { buildTemplate, copyTemplate, makeTestRepo, plumbingCommit, templatePathsIn, type TestRepo } from './test-repo.js';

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

  it('plumbingCommit refuses a branch that is checked out (its working tree would not follow)', async () => {
    const main = await repo.head();
    await expect(plumbingCommit(repo.root, 'main', { 'x.md': 'x\n' }, 'x')).rejects.toThrow(/main is checked out/);
    expect(await repo.head()).toBe(main);
  });

  it('copyTemplate refuses a copy that still names the template (a remote URL, a symlink), and leaves no folder', async () => {
    const other = await mkdtemp(path.join(tmpdir(), 'ancestry-template-other-'));
    try {
      await git(other, ['init', '-q', '--bare']);
      await git(repo.root, ['remote', 'add', 'origin', path.join(repo.root, 'nowhere.git')]);
      await expect(copyTemplate(repo.root)).rejects.toThrow(/still names the template in \.git\/config/);
      // Re-pointed by the caller's fix: accepted.
      const copy = await copyTemplate(repo.root, undefined, async (dir) => {
        await git(dir, ['remote', 'set-url', 'origin', other]);
      });
      await rm(copy, { recursive: true, force: true });
      await git(repo.root, ['remote', 'remove', 'origin']);
      await symlink(path.join(repo.root, 'people'), path.join(repo.root, 'link-back'));
      expect(await templatePathsIn(repo.root, repo.root)).toEqual(['link-back']);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it('buildTemplate: dispose removes the folder and fails when a test wrote into the template; a failed build leaves nothing', async () => {
    const kept = await buildTemplate('ancestry-template-test-', async (dir) => writeFile(path.join(dir, 'a.txt'), 'a\n'));
    await expect(kept.dispose()).resolves.toBeUndefined();
    const changed = await buildTemplate('ancestry-template-test-', async (dir) => writeFile(path.join(dir, 'a.txt'), 'a\n'));
    await writeFile(path.join(changed.dir, 'a.txt'), 'changed\n');
    await expect(changed.dispose()).rejects.toThrow(/was changed by a test/);
    await expect(lstat(changed.dir)).rejects.toMatchObject({ code: 'ENOENT' });
    let built = '';
    await expect(
      buildTemplate('ancestry-template-test-', async (dir) => {
        built = dir;
        throw new Error('build failed');
      }),
    ).rejects.toThrow('build failed');
    expect(built).not.toBe('');
    await expect(lstat(built)).rejects.toMatchObject({ code: 'ENOENT' });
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
      // The image itself is not touched by the copy's writes: the next copy starts from it again.
      const again = await IndexDatabase.openInMemoryFrom(image);
      expect(count(again)).toBe(1);
      again.close();
    } finally {
      copy.close();
    }
  });

  it('openInMemoryFrom runs the schema on the copy (a table the image lacks is created); snapshot refuses a file-backed index', async () => {
    const seeded = await IndexDatabase.openInMemory();
    seeded.db.exec('DROP TABLE entity_tags');
    const copy = await IndexDatabase.openInMemoryFrom(seeded.snapshot());
    seeded.close();
    try {
      expect(copy.db.prepare("SELECT name FROM sqlite_master WHERE name = 'entity_tags'").get()).toBeDefined();
    } finally {
      copy.close();
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-index-file-'));
    const onDisk = await IndexDatabase.open(path.join(dir, 'index.db'));
    try {
      expect(() => onDisk.snapshot()).toThrow(/only an in-memory index/);
    } finally {
      onDisk.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
