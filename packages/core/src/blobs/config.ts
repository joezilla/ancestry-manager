import path from 'node:path';
import { BlobConfigError } from './errors.js';
import { parseTomlTable } from '../config/toml-table.js';
import { stateDir } from '../config/paths.js';
import { blobStoreAppLayer, loadSettingsSnapshot } from '../config/settings.js';
import { isInside, realpathDeep } from '../backup/repo-facts.js';
import { createCachedBlobStore, type BlobLogger, type CachedBlobStore } from './cached.js';
import { createOutboxUnionSource, type OutboxUnionOptions } from './export-source.js';
import { createLocalBlobStore } from './local.js';
import type { BlobSource, BlobStore } from './types.js';

/**
 * Blob-store configuration (spec §2, ADR-P1 i).
 *
 * Read from the environment, or from `[blob_store]` in
 * `.otlet.toml`; the environment wins. Secrets are never put in
 * error messages. No driver configured → no blob store (`null`): the app
 * keeps using binaries in git.
 */

export type BlobStoreConfig =
  | { driver: 'local'; dir: string; signedUrlSeconds: number; signedUrlMediaSeconds: number; redirect: boolean; cache: CacheConfig; upload: UploadConfig }
  | {
      driver: 's3';
      endpoint: string;
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      signedUrlSeconds: number;
      /** Signed URL lifetime for audio, video and PDF (players keep using the link while seeking). */
      signedUrlMediaSeconds: number;
      /** Serve S3 blobs by redirecting to a signed URL (default on). */
      redirect: boolean;
      cache: CacheConfig;
      upload: UploadConfig;
    };

/** Background sending from the outbox (S3 only; the local driver has no outbox and ignores it). */
export interface UploadConfig {
  /** Blobs sent to the remote at once (1–16, default 2). */
  concurrency: number;
  /** Uploads are refused (507) when the outbox volume would have less free space than this (default 2 GiB; 0 = no check). */
  minFreeBytes: number;
}

/** The local blob cache. */
export interface CacheConfig {
  dir?: string;
  maxBytes: number;
}

const DEFAULT_SIGNED_URL_SECONDS = 900;
const DEFAULT_SIGNED_URL_MEDIA_SECONDS = 6 * 60 * 60;
const DEFAULT_CACHE_MAX_BYTES = 10 * 1024 ** 3;
const DEFAULT_UPLOAD_CONCURRENCY = 2;
const DEFAULT_OUTBOX_MIN_FREE_BYTES = 2 * 1024 ** 3;

/** env key → `[blob_store]` toml key. */
const KEYS = {
  OTLET_BLOB_DRIVER: 'driver',
  OTLET_BLOB_DIR: 'dir',
  OTLET_S3_ENDPOINT: 's3_endpoint',
  OTLET_S3_BUCKET: 's3_bucket',
  OTLET_S3_REGION: 's3_region',
  OTLET_S3_ACCESS_KEY_ID: 's3_access_key_id',
  OTLET_S3_SECRET_ACCESS_KEY: 's3_secret_access_key',
  OTLET_BLOB_CACHE_DIR: 'cache_dir',
  OTLET_BLOB_CACHE_MAX_BYTES: 'cache_max_bytes',
  OTLET_SIGNED_URL_SECONDS: 'signed_url_seconds',
  OTLET_SIGNED_URL_MEDIA_SECONDS: 'signed_url_media_seconds',
  OTLET_BLOB_REDIRECT: 'redirect',
  OTLET_BLOB_UPLOAD_CONCURRENCY: 'upload_concurrency',
  OTLET_BLOB_OUTBOX_MIN_FREE_BYTES: 'outbox_min_free_bytes',
} as const;
type EnvKey = keyof typeof KEYS;

/**
 * The `[blob_store]` table of a TOML text (see `config/toml-table.ts`). Errors
 * name the line number and key, never the line's content (it may hold a secret).
 */
export function parseBlobStoreToml(text: string): Record<string, string> {
  return parseTomlTable(text, 'blob_store', (m) => new BlobConfigError(m));
}

