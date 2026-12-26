import { mkdtemp, readdir, rm } from 'node:fs/promises';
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

  /** Only the per-repo server lock (and its .gitignore) may live in the repo's own folder. */
  const legacyAbsent = async (): Promise<void> => {
    const names = await readdir(path.join(repo, '.ancestry-manager-state')).catch(() => [] as string[]);
    expect(names.filter((n) => n !== 'server.lock' && n !== '.gitignore')).toEqual([]);
  };

  it('index, server lock, MCP settings, auth database, ledger and temp folders', async () => {
    const ctx = await buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 });
    try {
      expect(await readdir(state)).toEqual(expect.arrayContaining(['index.db', 'state-owner.json']));
      expect(await readdir(path.join(repo, '.ancestry-manager-state'))).toEqual(expect.arrayContaining(['server.lock', '.gitignore']));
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

  it('the server lock stays in the repo, so processes with different ANCESTRY_STATE_DIR see each other', async () => {
    const release = await acquireServerLock(repo);
    try {
      expect(await readdir(path.join(repo, '.ancestry-manager-state'))).toContain('server.lock');
      delete process.env.ANCESTRY_STATE_DIR;
      await expect(acquireServerLock(repo)).rejects.toThrow(/already running/);
    } finally {
      release();
    }
  });

  it('blob cache and outbox, and thumbnails, follow the state folder', async () => {
    const { loadBlobStoreConfig, openConfiguredBlobStore } = await import('@ancestry-manager/core');
    const { PdfThumbnailCache } = await import('./attachments/render-pdf-thumbnail.js');
    const config = loadBlobStoreConfig({ ANCESTRY_BLOB_DRIVER: 's3', ANCESTRY_S3_ENDPOINT: 'http://127.0.0.1:9', ANCESTRY_S3_BUCKET: 'b', ANCESTRY_S3_ACCESS_KEY_ID: 'k', ANCESTRY_S3_SECRET_ACCESS_KEY: 's' });
    const configured = await openConfiguredBlobStore({ config, dataRepoRoot: repo });
    try {
      expect(await readdir(state)).toEqual(expect.arrayContaining(['blob-outbox', 'blob-cache']));
    } finally {
      await configured?.cached?.close();
    }
    expect((new PdfThumbnailCache(repo) as unknown as { dir: string }).dir).toBe(path.join(state, 'thumbs'));
    await legacyAbsent();
  });

  it('refuses a state folder that would be committed', async () => {
    process.env.ANCESTRY_STATE_DIR = path.join(repo, 'state');
    await expect(buildServerContext({ dataRepoRoot: repo, blobStoreConfig: null, port: 0 })).rejects.toThrow(/would be committed/);
  });
});
