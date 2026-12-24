import path from 'node:path';
import { BlobConfigError } from './errors.js';
import { isInside, realpathDeep } from '../backup/repo-facts.js';
import { createCachedBlobStore, type BlobLogger, type CachedBlobStore } from './cached.js';
import { createLocalBlobStore } from './local.js';
import type { BlobStore } from './types.js';

/**
 * Story 26.2 — blob-store configuration (spec §2, ADR-P1 i).
 *
 * Read from the environment, or from `[blob_store]` in
 * `.ancestry-manager.toml`; the environment wins. Secrets are never put in
 * error messages. No driver configured → no blob store (`null`): the app
 * keeps using binaries in git until Story 26.4.
 */

export type BlobStoreConfig =
  | { driver: 'local'; dir: string; signedUrlSeconds: number; signedUrlMediaSeconds: number; redirect: boolean; cache: CacheConfig }
  | {
      driver: 's3';
      endpoint: string;
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      signedUrlSeconds: number;
      /** Story 26.5 review — signed URL lifetime for audio, video and PDF (players keep using the link while seeking). */
      signedUrlMediaSeconds: number;
      /** Story 26.5 — serve S3 blobs by redirecting to a signed URL (default on). */
      redirect: boolean;
      cache: CacheConfig;
    };

/** Read now, used by Story 26.3. */
export interface CacheConfig {
  dir?: string;
  maxBytes: number;
}

const DEFAULT_SIGNED_URL_SECONDS = 900;
const DEFAULT_SIGNED_URL_MEDIA_SECONDS = 6 * 60 * 60;
const DEFAULT_CACHE_MAX_BYTES = 10 * 1024 ** 3;

/** env key → `[blob_store]` toml key. */
const KEYS = {
  ANCESTRY_BLOB_DRIVER: 'driver',
  ANCESTRY_BLOB_DIR: 'dir',
  ANCESTRY_S3_ENDPOINT: 's3_endpoint',
  ANCESTRY_S3_BUCKET: 's3_bucket',
  ANCESTRY_S3_REGION: 's3_region',
  ANCESTRY_S3_ACCESS_KEY_ID: 's3_access_key_id',
  ANCESTRY_S3_SECRET_ACCESS_KEY: 's3_secret_access_key',
  ANCESTRY_BLOB_CACHE_DIR: 'cache_dir',
  ANCESTRY_BLOB_CACHE_MAX_BYTES: 'cache_max_bytes',
  ANCESTRY_SIGNED_URL_SECONDS: 'signed_url_seconds',
  ANCESTRY_SIGNED_URL_MEDIA_SECONDS: 'signed_url_media_seconds',
  ANCESTRY_BLOB_REDIRECT: 'redirect',
} as const;
type EnvKey = keyof typeof KEYS;

const TABLE_HEADER = /^\[\s*blob_store\s*\]\s*(?:#.*)?$/;
const SIMPLE_ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };

/** Decode a TOML basic string's escapes; an unknown escape is an error (never silently mangled). */
function decodeBasic(raw: string, key: string): string {
  return raw.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_m, esc: string) => {
    if (esc.length > 1) {
      const cp = Number.parseInt(esc.slice(1), 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new BlobConfigError(`[blob_store] ${key}: invalid \\${esc[0]} escape`);
      return String.fromCodePoint(cp);
    }
    const out = SIMPLE_ESCAPES[esc];
    if (out === undefined) throw new BlobConfigError(`[blob_store] ${key}: unsupported escape in a "…" string (use '…' for literal backslashes)`);
    return out;
  });
}

/**
 * The `[blob_store]` table of a TOML text: `key = "string"`, `key = 'string'`
 * or `key = 123` lines until the next table. (The app's config is small; a
 * full TOML parser isn't needed.) Errors name the line number and key, never
 * the line's content (it may hold a secret).
 */
