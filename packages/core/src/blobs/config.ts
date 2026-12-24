import { BlobConfigError } from './errors.js';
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
  | { driver: 'local'; dir: string; signedUrlSeconds: number; cache: CacheConfig }
  | {
      driver: 's3';
      endpoint: string;
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      signedUrlSeconds: number;
      cache: CacheConfig;
    };

/** Read now, used by Story 26.3. */
export interface CacheConfig {
  dir?: string;
  maxBytes: number;
}

const DEFAULT_SIGNED_URL_SECONDS = 900;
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
} as const;
type EnvKey = keyof typeof KEYS;

/**
 * The `[blob_store]` table of a TOML text: `key = "string"`, `key = 'string'`
 * or `key = 123` lines until the next table. (The app's config is small; a
 * full TOML parser isn't needed.)
 */
export function parseBlobStoreToml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inTable = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inTable = line === '[blob_store]';
      continue;
    }
    if (!inTable || line === '' || line.startsWith('#')) continue;
    const m = /^([A-Za-z0-9_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([0-9_]+))\s*(?:#.*)?$/.exec(line);
    if (!m) throw new BlobConfigError(`[blob_store]: cannot read the line for "${line.split('=')[0]?.trim() ?? line}"`);
    const [, key, dq, sq, num] = m as unknown as [string, string, string | undefined, string | undefined, string | undefined];
    out[key] = dq !== undefined ? dq.replace(/\\(.)/g, '$1') : (sq ?? (num ?? '').replace(/_/g, ''));
  }
  return out;
}

export function loadBlobStoreConfig(env: Record<string, string | undefined>, tomlText?: string): BlobStoreConfig | null {
  const toml = tomlText ? parseBlobStoreToml(tomlText) : {};
  const get = (k: EnvKey): string | undefined => {
    const v = env[k] ?? toml[KEYS[k]];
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
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new BlobConfigError(`${name(k)} must be a whole number from ${min} to ${max}`);
    return n;
  };

  const driver = get('ANCESTRY_BLOB_DRIVER');
  if (driver === undefined) return null;
  const signedUrlSeconds = integer('ANCESTRY_SIGNED_URL_SECONDS', DEFAULT_SIGNED_URL_SECONDS, 1, 604_800);
  const cacheDir = get('ANCESTRY_BLOB_CACHE_DIR');
  const cache: CacheConfig = { ...(cacheDir ? { dir: cacheDir } : {}), maxBytes: integer('ANCESTRY_BLOB_CACHE_MAX_BYTES', DEFAULT_CACHE_MAX_BYTES, 0, Number.MAX_SAFE_INTEGER) };

  if (driver === 'local') return { driver, dir: required('ANCESTRY_BLOB_DIR'), signedUrlSeconds, cache };
  if (driver === 's3') {
    const endpoint = required('ANCESTRY_S3_ENDPOINT');
    if (!/^https?:\/\/[^/\s]+/.test(endpoint)) throw new BlobConfigError(`${name('ANCESTRY_S3_ENDPOINT')} must be an http(s) URL`);
    return {
      driver,
      endpoint,
      bucket: required('ANCESTRY_S3_BUCKET'),
      region: get('ANCESTRY_S3_REGION') ?? 'auto',
      accessKeyId: required('ANCESTRY_S3_ACCESS_KEY_ID'),
      secretAccessKey: required('ANCESTRY_S3_SECRET_ACCESS_KEY'),
      signedUrlSeconds,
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

/** Create the configured store. The S3 driver (and the AWS SDK) is loaded only when used. */
export async function createBlobStore(config: BlobStoreConfig, ctx: { dataRepoRoot?: string } = {}): Promise<BlobStore> {
  if (config.driver === 'local') {
    return createLocalBlobStore({ dir: config.dir, ...(ctx.dataRepoRoot ? { dataRepoRoot: ctx.dataRepoRoot } : {}) });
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
