import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SANDBOX_MARKER,
  SafetyError,
  assertSafePrepareTarget,
  assertSafeSandbox,
  expandHome,
  overlaps,
  parseRunShDataRepoRoots,
  parseTomlDataRepoRoot,
  protectedRepoPaths,
} from './safety.js';

describe('perf load-test safety guard (Story 25.1)', () => {
  let root: string;
  let realRepo: string;
  let sandbox: string;
  let appRoot: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'perf-safety-')));
    realRepo = path.join(root, 'real-data');
    sandbox = path.join(root, 'sandbox');
    appRoot = path.join(root, 'app');
    await mkdir(realRepo);
    await mkdir(sandbox);
    await mkdir(appRoot);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const marker = (source: string) =>
    JSON.stringify({
      source,
      created_at: '2026-12-23T00:00:00.000Z',
      skip_attachments: true,
      index_rebuild_ms: 1,
      indexed: 1,
      index_errors: 0,
      staging_rebuild_ms: 1,
    });

  it('parses the configured data repo from .ancestry-manager.toml and every run.sh assignment', () => {
    expect(parseTomlDataRepoRoot('data_repo_root = "/x/data"\ngit_identity_name = "A"')).toBe('/x/data');
    expect(parseTomlDataRepoRoot("data_repo_root = '../data'")).toBe('../data');
    expect(parseTomlDataRepoRoot('nothing here')).toBeNull();
    expect(
      parseRunShDataRepoRoots(
        'set -e\nexport ANCESTRY_DATA_REPO_ROOT=~/src/data\nANCESTRY_DATA_REPO_ROOT="$HOME/My Data" pnpm dev\n',
      ),
    ).toEqual(['~/src/data', '$HOME/My Data']);
  });

  it('expands ~, $HOME and ${HOME}', () => {
    const home = os.homedir();
    expect(expandHome('~/a')).toBe(path.join(home, 'a'));
    expect(expandHome('$HOME/a')).toBe(`${home}/a`);
    expect(expandHome('${HOME}/a')).toBe(`${home}/a`);
  });

  it('detects overlap in both directions', () => {
    expect(overlaps('/a/b', '/a/b')).toBe(true);
    expect(overlaps('/a/b/c', '/a/b')).toBe(true);
    expect(overlaps('/a', '/a/b')).toBe(true);
    expect(overlaps('/a/bc', '/a/b')).toBe(false);
  });

  it('resolves a relative toml data_repo_root against the app root, not the cwd', async () => {
    await writeFile(path.join(appRoot, '.ancestry-manager.toml'), 'data_repo_root = "../real-data"\n');
    const paths = await protectedRepoPaths(appRoot, {});
    expect(paths).toEqual([realRepo]);
  });

  it('protects run.sh paths even when they do not exist on disk', async () => {
    await writeFile(path.join(appRoot, 'run.sh'), `export ANCESTRY_DATA_REPO_ROOT=${root}/not-yet-there\n`);
    expect(await protectedRepoPaths(appRoot, {})).toEqual([path.join(root, 'not-yet-there')]);
  });

  it('refuses a directory without the marker (exit code 2)', async () => {
    const err = await assertSafeSandbox(sandbox, []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SafetyError);
    expect((err as SafetyError).exitCode).toBe(2);
    expect((err as Error).message).toContain('marker');
  });

  it('refuses an invalid or incomplete marker with exit code 2', async () => {
    await writeFile(path.join(sandbox, SANDBOX_MARKER), '{not json');
    await expect(assertSafeSandbox(sandbox, [])).rejects.toBeInstanceOf(SafetyError);
    await writeFile(path.join(sandbox, SANDBOX_MARKER), '{}');
    await expect(assertSafeSandbox(sandbox, [])).rejects.toThrow(/incomplete/);
  });

  it('refuses the configured data repo, or a sandbox inside it, even with a marker', async () => {
    await writeFile(path.join(realRepo, SANDBOX_MARKER), marker(sandbox));
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    await expect(assertSafeSandbox(realRepo, protectedPaths)).rejects.toThrow(/configured data repo/);
    const nested = path.join(realRepo, 'perf');
    await mkdir(nested);
    await writeFile(path.join(nested, SANDBOX_MARKER), marker(root));
    await expect(assertSafeSandbox(nested, protectedPaths)).rejects.toThrow(/inside the configured data repo/);
  });

  it('accepts a separate marked sandbox and returns its marker', async () => {
    await writeFile(path.join(sandbox, SANDBOX_MARKER), marker(realRepo));
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    const m = await assertSafeSandbox(sandbox, protectedPaths);
    expect(m.skip_attachments).toBe(true);
  });

  it('refuses to prepare into a protected, nested, source or non-empty directory', async () => {
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    await expect(assertSafePrepareTarget(realRepo, protectedPaths)).rejects.toThrow(/lies inside|is, contains/);
    await expect(assertSafePrepareTarget(path.join(realRepo, 'tmp-sandbox'), protectedPaths)).rejects.toBeInstanceOf(
      SafetyError,
    );
    const other = path.join(root, 'other-source');
    await expect(assertSafePrepareTarget(path.join(other, 'x'), [], other)).rejects.toBeInstanceOf(SafetyError);
    await writeFile(path.join(sandbox, 'x'), 'x');
    await expect(assertSafePrepareTarget(sandbox, protectedPaths)).rejects.toThrow(/not empty/);
    await expect(assertSafePrepareTarget(path.join(root, 'new-dir'), protectedPaths, realRepo)).resolves.toBeUndefined();
  });
});