export function parseBlobStoreToml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inTable = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (line.startsWith('[')) {
      inTable = TABLE_HEADER.test(line);
      continue;
    }
    if (!inTable || line === '' || line.startsWith('#')) continue;
    const m = /^([A-Za-z0-9_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([0-9][0-9_]*))\s*(?:#.*)?$/.exec(line);
    if (!m) {
      const key = /^([A-Za-z0-9_]+)\s*=/.exec(line)?.[1];
      throw new BlobConfigError(`[blob_store] line ${i + 1}${key ? ` (${key})` : ''} cannot be read: use key = "text", key = 'text' or key = 123 on one line`);
    }
    const [, key, dq, sq, num] = m as unknown as [string, string, string | undefined, string | undefined, string | undefined];
    out[key] = dq !== undefined ? decodeBasic(dq, key) : (sq ?? (num ?? '').replace(/_/g, ''));
  }
  return out;
}

export function loadBlobStoreConfig(env: Record<string, string | undefined>, tomlText?: string): BlobStoreConfig | null {
  const toml = tomlText ? parseBlobStoreToml(tomlText) : {};
  const get = (k: EnvKey): string | undefined => {
    // An empty environment variable counts as unset, so it doesn't hide the toml value.
    const e = env[k];
    const v = e !== undefined && e !== '' ? e : toml[KEYS[k]];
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

  const driver = get('ANCESTRY_BLOB_DRIVER');
  if (driver === undefined) return null;
  const signedUrlSeconds = integer('ANCESTRY_SIGNED_URL_SECONDS', DEFAULT_SIGNED_URL_SECONDS, 1, 604_800);
  const signedUrlMediaSeconds = integer('ANCESTRY_SIGNED_URL_MEDIA_SECONDS', DEFAULT_SIGNED_URL_MEDIA_SECONDS, 1, 604_800);
  const redirectRaw = get('ANCESTRY_BLOB_REDIRECT')?.toLowerCase();
  if (redirectRaw !== undefined && !['on', 'off', 'true', 'false'].includes(redirectRaw)) {
    throw new BlobConfigError(`${name('ANCESTRY_BLOB_REDIRECT')} must be on or off`);
  }
  const redirect = redirectRaw === undefined || redirectRaw === 'on' || redirectRaw === 'true';
  const cacheDir = get('ANCESTRY_BLOB_CACHE_DIR');
  const cache: CacheConfig = { ...(cacheDir ? { dir: cacheDir } : {}), maxBytes: integer('ANCESTRY_BLOB_CACHE_MAX_BYTES', DEFAULT_CACHE_MAX_BYTES, 0, Number.MAX_SAFE_INTEGER) };

  if (cacheDir && !path.isAbsolute(cacheDir)) throw new BlobConfigError(`${name('ANCESTRY_BLOB_CACHE_DIR')} must be an absolute path ("~" is not expanded)`);
  if (driver === 'local') {
    const dir = required('ANCESTRY_BLOB_DIR');
    if (!path.isAbsolute(dir)) throw new BlobConfigError(`${name('ANCESTRY_BLOB_DIR')} must be an absolute path ("~" is not expanded)`);
    return { driver, dir, signedUrlSeconds, signedUrlMediaSeconds, redirect, cache };
  }
  if (driver === 's3') {
    const endpoint = required('ANCESTRY_S3_ENDPOINT');
    let url: URL | undefined;
    try {
      url = new URL(endpoint);
    } catch {
      url = undefined;
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new BlobConfigError(`${name('ANCESTRY_S3_ENDPOINT')} must be an http(s) URL`);
    }
    if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
      throw new BlobConfigError(`${name('ANCESTRY_S3_ENDPOINT')} must not include a path; give the bucket in ANCESTRY_S3_BUCKET`);
    }
    return {
      driver,
      endpoint,
      bucket: required('ANCESTRY_S3_BUCKET'),
      region: get('ANCESTRY_S3_REGION') ?? 'auto',
      accessKeyId: required('ANCESTRY_S3_ACCESS_KEY_ID'),
      secretAccessKey: required('ANCESTRY_S3_SECRET_ACCESS_KEY'),
      signedUrlSeconds,
      signedUrlMediaSeconds,
      redirect,
      cache,
    };
  }
  throw new BlobConfigError(`${name('ANCESTRY_BLOB_DRIVER')} must be "local" or "s3"`);
}

