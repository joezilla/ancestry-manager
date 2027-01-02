import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, renameSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPreOtletEnvNames, otletEnvName, resetEnvNameWarningsForTests } from './env-names.js';
import {
  CONFIG_FILE_NAME,
  ConfigPathError,
  LEGACY_STATE_DIR_NAME,
  PRE_OTLET_CONFIG_FILE_NAME,
  PRE_OTLET_STATE_DIR_NAME,
  PRE_OTLET_STATE_TOMBSTONE,
  StatePathError,
  configFilePath,
  migrateStateFolderName,
  repoStateDir,
  resetStateOwnerCacheForTests,
  serverLockPath,
  stateDir,
} from './paths.js';
import { loadSettingsSnapshot, resolvePushIntervalMinutes } from './settings.js';

/** Names from before the rename to Otlet: env variables, the settings file and the state folder. */
describe('old ANCESTRY_* environment names', () => {
  beforeEach(() => resetEnvNameWarningsForTests());

  it('are copied to their OTLET_* names with one warning each, naming no value', () => {
    const env: Record<string, string | undefined> = { ANCESTRY_S3_BUCKET: 'secret-bucket', ANCESTRY_PORT: '3001', PATH: '/bin' };
    const warn = vi.fn();
    const report = applyPreOtletEnvNames(env, warn);
    expect(env.OTLET_S3_BUCKET).toBe('secret-bucket');
    expect(env.OTLET_PORT).toBe('3001');
    expect(report.copied.map((c) => c.from)).toEqual(['ANCESTRY_PORT', 'ANCESTRY_S3_BUCKET']);
    expect(warn).toHaveBeenCalledTimes(2);
    for (const [message] of warn.mock.calls) {
      expect(message).toMatch(/ANCESTRY_\w+ is an old name; rename it to OTLET_\w+/);
      expect(message).not.toMatch(/secret-bucket|3001/);
    }
  });

  it('lose to the new name when both are set, with a warning', () => {
    const env: Record<string, string | undefined> = { ANCESTRY_GIT_NAME: 'old', OTLET_GIT_NAME: 'new' };
    const warn = vi.fn();
    const report = applyPreOtletEnvNames(env, warn);
    expect(env.OTLET_GIT_NAME).toBe('new');
    expect(report.ignored).toEqual([{ from: 'ANCESTRY_GIT_NAME', to: 'OTLET_GIT_NAME' }]);
    expect(warn.mock.calls[0]![0]).toMatch(/ANCESTRY_GIT_NAME is an old name and is ignored because OTLET_GIT_NAME is set/);
  });

  it('an earlier copy with the same value (the container entrypoint) still gets the rename warning', () => {
    const env: Record<string, string | undefined> = { ANCESTRY_AUTH: 'on', OTLET_AUTH: 'on' };
    const warn = vi.fn();
    expect(applyPreOtletEnvNames(env, warn).copied).toEqual([{ from: 'ANCESTRY_AUTH', to: 'OTLET_AUTH' }]);
    expect(warn.mock.calls[0]![0]).toMatch(/rename it to OTLET_AUTH/);
  });

  it('treat an empty value as unset on either side, as the rest of the app does', () => {
    const env: Record<string, string | undefined> = { ANCESTRY_S3_BUCKET: 'old-bucket', OTLET_S3_BUCKET: '', ANCESTRY_GIT_NAME: '', ANCESTRY_PORT: '  ', OTLET_PORT: '1' };
    const warn = vi.fn();
    const report = applyPreOtletEnvNames(env, warn);
    expect(env.OTLET_S3_BUCKET).toBe('old-bucket');
    expect(report.copied).toEqual([{ from: 'ANCESTRY_S3_BUCKET', to: 'OTLET_S3_BUCKET' }]);
    expect(report.ignored).toEqual([]);
    expect(env.OTLET_GIT_NAME).toBeUndefined();
    expect(env.OTLET_PORT).toBe('1');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/ANCESTRY_S3_BUCKET is an old name; rename it/);
  });

  it('warn once per name, however often the copy runs', () => {
    const warn = vi.fn();
    applyPreOtletEnvNames({ ANCESTRY_PERF: '1' }, warn);
    applyPreOtletEnvNames({ ANCESTRY_PERF: '1' }, warn);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('leave everything else alone', () => {
    const env: Record<string, string | undefined> = { ANCESTRY_: 'x', ANCESTRYX: 'y', OTLET_PORT: '1' };
    expect(applyPreOtletEnvNames(env, vi.fn())).toEqual({ copied: [], ignored: [] });
    expect(env).toEqual({ ANCESTRY_: 'x', ANCESTRYX: 'y', OTLET_PORT: '1' });
    expect(otletEnvName('ANCESTRY_STATE_DIR')).toBe('OTLET_STATE_DIR');
  });

  it('are taken over when @otlet/core loads, before any module reads them', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.env.ANCESTRY_TX_WRITE_CONCURRENCY = '3';
    process.env.ANCESTRY_STATE_DIR = '/tmp/otlet-env-probe';
    try {
      vi.resetModules();
      // with-transaction.ts reads its setting at module load: a fresh load shows the copy ran first.
      await import('../index.js');
      const { TX_WRITE_CONCURRENCY } = await import('../transaction/with-transaction.js');
      expect(TX_WRITE_CONCURRENCY).toBe(3);
      expect(process.env.OTLET_STATE_DIR).toBe('/tmp/otlet-env-probe');
      const err = stderr.mock.calls.map((c) => String(c[0])).join('');
      expect(err).toContain('ANCESTRY_TX_WRITE_CONCURRENCY is an old name; rename it to OTLET_TX_WRITE_CONCURRENCY');
      expect(err).toContain('ANCESTRY_STATE_DIR is an old name');
      expect(err).not.toContain('/tmp/otlet-env-probe');
    } finally {
      stderr.mockRestore();
      for (const k of ['ANCESTRY_TX_WRITE_CONCURRENCY', 'ANCESTRY_STATE_DIR', 'OTLET_TX_WRITE_CONCURRENCY', 'OTLET_STATE_DIR']) delete process.env[k];
      vi.resetModules();
    }
  }, 30_000);
});

