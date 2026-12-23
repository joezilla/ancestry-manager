import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { gitAdd, gitCommit, gitInit, gitRestorePaths } from './commit.js';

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

  it('restores only its own paths: modified → HEAD, new → gone, others untouched', async () => {
    await writeFile(path.join(repo, 'people', 'a.md'), 'a dirty\n');
    await writeFile(path.join(repo, 'people', 'new.md'), 'new\n');
    await gitAdd(repo, ['people/a.md', 'people/new.md']);
    // Another writer's pending files: one staged, one only on disk.
    await mkdir(path.join(repo, 'staging', 'B1'), { recursive: true });
    await writeFile(path.join(repo, 'staging', 'B1', 'x.md'), 'pending\n');
    await writeFile(path.join(repo, 'people', 'b.md'), 'b edited by someone else\n');
    await gitAdd(repo, ['people/b.md']);

    await gitRestorePaths(repo, ['people/a.md', 'people/new.md']);

    expect(await readFile(path.join(repo, 'people', 'a.md'), 'utf8')).toBe('a v1\n');
    expect(existsSync(path.join(repo, 'people', 'new.md'))).toBe(false);
    expect(await readFile(path.join(repo, 'staging', 'B1', 'x.md'), 'utf8')).toBe('pending\n');
    expect(await readFile(path.join(repo, 'people', 'b.md'), 'utf8')).toBe('b edited by someone else\n');
    const status = await git(repo, ['status', '--porcelain']);
    expect(status).toContain('M  people/b.md');
    expect(status).toContain('?? staging/');
    expect(status).not.toContain('people/a.md');
    expect(status).not.toContain('people/new.md');
  });

  it('is a no-op for an empty list and tolerates paths that never existed', async () => {
    await expect(gitRestorePaths(repo, [])).resolves.toBeUndefined();
    await expect(gitRestorePaths(repo, ['people/never.md'])).resolves.toBeUndefined();
  });
});
