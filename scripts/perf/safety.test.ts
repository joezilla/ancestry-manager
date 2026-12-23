import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SANDBOX_MARKER,
  SafetyError,
  assertSafePrepareTarget,
  assertSafeSandbox,
  parseRunShDataRepoRoot,
  parseTomlDataRepoRoot,
  protectedRepoPaths,
} from './safety.js';

describe('perf load-test safety guard (Story 25.1)', () => {
  let root: string;
  let realRepo: string;
  let sandbox: string;
  let appRoot: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'perf-safety-'));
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

  it('parses the configured data repo from .ancestry-manager.toml and run.sh', () => {
    expect(parseTomlDataRepoRoot('data_repo_root = "/x/data"\ngit_identity_name = "A"')).toBe('/x/data');
    expect(parseRunShDataRepoRoot('set -e\nexport ANCESTRY_DATA_REPO_ROOT=~/src/data\npnpm dev')).toBe('~/src/data');
    expect(parseTomlDataRepoRoot('nothing here')).toBeNull();
  });

  it('collects protected paths from env, toml and run.sh', async () => {
    await writeFile(path.join(appRoot, '.ancestry-manager.toml'), `data_repo_root = "${realRepo}"\n`);
    await writeFile(path.join(appRoot, 'run.sh'), `export ANCESTRY_DATA_REPO_ROOT=${realRepo}\n`);
    const paths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    expect(paths).toHaveLength(1);
  });

  it('refuses a directory without the marker (exit code 2)', async () => {
    const err = await assertSafeSandbox(sandbox, []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SafetyError);
    expect((err as SafetyError).exitCode).toBe(2);
    expect((err as Error).message).toContain('marker');
  });

  it('refuses the configured data repo even if it carries a marker', async () => {
    await writeFile(path.join(realRepo, SANDBOX_MARKER), marker(sandbox));
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    await expect(assertSafeSandbox(realRepo, protectedPaths)).rejects.toThrow(/configured data repo/);
  });

  it('accepts a marked sandbox and returns its marker', async () => {
    await writeFile(path.join(sandbox, SANDBOX_MARKER), marker(realRepo));
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    const m = await assertSafeSandbox(sandbox, protectedPaths);
    expect(m.skip_attachments).toBe(true);
  });

  it('refuses to prepare into a protected or non-empty directory', async () => {
    const protectedPaths = await protectedRepoPaths(appRoot, { ANCESTRY_DATA_REPO_ROOT: realRepo });
    await expect(assertSafePrepareTarget(realRepo, protectedPaths)).rejects.toThrow(/configured data repo/);
    await writeFile(path.join(sandbox, 'x'), 'x');
    await expect(assertSafePrepareTarget(sandbox, protectedPaths)).rejects.toThrow(/not empty/);
    await expect(assertSafePrepareTarget(path.join(root, 'new-dir'), protectedPaths)).resolves.toBeUndefined();
  });
});