describe('the settings file under its old name', () => {
  let dir: string;
  beforeEach(async () => {
    resetStateOwnerCacheForTests();
    dir = await mkdtemp(path.join(tmpdir(), 'otlet-config-name-'));
  });
  afterEach(async () => rm(dir, { recursive: true, force: true }));

  it('is read when there is no .otlet.toml, and never renamed', async () => {
    await writeFile(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME), 'data_repo_root = "/x"\n');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(configFilePath({ OTLET_CONFIG_DIR: dir })).toBe(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME));
      expect(configFilePath({ OTLET_CONFIG_DIR: dir })).toBe(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME));
      expect(stderr).toHaveBeenCalledTimes(1);
      expect(String(stderr.mock.calls[0]![0])).toMatch(/old name; rename it to \.otlet\.toml/);
    } finally {
      stderr.mockRestore();
    }
    expect(existsSync(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME))).toBe(true);
  });

  it('is refused when a different .otlet.toml is there too', async () => {
    await writeFile(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME), 'data_repo_root = "/old"\n');
    await writeFile(path.join(dir, CONFIG_FILE_NAME), 'data_repo_root = "/new"\n');
    expect(() => configFilePath({ OTLET_CONFIG_DIR: dir })).toThrow(ConfigPathError);
    expect(() => configFilePath({ OTLET_CONFIG_DIR: dir })).toThrow(/keep one/);
  });

  it('is not ambiguous when it is an identical copy of .otlet.toml: the new one is read', async () => {
    await writeFile(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME), 'data_repo_root = "/x"\n');
    await writeFile(path.join(dir, CONFIG_FILE_NAME), 'data_repo_root = "/x"\n');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(configFilePath({ OTLET_CONFIG_DIR: dir })).toBe(path.join(dir, CONFIG_FILE_NAME));
      expect(String(stderr.mock.calls[0]![0])).toMatch(/identical copy/);
    } finally {
      stderr.mockRestore();
    }
  });

  it('is named in settings errors when it is the file read', async () => {
    await writeFile(path.join(dir, PRE_OTLET_CONFIG_FILE_NAME), 'push_interval_minutes = 0\n');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const snap = await loadSettingsSnapshot({ OTLET_CONFIG_DIR: dir });
      expect(() => resolvePushIntervalMinutes(snap, {})).toThrow(/push_interval_minutes in \.ancestry-manager\.toml/);
    } finally {
      stderr.mockRestore();
    }
  });

  it('plays no part when only the new file is there', async () => {
    await writeFile(path.join(dir, CONFIG_FILE_NAME), '');
    expect(configFilePath({ OTLET_CONFIG_DIR: dir })).toBe(path.join(dir, CONFIG_FILE_NAME));
  });
});

