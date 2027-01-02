import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { git, gitBytes, gitEnv, REPO_REDIRECTING_GIT_ENV } from './exec.js';
import { TEST_GIT } from './test-repo.js';

/**
 * Every core git call means "the repo at cwd": variables a hook, IDE task or
 * wrapper leaves set (GIT_DIR and friends) must not redirect it to another
 * repository, index or object store (a restore could act on the live repo).
 */

const saved = new Map<string, string | undefined>();
const setEnv = (key: string, value: string): void => {
  if (!saved.has(key)) saved.set(key, process.env[key]);
  process.env[key] = value;
};
afterEach(() => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  saved.clear();
});

let base: string;
let target: string;
let decoy: string;
beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'ancestry-git-env-'));
  target = path.join(base, 'target');
  decoy = path.join(base, 'decoy');
  for (const [repo, file] of [
    [target, 'target.txt'],
    [decoy, 'decoy.txt'],
  ] as const) {
    await git(base, ['init', '-q', '-b', 'main', repo]);
    await writeFile(path.join(repo, file), 'x\n');
    await git(repo, ['add', '-A']);
    await git(repo, [...TEST_GIT, 'commit', '-q', '-m', file]);
  }
});
afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('gitEnv', () => {
  it('lists the variables that redirect git elsewhere', () => {
    expect([...REPO_REDIRECTING_GIT_ENV].sort()).toEqual(
      ['GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX', 'GIT_WORK_TREE'].sort(),
    );
  });

  it('drops every redirecting variable, keeps the rest, and never prompts; literal pathspecs', () => {
    for (const k of REPO_REDIRECTING_GIT_ENV) setEnv(k, path.join(decoy, '.git'));
    setEnv('ANCESTRY_TEST_KEEP_ME', 'kept');
    const env = gitEnv();
    for (const k of REPO_REDIRECTING_GIT_ENV) expect(env[k], k).toBeUndefined();
    expect(env.ANCESTRY_TEST_KEEP_ME).toBe('kept');
    expect(env.PATH).toBe(process.env.PATH);
    expect(env).toMatchObject({ GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' });
    // A copy: the process environment itself is untouched.
    expect(process.env.GIT_DIR).toBe(path.join(decoy, '.git'));
  });

  it('git() acts on the repo at cwd even when GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE point at another', async () => {
    setEnv('GIT_DIR', path.join(decoy, '.git'));
    setEnv('GIT_WORK_TREE', decoy);
    setEnv('GIT_INDEX_FILE', path.join(decoy, '.git', 'index'));
    expect(await git(target, ['ls-files'])).toBe('target.txt');
    expect((await gitBytes(target, ['ls-files'])).toString()).toBe('target.txt\n');
    expect(await git(target, ['log', '-1', '--format=%s'])).toBe('target.txt');
  });

  it('paths are literal: a file named with glob characters matches only itself', async () => {
    // A repo of its own: the shared `target` stays exactly one committed file for the other tests.
    const repo = path.join(base, 'literal');
    await git(base, ['init', '-q', '-b', 'main', repo]);
    await writeFile(path.join(repo, '[ab].txt'), 'glob\n');
    await writeFile(path.join(repo, 'a.txt'), 'a\n');
    await git(repo, ['add', '--', '[ab].txt']);
    expect((await git(repo, ['diff', '--cached', '--name-only'])).split('\n')).toEqual(['[ab].txt']);
  });

  it('an explicit env from the caller still applies (after the clean-up)', async () => {
    const idx = path.join(base, 'private-index');
    await git(target, ['read-tree', 'HEAD'], { env: { GIT_INDEX_FILE: idx } });
    expect(await git(target, ['ls-files'], { env: { GIT_INDEX_FILE: idx } })).toBe('target.txt');
  });
});
