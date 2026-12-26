import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthStore, gitInit, recordBlobUpload, sweepAttachmentTemp, uploadTmpDir } from '@ancestry-manager/core';
import { acquireServerLock, buildServerContext } from './context.js';
import { McpHttpSettings } from './settings/mcp-http-settings.js';
import { resolveHttpExposure } from './transport/http-exposure.js';

/**
 * Story 28.2 AC 2/8 — with ANCESTRY_STATE_DIR set, every piece of local state
 * lands there and nothing is created under <repo>/.ancestry-manager-state.
 */
describe('ANCESTRY_STATE_DIR moves all state out of the checkout', () => {
  let base: string;
  let repo: string;
  let state: string;
  let saved: string | undefined;
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'ancestry-state-28-2-'));
    repo = path.join(base, 'data');
    state = path.join(base, 'state');
    await (await import('node:fs/promises')).mkdir(repo, { recursive: true });
    await gitInit(repo);
    saved = process.env.ANCESTRY_STATE_DIR;
    process.env.ANCESTRY_STATE_DIR = state;
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.ANCESTRY_STATE_DIR;
    else process.env.ANCESTRY_STATE_DIR = saved;
    await rm(base, { recursive: true, force: true });
  });

  const legacyAbsent = async (): Promise<void> => {
    await expect(stat(path.join(repo, '.ancestry-manager-state'))).rejects.toThrow();
  };

  it('index, server lock, MCP settings, auth database, ledger and temp folders', async () => {
    const ctx = await buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 });
    try {
      expect(await readdir(state)).toEqual(expect.arrayContaining(['index.db', 'server.lock']));
      await McpHttpSettings.load({ dataRepoRoot: repo, exposure: resolveHttpExposure({}), port: 0 });
      expect(await readdir(state)).toContain('.gitignore');
      const auth = AuthStore.open(repo);
      auth.close();
      expect(await readdir(state)).toContain('auth.db');
      await recordBlobUpload(repo, 'a'.repeat(64));
      expect(await readdir(state)).toContain('blob-uploads.log');
      expect(uploadTmpDir(repo)).toBe(path.join(state, 'upload-tmp'));
      expect(await sweepAttachmentTemp(repo)).toBe(0);
      await legacyAbsent();
    } finally {
      ctx.releaseLock?.();
      ctx.index.close();
    }
  });

  it('the server lock is per state folder', async () => {
    const release = await acquireServerLock(repo);
    try {
      expect(await readdir(state)).toContain('server.lock');
      await legacyAbsent();
    } finally {
      release();
    }
  });

  it('refuses a state folder that would be committed', async () => {
    process.env.ANCESTRY_STATE_DIR = path.join(repo, 'state');
    await expect(buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 })).rejects.toThrow(/would be committed/);
  });
});