export function loadBlobStoreConfig(env: Record<string, string | undefined>, tomlText?: string, app?: Record<string, string>): BlobStoreConfig | null {
  const toml = tomlText ? parseBlobStoreToml(tomlText) : {};
  const get = (k: EnvKey): string | undefined => {
    // An empty environment variable counts as unset, so it doesn't hide the toml value.
    // The app-written settings (`blobStoreAppLayer`) are the lowest layer.
    const e = env[k];
    const t = toml[KEYS[k]];
    const v = e !== undefined && e !== '' ? e : t !== undefined && t !== '' ? t : app?.[KEYS[k]];
    return v === undefined || v === '' ? undefined : v;
  };
  const name = (k: EnvKey): string => `${k} (or ${KEYS[k]} in [blob_store])`;
  const required = (k: EnvKey): string => {
    const v = get(k);
    if (!v) throw new BlobConfigError(`${name(k)} is required for this blob driver`);
    return v;
  };
  const integer = (k: EnvKey, fallback: number, min: number, max: number): number => {
    const v = get(k);
    if (v === undefined) return fallback;
    const n = /^[0-9]+$/.test(v) ? Number(v) : Number.NaN;
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new BlobConfigError(`${name(k)} must be a whole number from ${min} to ${max}`);
    return n;
  };

  const driver = get('OTLET_BLOB_DRIVER');
  if (driver === undefined) return null;
  const signedUrlSeconds = integer('OTLET_SIGNED_URL_SECONDS', DEFAULT_SIGNED_URL_SECONDS, 1, 604_800);
  const signedUrlMediaSeconds = integer('OTLET_SIGNED_URL_MEDIA_SECONDS', DEFAULT_SIGNED_URL_MEDIA_SECONDS, 1, 604_800);
  const redirectRaw = get('OTLET_BLOB_REDIRECT')?.toLowerCase();
  if (redirectRaw !== undefined && !['on', 'off', 'true', 'false'].includes(redirectRaw)) {
    throw new BlobConfigError(`${name('OTLET_BLOB_REDIRECT')} must be on or off`);
  }
  const redirect = redirectRaw === undefined || redirectRaw === 'on' || redirectRaw === 'true';
  const cacheDir = get('OTLET_BLOB_CACHE_DIR');
  const cache: CacheConfig = { ...(cacheDir ? { dir: cacheDir } : {}), maxBytes: integer('OTLET_BLOB_CACHE_MAX_BYTES', DEFAULT_CACHE_MAX_BYTES, 0, Number.MAX_SAFE_INTEGER) };

  const upload: UploadConfig = {
    concurrency: integer('OTLET_BLOB_UPLOAD_CONCURRENCY', DEFAULT_UPLOAD_CONCURRENCY, 1, 16),
    minFreeBytes: integer('OTLET_BLOB_OUTBOX_MIN_FREE_BYTES', DEFAULT_OUTBOX_MIN_FREE_BYTES, 0, Number.MAX_SAFE_INTEGER),
  };

  if (cacheDir && !path.isAbsolute(cacheDir)) throw new BlobConfigError(`${name('OTLET_BLOB_CACHE_DIR')} must be an absolute path ("~" is not expanded)`);
  if (driver === 'local') {
    const dir = required('OTLET_BLOB_DIR');
    if (!path.isAbsolute(dir)) throw new BlobConfigError(`${name('OTLET_BLOB_DIR')} must be an absolute path ("~" is not expanded)`);
    return { driver, dir, signedUrlSeconds, signedUrlMediaSeconds, redirect, cache, upload };
  }
  if (driver === 's3') {
    const endpoint = required('OTLET_S3_ENDPOINT');
    let url: URL | undefined;
    try {
      url = new URL(endpoint);
    } catch {
      url = undefined;
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new BlobConfigError(`${name('OTLET_S3_ENDPOINT')} must be an http(s) URL`);
    }
    if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
      throw new BlobConfigError(`${name('OTLET_S3_ENDPOINT')} must not include a path; give the bucket in OTLET_S3_BUCKET`);
    }
    return {
      driver,
      endpoint,
      bucket: required('OTLET_S3_BUCKET'),
      region: get('OTLET_S3_REGION') ?? 'auto',
      accessKeyId: required('OTLET_S3_ACCESS_KEY_ID'),
      secretAccessKey: required('OTLET_S3_SECRET_ACCESS_KEY'),
      signedUrlSeconds,
      signedUrlMediaSeconds,
      redirect,
      cache,
      upload,
    };
  }
  throw new BlobConfigError(`${name('OTLET_BLOB_DRIVER')} must be "local" or "s3"`);
}

/** A safe one-line description for logs (never secrets). */
export function describeBlobStoreConfig(config: BlobStoreConfig | null): string {
  if (!config) return 'blob store: not configured (binaries stay in git)';
  if (config.driver === 'local') return `blob store: local folder ${config.dir}`;
  return `blob store: s3 bucket ${config.bucket} at ${new URL(config.endpoint).host}, ${config.upload.concurrency} upload${config.upload.concurrency === 1 ? '' : 's'} at once`;
}

/**
 * Create the configured store. The S3 driver (and the AWS SDK) is loaded only when used.
 * The local driver needs `dataRepoRoot`: its folder is checked to lie outside the data repo.
 */
export async function createBlobStore(config: BlobStoreConfig, ctx: { dataRepoRoot?: string } = {}): Promise<BlobStore> {
  if (config.driver === 'local') {
    if (!ctx.dataRepoRoot) throw new BlobConfigError('the local blob driver needs the data repo root, to check that its folder lies outside the repo');
    return createLocalBlobStore({ dir: config.dir, dataRepoRoot: ctx.dataRepoRoot });
  }
  const { createS3BlobStore } = await import('./s3.js');
  return createS3BlobStore({
    endpoint: config.endpoint,
    bucket: config.bucket,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    // Several uploads at once: fewer parts each, so a big video can't take the whole uplink.
    multipartQueueSize: config.upload.concurrency > 1 ? 2 : 4,
  });
}

