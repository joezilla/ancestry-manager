import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlobStore, describeBlobStoreConfig, loadBlobStoreConfig, parseBlobStoreToml } from './config.js';
import { BlobConfigError } from './errors.js';

/** Story 26.2 — blob-store configuration: env vs toml, missing keys, no secrets in errors or logs. */
describe('blob store config', () => {
  const SECRET = 'super-secret-value-123';
  const s3Env = {
    ANCESTRY_BLOB_DRIVER: 's3',
    ANCESTRY_S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
    ANCESTRY_S3_BUCKET: 'family-archive',
    ANCESTRY_S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
    ANCESTRY_S3_SECRET_ACCESS_KEY: SECRET,
  };

  it('no driver means no blob store', () => {
    expect(loadBlobStoreConfig({})).toBeNull();
    expect(describeBlobStoreConfig(null)).toContain('not configured');
  });

  it('reads S3 settings with defaults (region auto, 15-minute links, 10 GiB cache)', () => {
    expect(loadBlobStoreConfig(s3Env)).toMatchObject({
      driver: 's3',
      bucket: 'family-archive',
      region: 'auto',
      signedUrlSeconds: 900,
      cache: { maxBytes: 10 * 1024 ** 3 },
    });
  });

  it('the environment wins over [blob_store] in the toml', () => {
    const toml = `data_repo_root = "/x"\n\n[blob_store]\ndriver = "local"\ndir = '/from/toml'\nsigned_url_seconds = 1_800 # comment\n\n[other]\ndir = "ignored"\n`;
    expect(loadBlobStoreConfig({}, toml)).toMatchObject({ driver: 'local', dir: '/from/toml', signedUrlSeconds: 1800 });
    expect(loadBlobStoreConfig({ ANCESTRY_BLOB_DIR: '/from/env' }, toml)).toMatchObject({ dir: '/from/env' });
    expect(parseBlobStoreToml(toml)).toEqual({ driver: 'local', dir: '/from/toml', signed_url_seconds: '1800' });
  });

  it('missing or invalid settings name the key and never the secret', () => {
    const missing = () => loadBlobStoreConfig({ ...s3Env, ANCESTRY_S3_BUCKET: '' });
    expect(missing).toThrow(BlobConfigError);
    expect(missing).toThrow(/ANCESTRY_S3_BUCKET/);
    expect(() => loadBlobStoreConfig({ ANCESTRY_BLOB_DRIVER: 'ftp' })).toThrow(/must be "local" or "s3"/);
    expect(() => loadBlobStoreConfig({ ...s3Env, ANCESTRY_SIGNED_URL_SECONDS: '999999' })).toThrow(/1 to 604800/);
    expect(() => loadBlobStoreConfig({ ...s3Env, ANCESTRY_S3_ENDPOINT: 'r2.example' })).toThrow(/http\(s\) URL/);
    for (const bad of [{ ...s3Env, ANCESTRY_S3_BUCKET: '' }, { ...s3Env, ANCESTRY_S3_ENDPOINT: 'nope' }]) {
      try {
        loadBlobStoreConfig(bad);
      } catch (err) {
        expect(String((err as Error).message)).not.toContain(SECRET);
      }
    }
    expect(() => parseBlobStoreToml('[blob_store]\ndriver = local without quotes\n')).toThrow(/driver/);
  });

  it('the log description has no secret', () => {
    const cfg = loadBlobStoreConfig(s3Env);
    expect(describeBlobStoreConfig(cfg)).toBe('blob store: s3 bucket family-archive at example-account.r2.cloudflarestorage.com');
    expect(describeBlobStoreConfig(cfg)).not.toContain(SECRET);
  });

  describe('createBlobStore', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'ancestry-blobcfg-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('creates a local store, refusing a folder inside the data repo', async () => {
      const cfg = loadBlobStoreConfig({ ANCESTRY_BLOB_DRIVER: 'local', ANCESTRY_BLOB_DIR: path.join(dir, 'blobs') });
      if (!cfg) throw new Error('expected a config');
      expect((await createBlobStore(cfg)).driver).toBe('local');
      await expect(createBlobStore(cfg, { dataRepoRoot: dir })).rejects.toBeInstanceOf(BlobConfigError);
    });

    it('creates an S3 store (SDK loaded on demand) without contacting it', async () => {
      const cfg = loadBlobStoreConfig(s3Env);
      if (!cfg) throw new Error('expected a config');
      expect((await createBlobStore(cfg)).driver).toBe('s3');
    });
  });
});