/** A safe one-line description for logs (never secrets). */
export function describeBlobStoreConfig(config: BlobStoreConfig | null): string {
  if (!config) return 'blob store: not configured (binaries stay in git)';
  if (config.driver === 'local') return `blob store: local folder ${config.dir}`;
  return `blob store: s3 bucket ${config.bucket} at ${new URL(config.endpoint).host}`;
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
  });
}

/** Story 26.3 — the store the app runs with: S3 behind the cache + outbox; local bare. */
export interface ConfiguredBlobStore {
  store: BlobStore;
  /** Present for S3: the cache + outbox (start/stop its drainer, `outboxStatus()`). */
  cached?: CachedBlobStore | undefined;
  /** Secret-free one-liner for logs. */
  describe: string;
  /** Story 26.5 — signed URL lifetime, and whether S3 blobs are served by redirect. */
  signedUrlSeconds: number;
  signedUrlMediaSeconds: number;
  redirect: boolean;
}

/**
 * Story 26.3 — build the configured store for the app (spec §3):
 * - no driver → `null`;
 * - `local` → the local driver, bare (no cache, no outbox);
 * - `s3` → the S3 driver wrapped in a `CachedBlobStore`; cache in `cache_dir`
 *   (default `<repo>/.ancestry-manager-state/blob-cache`), outbox in
 *   `<repo>/.ancestry-manager-state/blob-outbox`, cap `cache_max_bytes`.
 *
 * The drainer is not started here: the caller starts it once the app is up.
 */
export async function openConfiguredBlobStore(args: {
  config: BlobStoreConfig | null;
  dataRepoRoot: string;
  logger?: BlobLogger | undefined;
}): Promise<ConfiguredBlobStore | null> {
  const { config, dataRepoRoot } = args;
  if (!config) return null;
  const describe = describeBlobStoreConfig(config);
  const serving = { signedUrlSeconds: config.signedUrlSeconds, signedUrlMediaSeconds: config.signedUrlMediaSeconds, redirect: config.redirect };
  if (config.driver === 'local') return { store: await createBlobStore(config, { dataRepoRoot }), describe, ...serving };
  const stateDir = path.join(path.resolve(dataRepoRoot), '.ancestry-manager-state');
  const outboxDir = path.join(stateDir, 'blob-outbox');
  const cacheDir = config.cache.dir ?? path.join(stateDir, 'blob-cache');
  if (config.cache.dir) {
    // Cache eviction must never reach queued blobs, and a cache inside the repo (outside its ignored state folder) would be committed.
    const [cacheReal, outboxReal, stateReal, repoReal] = await Promise.all([realpathDeep(cacheDir), realpathDeep(outboxDir), realpathDeep(stateDir), realpathDeep(dataRepoRoot)]);
    if (isInside(cacheReal, outboxReal) || isInside(outboxReal, cacheReal)) {
      throw new BlobConfigError('ANCESTRY_BLOB_CACHE_DIR (or cache_dir in [blob_store]) must not overlap the upload queue folder (.ancestry-manager-state/blob-outbox)');
    }
    if (isInside(cacheReal, repoReal) && !isInside(cacheReal, stateReal)) {
      throw new BlobConfigError('ANCESTRY_BLOB_CACHE_DIR (or cache_dir in [blob_store]) is inside the data repo; use a folder outside it (or leave it unset)');
    }
  }
  const cached = await createCachedBlobStore(await createBlobStore(config, { dataRepoRoot }), {
    cacheDir,
    outboxDir,
    maxBytes: config.cache.maxBytes,
    logger: args.logger,
  });
  return { store: cached, cached, describe, ...serving };
}
