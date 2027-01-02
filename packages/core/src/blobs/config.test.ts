import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlobStore, describeBlobStoreConfig, loadBlobStoreConfig, openConfiguredBlobStore, parseBlobStoreToml } from './config.js';
import { BlobConfigError } from './errors.js';

/** Story 26.2 — blob-store configuration: env vs toml, missing keys, no secrets in errors or logs. */
describe('blob store config', () => {
  const SECRET = 'super-secret-value-123';
  const s3Env = {
    OTLET_BLOB_DRIVER: 's3',
    OTLET_S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
    OTLET_S3_BUCKET: 'family-archive',
    OTLET_S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
    OTLET_S3_SECRET_ACCESS_KEY: SECRET,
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

  it('Story 26.5: redirect is on by default; off / false from env or toml; anything else is an error', () => {
    const local = { OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: '/blobs' };
    expect(loadBlobStoreConfig(local)).toMatchObject({ redirect: true });
    expect(loadBlobStoreConfig({ ...local, OTLET_BLOB_REDIRECT: 'off' })).toMatchObject({ redirect: false });
    expect(loadBlobStoreConfig({ ...local, OTLET_BLOB_REDIRECT: 'FALSE' })).toMatchObject({ redirect: false });
    expect(loadBlobStoreConfig(local, '[blob_store]\nredirect = "off"\n')).toMatchObject({ redirect: false });
    expect(() => loadBlobStoreConfig({ ...local, OTLET_BLOB_REDIRECT: 'maybe' })).toThrow(/OTLET_BLOB_REDIRECT.*on or off/);
  });

  it('Story 26.5 review: media links default to 6 hours, configurable, bounded to 7 days', () => {
    const local = { OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: '/blobs' };
    expect(loadBlobStoreConfig(local)).toMatchObject({ signedUrlSeconds: 900, signedUrlMediaSeconds: 21_600 });
    expect(loadBlobStoreConfig({ ...local, OTLET_SIGNED_URL_MEDIA_SECONDS: '3600' })).toMatchObject({ signedUrlMediaSeconds: 3600 });
    expect(() => loadBlobStoreConfig({ ...local, OTLET_SIGNED_URL_MEDIA_SECONDS: '999999999' })).toThrow(/OTLET_SIGNED_URL_MEDIA_SECONDS/);
  });

  it('the environment wins over [blob_store] in the toml', () => {
    const toml = `data_repo_root = "/x"\n\n[blob_store]\ndriver = "local"\ndir = '/from/toml'\nsigned_url_seconds = 1_800 # comment\n\n[other]\ndir = "ignored"\n`;
    expect(loadBlobStoreConfig({}, toml)).toMatchObject({ driver: 'local', dir: '/from/toml', signedUrlSeconds: 1800 });
    expect(loadBlobStoreConfig({ OTLET_BLOB_DIR: '/from/env' }, toml)).toMatchObject({ dir: '/from/env' });
    expect(parseBlobStoreToml(toml)).toEqual({ driver: 'local', dir: '/from/toml', signed_url_seconds: '1800' });
  });

  it('missing or invalid settings name the key and never the secret', () => {
    const missing = () => loadBlobStoreConfig({ ...s3Env, OTLET_S3_BUCKET: '' });
    expect(missing).toThrow(BlobConfigError);
    expect(missing).toThrow(/OTLET_S3_BUCKET/);
    expect(() => loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'ftp' })).toThrow(/must be "local" or "s3"/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_SIGNED_URL_SECONDS: '999999' })).toThrow(/1 to 604800/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_S3_ENDPOINT: 'r2.example' })).toThrow(/http\(s\) URL/);
    for (const bad of [{ ...s3Env, OTLET_S3_BUCKET: '' }, { ...s3Env, OTLET_S3_ENDPOINT: 'nope' }]) {
      try {
        loadBlobStoreConfig(bad);
      } catch (err) {
        expect(String((err as Error).message)).not.toContain(SECRET);
      }
    }
    expect(() => parseBlobStoreToml('[blob_store]\ndriver = local without quotes\n')).toThrow(/driver/);
  });

  it('a parse error names the line, never its content (it may be a secret)', () => {
    const toml = `[blob_store]\ns3_secret_access_key = """\n${SECRET}"""\n`;
    let err: Error | null = null;
    try {
      parseBlobStoreToml(toml);
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeInstanceOf(BlobConfigError);
    expect(err?.message).toMatch(/line 2/);
    expect(err?.message).not.toContain(SECRET);
  });

  it('accepts a commented or spaced table header and decodes TOML escapes', () => {
    expect(parseBlobStoreToml('[blob_store] # R2\ndriver = "s3"\n')).toEqual({ driver: 's3' });
    expect(parseBlobStoreToml('[ blob_store ]\ndriver = "s3"\n')).toEqual({ driver: 's3' });
    expect(parseBlobStoreToml('[blob_store]\nbucket = "caf\\u00e9\\ttab \\"q\\" \\\\"\n')).toEqual({ bucket: 'café\ttab "q" \\' });
    expect(() => parseBlobStoreToml('[blob_store]\ndir = "C:\\path"\n')).toThrow(BlobConfigError);
    expect(parseBlobStoreToml("[blob_store]\ndir = 'C:\\path'\n")).toEqual({ dir: 'C:\\path' });
  });

  it('an empty environment variable does not hide the toml value', () => {
    const toml = '[blob_store]\ndriver = "local"\ndir = "/from/toml"\n';
    expect(loadBlobStoreConfig({ OTLET_BLOB_DRIVER: '', OTLET_BLOB_DIR: '' }, toml)).toMatchObject({ driver: 'local', dir: '/from/toml' });
  });

  it('rejects loose numbers, relative folders and endpoints with a path', () => {
    for (const v of ['0x10', '1e3', ' 5 ', '1.0', '-1']) {
      expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_SIGNED_URL_SECONDS: v })).toThrow(/whole number/);
    }
    expect(() => loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: 'blobs' })).toThrow(/absolute path/);
    expect(() => loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: '~/blobs' })).toThrow(/absolute path/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_CACHE_DIR: 'cache' })).toThrow(/absolute path/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com/family-archive' })).toThrow(/must not include a path/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_S3_ENDPOINT: 'http://host:99999' })).toThrow(/http\(s\) URL/);
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_S3_ENDPOINT: 'http://[x' })).toThrow(/http\(s\) URL/);
    expect(loadBlobStoreConfig({ ...s3Env, OTLET_S3_ENDPOINT: 'http://127.0.0.1:9000/' })).toMatchObject({ endpoint: 'http://127.0.0.1:9000/' });
  });

  it('the log description has no secret', () => {
    const cfg = loadBlobStoreConfig(s3Env);
    expect(describeBlobStoreConfig(cfg)).toBe('blob store: s3 bucket family-archive at example-account.r2.cloudflarestorage.com, 2 uploads at once');
    expect(describeBlobStoreConfig(cfg)).not.toContain(SECRET);
  });

  it('upload concurrency (default 2, 1 to 16) and the outbox free-space floor (default 2 GiB, 0 turns it off), from env or toml', () => {
    expect(loadBlobStoreConfig(s3Env)).toMatchObject({ upload: { concurrency: 2, minFreeBytes: 2 * 1024 ** 3 } });
    expect(loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_UPLOAD_CONCURRENCY: '16', OTLET_BLOB_OUTBOX_MIN_FREE_BYTES: '0' })).toMatchObject({ upload: { concurrency: 16, minFreeBytes: 0 } });
    expect(loadBlobStoreConfig(s3Env, '[blob_store]\nupload_concurrency = "1"\noutbox_min_free_bytes = "1048576"\n')).toMatchObject({ upload: { concurrency: 1, minFreeBytes: 1_048_576 } });
    expect(describeBlobStoreConfig(loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_UPLOAD_CONCURRENCY: '1' }))).toContain('1 upload at once');
    for (const v of ['0', '17', '2.5', 'two']) {
      expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_UPLOAD_CONCURRENCY: v })).toThrow(/OTLET_BLOB_UPLOAD_CONCURRENCY.*1 to 16/);
    }
    expect(() => loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_OUTBOX_MIN_FREE_BYTES: '-1' })).toThrow(/OTLET_BLOB_OUTBOX_MIN_FREE_BYTES/);
    // The local driver has no outbox: the settings are parsed (so a typo still fails at start) and otherwise unused.
    expect(loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: '/blobs' })).toMatchObject({ driver: 'local', upload: { concurrency: 2 } });
  });

  describe('createBlobStore', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'ancestry-blobcfg-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('creates a local store, refusing a folder inside the data repo and requiring the repo root', async () => {
      const cfg = loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: path.join(dir, 'blobs') });
      if (!cfg) throw new Error('expected a config');
      expect((await createBlobStore(cfg, { dataRepoRoot: path.join(dir, 'data') })).driver).toBe('local');
      await expect(createBlobStore(cfg, { dataRepoRoot: dir })).rejects.toBeInstanceOf(BlobConfigError);
      await expect(createBlobStore(cfg)).rejects.toThrow(/data repo root/);
    });

    it('openConfiguredBlobStore: none → null; local → bare; s3 → behind the cache + outbox in the state folder (Story 26.3)', async () => {
      const repo = path.join(dir, 'data');
      expect(await openConfiguredBlobStore({ config: null, dataRepoRoot: repo })).toBeNull();
      const local = await openConfiguredBlobStore({ config: loadBlobStoreConfig({ OTLET_BLOB_DRIVER: 'local', OTLET_BLOB_DIR: path.join(dir, 'blobs') }), dataRepoRoot: repo });
      expect(local?.store.driver).toBe('local');
      expect(local?.cached).toBeUndefined();
      const s3 = await openConfiguredBlobStore({ config: loadBlobStoreConfig(s3Env), dataRepoRoot: repo });
      expect(s3?.store.driver).toBe('cached');
      expect(s3?.cached?.remoteDriver).toBe('s3');
      expect(s3?.describe).not.toContain(SECRET);
      expect(await s3?.cached?.outboxStatus()).toMatchObject({ pending: 0, failed: 0 });
      await expect(stat(path.join(repo, '.otlet-state', 'blob-outbox'))).resolves.toBeTruthy();
      await expect(stat(path.join(repo, '.otlet-state', 'blob-cache'))).resolves.toBeTruthy();
      await s3?.cached?.close();
    });

    it('openConfiguredBlobStore refuses a cache folder that overlaps the upload queue or sits in the repo outside the state folder', async () => {
      const repo = path.join(dir, 'data');
      const withCache = (cacheDir: string) => loadBlobStoreConfig({ ...s3Env, OTLET_BLOB_CACHE_DIR: cacheDir });
      await expect(openConfiguredBlobStore({ config: withCache(path.join(repo, '.otlet-state', 'blob-outbox')), dataRepoRoot: repo })).rejects.toThrow(/upload queue/);
      await expect(openConfiguredBlobStore({ config: withCache(path.join(repo, '.otlet-state')), dataRepoRoot: repo })).rejects.toThrow(/upload queue/);
      await expect(openConfiguredBlobStore({ config: withCache(path.join(repo, 'cache')), dataRepoRoot: repo })).rejects.toThrow(/inside the data repo/);
      const ok = await openConfiguredBlobStore({ config: withCache(path.join(dir, 'elsewhere-cache')), dataRepoRoot: repo });
      expect(ok?.store.driver).toBe('cached');
      await ok?.cached?.close();
    });

    it('creates an S3 store (SDK loaded on demand) without contacting it', async () => {
      const cfg = loadBlobStoreConfig(s3Env);
      if (!cfg) throw new Error('expected a config');
      expect((await createBlobStore(cfg)).driver).toBe('s3');
    });
  });
});
