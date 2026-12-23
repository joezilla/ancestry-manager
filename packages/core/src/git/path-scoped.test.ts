import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { committablePaths, gitAdd, gitCommit, gitInit, restoreSnapshot, snapshotPaths } from './commit.js';

/**
 * Story 25.2 — commits and rollbacks touch only their own paths.
 * Real temporary git repos; git is never mocked.
 */
const ID = { name: 'Test User', email: 'test@example.com' };
const META = { operation: 'test', scope: 'test', summary: 'test', requestId: '01MAJ0000000000000000000AA', provenance: { kind: 'human' as const } };

describe('path-scoped git (Story 25.2)', () => {
  let repo: string;

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-pathscoped-'));
    await gitInit(repo);
    await mkdir(path.join(repo, 'people'));
    await writeFile(path.join(repo, 'people', 'a.md'), 'a v1\n');
    await writeFile(path.join(repo, 'people', 'b.md'), 'b v1\n');
    await gitAdd(repo, ['people/a.md', 'people/b.md']);
    await gitCommit(repo, META, ID);
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  const committedFiles = async (): Promise<string[]> =>
    (await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).split('\n').filter(Boolean);

  it('commits only the given paths and leaves another staged file staged', async () => {
    await writeFile(path.join(repo, 'people', 'a.md'), 'a v2\n');
    await writeFile(path.join(repo, 'other.md'), 'someone else\n');
    await gitAdd(repo, ['people/a.md', 'other.md']);
    await gitCommit(repo, META, ID, ['people/a.md']);
    expect(await committedFiles()).toEqual(['people/a.md']);
    const status = await git(repo, ['status', '--porcelain']);
    expect(status).toContain('A  other.md');
  });

  it('commits a deletion through a pathspec', async () => {
    await rm(path.join(repo, 'people', 'b.md'));
    await gitAdd(repo, ['people/b.md']);
    await gitCommit(repo, META, ID, ['people/b.md']);
    expect(await committedFiles()).toEqual(['people/b.md']);
    expect(await git(repo, ['ls-files'])).not.toContain('people/b.md');
  });

  it('restores a snapshot: earlier uncommitted contents come back, new files go, others are untouched', async () => {
    // Before the "transaction": another writer's pending (untracked) staging
    // file at a path this transaction will overwrite, and an uncommitted edit
    // of a tracked file.
    await mkdir(path.join(repo, 'staging', 'B1'), { recursive: true });
    await writeFile(path.join(repo, 'staging', 'B1', 'pending.md'), 'pending v1\n');
    await writeFile(path.join(repo, 'people', 'a.md'), 'a edited, not committed\n');
    const snap = await snapshotPaths(repo, ['staging/B1/pending.md', 'people/a.md', 'people/new.md']);

    // The "transaction" writes and stages all three, then fails.
    await writeFile(path.join(repo, 'staging', 'B1', 'pending.md'), 'approved by tx\n');
    await writeFile(path.join(repo, 'people', 'a.md'), 'a by tx\n');
    await writeFile(path.join(repo, 'people', 'new.md'), 'new by tx\n');
    await gitAdd(repo, ['staging/B1/pending.md', 'people/a.md', 'people/new.md']);
    // Someone else's staged change must survive.
    await writeFile(path.join(repo, 'people', 'b.md'), 'b staged by someone else\n');
    await gitAdd(repo, ['people/b.md']);

    await restoreSnapshot(repo, snap);

    expect(await readFile(path.join(repo, 'staging', 'B1', 'pending.md'), 'utf8')).toBe('pending v1\n');
    expect(await readFile(path.join(repo, 'people', 'a.md'), 'utf8')).toBe('a edited, not committed\n');
    expect(existsSync(path.join(repo, 'people', 'new.md'))).toBe(false);
    const status = await git(repo, ['status', '--porcelain']);
    expect(status).toContain('?? staging/');
    expect(status).toContain(' M people/a.md');
    expect(status).toContain('M  people/b.md');
    expect(status).not.toContain('people/new.md');
  });

  it('commits paths with glob characters literally', async () => {
    await writeFile(path.join(repo, 'people', 'scan1.md'), 'one\n');
    await writeFile(path.join(repo, 'people', 'scan[1].md'), 'bracket\n');
    await gitAdd(repo, ['people/scan1.md', 'people/scan[1].md']);
    await gitCommit(repo, META, ID, ['people/scan[1].md']);
    expect(await committedFiles()).toEqual(['people/scan[1].md']);
  });

  it('handles path lists longer than the command-line limit via stdin', async () => {
    const many = Array.from({ length: 150 }, (_, i) => `people/bulk-${i}.md`);
    for (const p of many) await writeFile(path.join(repo, p), `${p}\n`);
    await gitAdd(repo, many);
    await gitCommit(repo, META, ID, many);
    expect((await committedFiles()).length).toBe(150);
  });

  it('refuses to commit with an empty path list', async () => {
    await expect(gitCommit(repo, META, ID, [])).rejects.toThrow(/empty path list/);
  });

  it('committablePaths drops deleted paths git never tracked', async () => {
    await rm(path.join(repo, 'people', 'b.md'));
    expect(await committablePaths(repo, ['people/b.md', 'people/never.md', 'people/a.md'])).toEqual([
      'people/b.md',
      'people/a.md',
    ]);
  });

  it('snapshot restore is a no-op for an empty snapshot', async () => {
    await expect(restoreSnapshot(repo, new Map())).resolves.toBeUndefined();
  });
});
