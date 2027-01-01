import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stateDir } from '../config/paths.js';
import { clearIndexHead, readIndexHead, writeIndexHead } from './sync.js';

/** Story 29.4 AC1 — index-head helpers take an explicit state folder (branch worktrees). */
describe('index-head with an explicit state folder', () => {
  let repo: string;
  let folder: string;
  const SHA = 'a'.repeat(40);
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-headfolder-'));
    folder = await mkdtemp(path.join(tmpdir(), 'ancestry-headfolder-state-'));
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  });

  it('writes, reads and clears in the given folder and leaves the repo state folder alone', async () => {
    await writeIndexHead(repo, SHA, { stateFolder: folder });
    expect(await readIndexHead(repo, { stateFolder: folder })).toBe(SHA);
    expect(existsSync(stateDir(repo))).toBe(false);
    expect(await readIndexHead(repo)).toBeNull();
    expect((await readdir(folder)).sort()).toEqual(['.gitignore', 'index-head']);
    await clearIndexHead(repo, { stateFolder: folder });
    expect(await readIndexHead(repo, { stateFolder: folder })).toBeNull();
  });

  it('defaults to the repo state folder (main, unchanged)', async () => {
    await writeIndexHead(repo, SHA);
    expect(await readIndexHead(repo)).toBe(SHA);
    expect(existsSync(path.join(stateDir(repo), 'index-head'))).toBe(true);
  });
});
