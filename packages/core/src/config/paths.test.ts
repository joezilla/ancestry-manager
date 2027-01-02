import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigPathError, LEGACY_STATE_DIR_NAME, StatePathError, configDir, configFilePath, resetStateOwnerCacheForTests, serverLockPath, stateDir } from './paths.js';

/** Story 28.2 — config and state folder resolution (server-deployment-spec §5). */
describe('configDir', () => {
  it('defaults to the fallback (today: the start folder)', () => {
    expect(configDir({}, '/app')).toBe('/app');
    expect(configFilePath({}, '/app')).toBe(path.join('/app', '.otlet.toml'));
  });
  it('uses OTLET_CONFIG_DIR when set; an empty value counts as unset', () => {
    expect(configDir({ OTLET_CONFIG_DIR: '/config' }, '/app')).toBe('/config');
    expect(configDir({ OTLET_CONFIG_DIR: '  ' }, '/app')).toBe('/app');
  });
  it('refuses a relative OTLET_CONFIG_DIR', () => {
    expect(() => configDir({ OTLET_CONFIG_DIR: 'config' }, '/app')).toThrow(ConfigPathError);
  });
});

describe('stateDir', () => {
  const repo = '/data/repo';
  it('defaults to <repo>/.otlet-state (unchanged)', () => {
    expect(stateDir(repo, {})).toBe(path.join(repo, LEGACY_STATE_DIR_NAME));
    expect(stateDir(repo, { OTLET_STATE_DIR: '' })).toBe(path.join(repo, LEGACY_STATE_DIR_NAME));
  });
  it('uses OTLET_STATE_DIR outside the repo', () => {
    expect(stateDir(repo, { OTLET_STATE_DIR: '/state' })).toBe('/state');
    expect(stateDir(repo, { OTLET_STATE_DIR: '/data/repo-state' })).toBe('/data/repo-state');
  });
  it('allows a folder under the repo’s ignored state folder', () => {
    expect(stateDir(repo, { OTLET_STATE_DIR: '/data/repo/.otlet-state/x' })).toBe('/data/repo/.otlet-state/x');
  });
  it.each([
    ['relative', 'state', /absolute/],
    ['the repo itself', '/data/repo', /must not be the data repo/],
    ['a parent of the repo', '/data', /must not be the data repo/],
    ['root', '/', /must not be the data repo/],
    ['inside the repo, outside the ignored folder', '/data/repo/state', /would be committed/],
    ['a child named ..state (not a parent)', '/data/repo/..state', /would be committed/],
  ])('refuses %s', (_label, value, msg) => {
    expect(() => stateDir(repo, { OTLET_STATE_DIR: value })).toThrow(StatePathError);
    expect(() => stateDir(repo, { OTLET_STATE_DIR: value })).toThrow(msg);
  });
});

describe('stateDir on real folders (28.2 review)', () => {
  it('resolves symlinks before checking: a link into the repo is refused', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'ancestry-paths-'));
    try {
      const repo = path.join(base, 'repo');
      await mkdir(path.join(repo, 'inside'), { recursive: true });
      await symlink(path.join(repo, 'inside'), path.join(base, 'link'));
      expect(() => stateDir(repo, { OTLET_STATE_DIR: path.join(base, 'link') })).toThrow(/would be committed/);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('records the owning repo and refuses another repo', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'ancestry-paths-'));
    try {
      resetStateOwnerCacheForTests();
      const state = path.join(base, 'state');
      await mkdir(state);
      await mkdir(path.join(base, 'a'));
      await mkdir(path.join(base, 'b'));
      expect(stateDir(path.join(base, 'a'), { OTLET_STATE_DIR: state })).toBe(state);
      expect(JSON.parse(await readFile(path.join(state, 'state-owner.json'), 'utf8')).data_repo_root).toContain(`${path.sep}a`);
      resetStateOwnerCacheForTests();
      expect(() => stateDir(path.join(base, 'b'), { OTLET_STATE_DIR: state })).toThrow(/belongs to the data repo/);
      expect(stateDir(path.join(base, 'a'), { OTLET_STATE_DIR: state })).toBe(state);
    } finally {
      resetStateOwnerCacheForTests();
      await rm(base, { recursive: true, force: true });
    }
  });

  it('the server lock is always in the repo’s own folder', () => {
    expect(serverLockPath('/data/repo')).toBe(path.join('/data/repo', LEGACY_STATE_DIR_NAME, 'server.lock'));
  });
});