/** The store the app runs with: S3 behind the cache + outbox; local bare. */
export interface ConfiguredBlobStore {
  store: BlobStore;
  /** Present for S3: the cache + outbox (start/stop its drainer, `outboxStatus()`). */
  cached?: CachedBlobStore | undefined;
  /** Secret-free one-liner for logs. */
  describe: string;
  /** Signed URL lifetime, and whether S3 blobs are served by redirect. */
  signedUrlSeconds: number;
  signedUrlMediaSeconds: number;
  redirect: boolean;
  /** S3: refuse an upload (507) when the outbox volume would keep less free space than this; 0 = no check. */
  outboxMinFreeBytes?: number | undefined;
}

/**
 * Build the configured store for the app (spec §3):
 * - no driver → `null`;
 * - `local` → the local driver, bare (no cache, no outbox);
 * - `s3` → the S3 driver wrapped in a `CachedBlobStore`; cache in `cache_dir`
 *   (default `<repo>/.otlet-state/blob-cache`), outbox in
 *   `<repo>/.otlet-state/blob-outbox`, cap `cache_max_bytes`.
 *
 * The drainer is not started here: the caller starts it once the app is up.
 * `uploadMode` `background` (the server): an upload answers once the blob is
 * in the outbox and the drainer sends it; `sync` (default, the CLIs): a put
 * also waits for its first upload attempt.
 */
export async function openConfiguredBlobStore(args: {
  config: BlobStoreConfig | null;
  dataRepoRoot: string;
  logger?: BlobLogger | undefined;
  uploadMode?: 'sync' | 'background' | undefined;
}): Promise<ConfiguredBlobStore | null> {
  const { config, dataRepoRoot } = args;
  if (!config) return null;
  const describe = describeBlobStoreConfig(config);
  const serving = { signedUrlSeconds: config.signedUrlSeconds, signedUrlMediaSeconds: config.signedUrlMediaSeconds, redirect: config.redirect };
  if (config.driver === 'local') return { store: await createBlobStore(config, { dataRepoRoot }), describe, ...serving };
  const state = stateDir(dataRepoRoot);
  const { outboxDir, cacheDir } = cacheAndOutboxDirs(config, dataRepoRoot);
  if (config.cache.dir) {
    // Cache eviction must never reach queued blobs, and a cache inside the repo (outside its ignored state folder) would be committed.
    const [cacheReal, outboxReal, stateReal, repoReal] = await Promise.all([realpathDeep(cacheDir), realpathDeep(outboxDir), realpathDeep(state), realpathDeep(dataRepoRoot)]);
    if (isInside(cacheReal, outboxReal) || isInside(outboxReal, cacheReal)) {
      throw new BlobConfigError('OTLET_BLOB_CACHE_DIR (or cache_dir in [blob_store]) must not overlap the upload queue folder (blob-outbox in the state folder)');
    }
    if (isInside(cacheReal, repoReal) && !isInside(cacheReal, stateReal)) {
      throw new BlobConfigError('OTLET_BLOB_CACHE_DIR (or cache_dir in [blob_store]) is inside the data repo; use a folder outside it (or leave it unset)');
    }
  }
  const cached = await createCachedBlobStore(await createBlobStore(config, { dataRepoRoot }), {
    cacheDir,
    outboxDir,
    maxBytes: config.cache.maxBytes,
    logger: args.logger,
    uploadMode: args.uploadMode ?? 'sync',
    uploadConcurrency: config.upload.concurrency,
  });
  return { store: cached, cached, describe, ...serving, outboxMinFreeBytes: config.upload.minFreeBytes };
}

/** Where an S3 setup keeps its upload queue and read cache. `readOnly`: resolve without renaming or recording anything (a reader). */
export function cacheAndOutboxDirs(config: BlobStoreConfig, dataRepoRoot: string, o: { readOnly?: boolean } = {}): { outboxDir: string; cacheDir: string } {
  const state = stateDir(dataRepoRoot, process.env, o);
  return { outboxDir: path.join(state, 'blob-outbox'), cacheDir: config.cache.dir ?? path.join(state, 'blob-cache') };
}

/**
 * What `backup:export --with-blobs` reads: the local driver's folder as it
 * is; for S3 the bucket plus the blobs still waiting in the outbox (read
 * only: no drainer, no cache writes; see `createOutboxUnionSource`).
 */
export async function openBlobExportSource(config: BlobStoreConfig, dataRepoRoot: string, o: OutboxUnionOptions = {}): Promise<BlobSource> {
  const store = await createBlobStore(config, { dataRepoRoot });
  if (config.driver === 'local') return store;
  return createOutboxUnionSource(store, cacheAndOutboxDirs(config, dataRepoRoot, { readOnly: true }), o);
}

/**
 * The blob-store settings for a CLI or the server, from all
 * sources (env > `.otlet.toml` > app-written files) in the config
 * folder (`OTLET_CONFIG_DIR`, else `fallbackDir`).
 */
export async function loadBlobStoreConfigFromSettings(env: Record<string, string | undefined> = process.env, fallbackDir: string = process.cwd()): Promise<BlobStoreConfig | null> {
  const snap = await loadSettingsSnapshot(env, fallbackDir);
  return loadBlobStoreConfig(env, snap.tomlText, blobStoreAppLayer(snap, env));
}
