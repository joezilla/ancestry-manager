import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitError } from '@ancestry-manager/core';
import { UsageError, assertSafeImportTarget, fail, parseFlags, registerCliRedactionRoots } from './cli.js';
import { BackupError, clearRedactionRoots, redactText } from '@ancestry-manager/core';

/** Story 26.8 — CLI argument handling and the restore-target guard. */
describe('backup CLI', () => {
  it('parses known flags and rejects unknown ones or missing values', () => {
    expect(parseFlags(['--repo', 'a', '--out', 'b', '--allow-dirty'], { values: ['repo', 'out'], booleans: ['allow-dirty'] })).toEqual({
      values: { repo: 'a', out: 'b' },
      flags: new Set(['allow-dirty']),
    });
    expect(() => parseFlags(['--repo', 'a', '--force'], { values: ['repo'] })).toThrow(UsageError);
    expect(() => parseFlags(['--repo'], { values: ['repo'] })).toThrow('--repo needs a value');
    expect(() => parseFlags(['--repo', '--out', 'x'], { values: ['repo', 'out'] })).toThrow('--repo needs a value');
    expect(() => parseFlags(['stray'], { values: [] })).toThrow('unexpected argument stray');
    expect(parseFlags(['--repo=a b', '--out=--odd'], { values: ['repo', 'out'] }).values).toEqual({ repo: 'a b', out: '--odd' });
    expect(() => parseFlags(['--repo', 'a', '--repo', 'b'], { values: ['repo'] })).toThrow('more than once');
    expect(() => parseFlags(['--allow-dirty=yes'], { values: [], booleans: ['allow-dirty'] })).toThrow('takes no value');
  });

  describe('import target guard', () => {
    let root: string;
    let repo: string;
    beforeEach(async () => {
      root = await mkdtemp(path.join(tmpdir(), 'ancestry-backup-cli-'));
      repo = path.join(root, 'data');
      await mkdir(repo);
    });
    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    it('refuses the configured data repo, a folder inside it, and a parent of it', async () => {
      const env = { ANCESTRY_DATA_REPO_ROOT: repo };
      const appRoot = path.join(root, 'app'); // no toml, no run.sh
      await expect(assertSafeImportTarget(repo, env, appRoot)).rejects.toMatchObject({ code: 'usage' });
      await expect(assertSafeImportTarget(path.join(repo, 'restored'), env, appRoot)).rejects.toMatchObject({ code: 'usage' });
      await expect(assertSafeImportTarget(root, env, appRoot)).rejects.toMatchObject({ code: 'usage' });
      await expect(assertSafeImportTarget(path.join(root, 'restored'), env, appRoot)).resolves.toContain('restored');
    });

    it('also protects the data_repo_root of the app config', async () => {
      const appRoot = path.join(root, 'app');
      await mkdir(appRoot);
      await writeFile(path.join(appRoot, '.ancestry-manager.toml'), `data_repo_root = "${repo}"\n`);
      await expect(assertSafeImportTarget(path.join(repo, 'x'), {}, appRoot)).rejects.toMatchObject({ code: 'usage' });
    });
  });
});

/** Story 35.6 — an unexpected failure is printed without record ids, credentials, tokens or git argv. */
describe('fail() redaction', () => {
  it('redacts the stack of an unexpected error and summarises git errors', () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk));
      return true;
    });
    const before = process.exitCode;
    try {
      fail(new Error('could not read P-01JABCDEFGHJKMNPQRSTVWXYZ0 from https://reppot:pw123456@example.com/r.git amt_' + 'y'.repeat(40)), 'usage', 'test');
      fail(new GitError('push', 128, null, "fatal: could not read Username for 'https://example.com'\nP-01JABCDEFGHJKMNPQRSTVWXYZ0"), 'usage', 'test');
    } finally {
      spy.mockRestore();
      process.exitCode = before;
    }
    const out = lines.join('');
    expect(out).not.toContain('P-01JABCDEFGHJKMNPQRSTVWXYZ0');
    expect(out).not.toContain('pw123456');
    expect(out).not.toContain('yyyyyyyy');
    expect(out).toContain('[test] failed: git push failed (exit 128): fatal: could not read Username');
  });
});

/** Review 35.6 — the data repo a command names is redacted; parse errors and BackupErrors never quote the file. */
describe('fail() redaction: review 35.6', () => {
  afterEach(() => clearRedactionRoots());

  it('registers --repo / --data-repo / --to and ANCESTRY_DATA_REPO_ROOT as roots', () => {
    registerCliRedactionRoots(['node', 'x', '--repo', '/srv/reppot-family', '--to=/srv/reppot-copy'], { ANCESTRY_DATA_REPO_ROOT: '/srv/reppot-env' });
    for (const r of ['/srv/reppot-family', '/srv/reppot-copy', '/srv/reppot-env']) expect(redactText(`open ${r}/people/x.md`)).toBe('open <data-repo>/people/…');
  });

  it('a YAML error, a BackupError and a path in the named repo print without family data', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk));
      return true;
    });
    const before = process.exitCode;
    const argv = process.argv;
    process.argv = ['node', 'cli', '--repo', '/srv/reppot-family'];
    try {
      const { parseFrontmatter } = await import('@ancestry-manager/core');
      let yamlErr: unknown;
      try {
        parseFrontmatter('---\nname: x\n  bad: [Annelie Reppot\n---\n');
      } catch (e) {
        yamlErr = e;
      }
      fail(yamlErr, 'usage', 'test');
      fail(new BackupError('verification_failed', "/srv/reppot-family/people/Annelie Reppot.md can't be parsed"), 'usage', 'test');
      fail(new Error('read /srv/reppot-family/attachments/Annelie Reppot.pdf'), 'usage', 'test');
    } finally {
      process.argv = argv;
      spy.mockRestore();
      process.exitCode = before;
    }
    const out = lines.join('');
    expect(out).not.toContain('Reppot');
    expect(out).toContain('<data-repo>/');
  });
});

