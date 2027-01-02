import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalPreferencesFile, PreferencesError, validatePreferencesPatch } from './preferences.js';

describe('validatePreferencesPatch', () => {
  it('takes known keys of their type, or null', () => {
    expect(validatePreferencesPatch({ color_mode: 'system', show_branch_markers: true })).toEqual({ color_mode: 'system', show_branch_markers: true });
    expect(validatePreferencesPatch({ color_mode: null })).toEqual({ color_mode: null });
    expect(validatePreferencesPatch({})).toEqual({});
  });
  it('refuses anything else, naming the rule', () => {
    expect(() => validatePreferencesPatch([])).toThrow(PreferencesError);
    expect(() => validatePreferencesPatch(null)).toThrow(/object/);
    expect(() => validatePreferencesPatch({ color_mode: 'purple' })).toThrow(/light, dark or system/);
    expect(() => validatePreferencesPatch({ show_branch_markers: 'yes' })).toThrow(/true or false/);
    expect(() => validatePreferencesPatch({ font: 'big' })).toThrow(/unknown preference 'font'/);
  });
});

describe('LocalPreferencesFile', () => {
  let repo: string;
  let state: string;
  const env = process.env.OTLET_STATE_DIR;
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'otlet-prefs-repo-'));
    state = await mkdtemp(path.join(tmpdir(), 'otlet-prefs-state-'));
    process.env.OTLET_STATE_DIR = state;
  });
  afterEach(async () => {
    if (env === undefined) delete process.env.OTLET_STATE_DIR;
    else process.env.OTLET_STATE_DIR = env;
    await rm(repo, { recursive: true, force: true });
    await rm(state, { recursive: true, force: true });
  });

  it('one shared record in the state folder, written at 0600; a broken file reads as none', async () => {
    const f = new LocalPreferencesFile(repo);
    expect(f.file).toBe(path.join(state, 'preferences.json'));
    expect(f.read()).toEqual({});
    expect(f.patch({ show_branch_markers: false })).toEqual({ show_branch_markers: false });
    expect(f.patch({ color_mode: 'dark' })).toEqual({ show_branch_markers: false, color_mode: 'dark' });
    expect(new LocalPreferencesFile(repo).read()).toEqual({ show_branch_markers: false, color_mode: 'dark' });
    expect(JSON.parse(await readFile(f.file, 'utf8'))).toEqual({ show_branch_markers: false, color_mode: 'dark' });
    expect((await stat(f.file)).mode & 0o777).toBe(0o600);
    await writeFile(f.file, 'not json');
    expect(f.read()).toEqual({});
  });
});