describe('the state folder under its old name', () => {
  let repo: string;
  let stderr: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    resetStateOwnerCacheForTests();
    repo = await mkdtemp(path.join(tmpdir(), 'otlet-state-name-'));
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(async () => {
    stderr.mockRestore();
    await rm(repo, { recursive: true, force: true });
  });
  const oldDir = () => path.join(repo, PRE_OTLET_STATE_DIR_NAME);
  const newDir = () => path.join(repo, LEGACY_STATE_DIR_NAME);

  it('is renamed once, with its contents, on the first state path asked for', async () => {
    await mkdir(oldDir());
    await writeFile(path.join(oldDir(), 'auth.db'), 'users');
    await writeFile(path.join(oldDir(), 'server.lock'), '999999999 1');
    expect(stateDir(repo, {})).toBe(newDir());
    expect(statSync(oldDir()).isFile()).toBe(true);
    expect(await readFile(path.join(newDir(), 'auth.db'), 'utf8')).toBe('users');
    expect(serverLockPath(repo)).toBe(path.join(newDir(), 'server.lock'));
    expect(stderr.mock.calls.map((c) => String(c[0])).join('')).toMatch(/renamed the state folder \.ancestry-manager-state\/ to \.otlet-state\//);
  });

  it('is renamed by the lock path too (a state folder set elsewhere still has the repo’s own lock folder)', async () => {
    await mkdir(oldDir());
    expect(repoStateDir(repo)).toBe(newDir());
    expect(existsSync(newDir())).toBe(true);
    expect(statSync(oldDir()).isDirectory()).toBe(false);
  });

  it('leaves a file at the old path so an older version cannot start there; the new version reads it as no old folder', async () => {
    execFileSync('git', ['init', '-q'], { cwd: repo });
    await mkdir(oldDir());
    migrateStateFolderName(repo);
    expect(await readFile(oldDir(), 'utf8')).toBe(PRE_OTLET_STATE_TOMBSTONE);
    expect(PRE_OTLET_STATE_TOMBSTONE).toMatch(/delete this file, rename \.otlet-state\/ back/);
    // What an older version does first: create its state folder and lock.
    expect(() => mkdirSync(oldDir(), { recursive: true })).toThrow(/EEXIST/);
    expect(() => mkdirSync(path.join(oldDir(), 'x'), { recursive: true })).toThrow();
    // Kept out of `git status`.
    expect(await readFile(path.join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain(`/${PRE_OTLET_STATE_DIR_NAME}\n`);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' })).not.toContain(PRE_OTLET_STATE_DIR_NAME);
    // The next start (a new process) sees no old folder, not "both".
    resetStateOwnerCacheForTests();
    expect(stateDir(repo, {})).toBe(newDir());
    expect(serverLockPath(repo)).toBe(path.join(newDir(), 'server.lock'));
  });

  it('moves an OTLET_STATE_DIR set inside the old folder to the same place under the new one', async () => {
    await mkdir(path.join(oldDir(), 'x'), { recursive: true });
    await writeFile(path.join(oldDir(), 'x', 'auth.db'), 'users');
    const dir = stateDir(repo, { OTLET_STATE_DIR: path.join(oldDir(), 'x') });
    expect(realpathSync(dir)).toBe(realpathSync(path.join(newDir(), 'x')));
    expect(await readFile(path.join(dir, 'auth.db'), 'utf8')).toBe('users');
    expect(stderr.mock.calls.map((c) => String(c[0])).join('')).toMatch(/OTLET_STATE_DIR points into \.ancestry-manager-state\//);
  });

  it('is refused when both folders exist, and nothing moves', async () => {
    await mkdir(oldDir());
    await mkdir(newDir());
    await writeFile(path.join(oldDir(), 'auth.db'), 'a');
    expect(() => stateDir(repo, {})).toThrow(StatePathError);
    expect(() => serverLockPath(repo)).toThrow(/cannot tell which one is current/);
    expect(existsSync(path.join(oldDir(), 'auth.db'))).toBe(true);
  });

  it('is refused while an older version still runs on it (live pid in its server lock)', async () => {
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)']);
    try {
      await mkdir(oldDir());
      await writeFile(path.join(oldDir(), 'server.lock'), String(other.pid));
      expect(() => migrateStateFolderName(repo)).toThrow(new RegExp(`older version of the app \\(pid ${other.pid}\\) is running`));
      expect(() => migrateStateFolderName(repo)).toThrow(/If no older version is running .* delete .*server\.lock/);
      expect(existsSync(oldDir())).toBe(true);
      expect(existsSync(newDir())).toBe(false);
    } finally {
      other.kill();
    }
  });

  it('tells git where the branch worktrees inside it went', async () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repo, 'branch', 'dev');
    await mkdir(path.join(oldDir(), 'worktrees', 'dev'), { recursive: true });
    git(repo, 'worktree', 'add', '-q', path.join(oldDir(), 'worktrees', 'dev', 'tree'), 'dev');
    migrateStateFolderName(repo);
    const list = git(repo, 'worktree', 'list', '--porcelain');
    expect(list).toContain(path.join(realpathSync(newDir()), 'worktrees', 'dev', 'tree'));
    expect(list).not.toContain('prunable');
    expect(git(path.join(newDir(), 'worktrees', 'dev', 'tree'), 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('dev');
  });

  it('repairs branch worktrees after the folder was renamed by hand, once, and then leaves them alone', async () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repo, 'branch', 'dev');
    await mkdir(path.join(oldDir(), 'worktrees', 'dev'), { recursive: true });
    git(repo, 'worktree', 'add', '-q', path.join(oldDir(), 'worktrees', 'dev', 'tree'), 'dev');
    renameSync(oldDir(), newDir());
    expect(git(repo, 'worktree', 'list', '--porcelain')).toContain('prunable');
    migrateStateFolderName(repo);
    const list = git(repo, 'worktree', 'list', '--porcelain');
    expect(list).toContain(path.join(realpathSync(newDir()), 'worktrees', 'dev', 'tree'));
    expect(list).not.toContain('prunable');
    resetStateOwnerCacheForTests();
    expect(() => migrateStateFolderName(repo)).not.toThrow();
  });

  it('does nothing when only the new folder exists, or neither', async () => {
    expect(() => migrateStateFolderName(repo)).not.toThrow();
    expect(existsSync(newDir())).toBe(false);
    await mkdir(newDir());
    resetStateOwnerCacheForTests();
    expect(stateDir(repo, {})).toBe(newDir());
    expect(stderr).not.toHaveBeenCalled();
  });
});
