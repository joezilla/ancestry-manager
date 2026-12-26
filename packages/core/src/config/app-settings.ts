import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * Story 28.2 — the settings files the app writes (ADR-P5 decision 4,
 * server-deployment-spec §4). The hand-edited `.ancestry-manager.toml` is
 * never written; the wizard and Settings → Server write only these two files
 * in the config folder, atomically and at mode 0600. Secrets live only in
 * `secrets.json` and are never logged, returned by an API or put in an error.
 */

export const APP_SETTINGS_FILE = 'server-settings.json';
export const SECRETS_FILE = 'secrets.json';
const VERSION = 1;

export interface AppBlobStoreSettings {
  driver: 's3' | 'local';
  dir?: string;
  s3_endpoint?: string;
  s3_bucket?: string;
  s3_region?: string;
}

export interface AppSettings {
  data_repo_root?: string;
  git_identity_name?: string;
  git_identity_email?: string;
  push_interval_minutes?: number;
  blob_store?: AppBlobStoreSettings;
  setup_completed_at?: string;
}

export interface AppSecrets {
  s3_access_key_id?: string;
  s3_secret_access_key?: string;
}

export class AppSettingsError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid' | 'config-read-only' = 'invalid',
  ) {
    super(message);
    this.name = 'AppSettingsError';
  }
}

export type SettingsWarn = (message: string) => void;

const SETTINGS_KEYS = new Set(['data_repo_root', 'git_identity_name', 'git_identity_email', 'push_interval_minutes', 'blob_store', 'setup_completed_at']);
const BLOB_KEYS = new Set(['driver', 'dir', 's3_endpoint', 's3_bucket', 's3_region']);
const SECRET_KEYS = new Set(['s3_access_key_id', 's3_secret_access_key']);

async function readJsonFile(file: string): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new AppSettingsError(`${path.basename(file)} could not be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Never echo the content: it may hold a secret.
    throw new AppSettingsError(`${path.basename(file)} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new AppSettingsError(`${path.basename(file)} must hold a JSON object`);
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== VERSION) throw new AppSettingsError(`${path.basename(file)} has an unsupported version (expected ${VERSION})`);
  return obj;
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function cleanSettings(raw: Record<string, unknown>, file: string, warn?: SettingsWarn): AppSettings {
  const out: AppSettings = {};
  for (const key of Object.keys(raw)) {
    if (key !== 'version' && !SETTINGS_KEYS.has(key)) warn?.(`${file}: unknown key "${key}" ignored`);
  }
  const bad = (key: string): never => {
    throw new AppSettingsError(`${file}: "${key}" has the wrong type`);
  };
  for (const key of ['data_repo_root', 'git_identity_name', 'git_identity_email', 'setup_completed_at'] as const) {
    const v = raw[key];
    if (v === undefined || v === null) continue;
    if (!isStr(v)) bad(key);
    out[key] = v as string;
  }
  // 28.2 review: paths the app writes are absolute (no dependence on the start folder).
  if (out.data_repo_root !== undefined && !path.isAbsolute(out.data_repo_root)) throw new AppSettingsError(`${file}: "data_repo_root" must be an absolute path`);
  const interval = raw.push_interval_minutes;
  if (interval !== undefined && interval !== null) {
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1 || interval > 1440) bad('push_interval_minutes');
    out.push_interval_minutes = interval as number;
  }
  const blob = raw.blob_store;
  if (blob !== undefined && blob !== null) {
    if (typeof blob !== 'object' || Array.isArray(blob)) bad('blob_store');
    const b = blob as Record<string, unknown>;
    for (const key of Object.keys(b)) if (!BLOB_KEYS.has(key)) warn?.(`${file}: unknown key "blob_store.${key}" ignored`);
    if (b.driver !== 's3' && b.driver !== 'local') bad('blob_store.driver');
    const clean: AppBlobStoreSettings = { driver: b.driver as 's3' | 'local' };
    for (const key of ['dir', 's3_endpoint', 's3_bucket', 's3_region'] as const) {
      const v = b[key];
      if (v === undefined || v === null) continue;
      if (!isStr(v)) bad(`blob_store.${key}`);
      clean[key] = v as string;
    }
    if (clean.dir !== undefined && !path.isAbsolute(clean.dir)) throw new AppSettingsError(`${file}: "blob_store.dir" must be an absolute path`);
    out.blob_store = clean;
  }
  return out;
}

function cleanSecrets(raw: Record<string, unknown>, file: string, warn?: SettingsWarn): AppSecrets {
  const out: AppSecrets = {};
  for (const key of Object.keys(raw)) {
    if (key === 'version') continue;
    if (!SECRET_KEYS.has(key)) {
      warn?.(`${file}: unknown key "${key}" ignored`);
      continue;
    }
    const v = raw[key];
    if (v === undefined || v === null) continue;
    if (!isStr(v)) throw new AppSettingsError(`${file}: "${key}" has the wrong type`);
    out[key as keyof AppSecrets] = v;
  }
  return out;
}

export async function readAppSettings(dir: string, warn?: SettingsWarn): Promise<AppSettings> {
  return cleanSettings(await readJsonFile(path.join(dir, APP_SETTINGS_FILE)), APP_SETTINGS_FILE, warn);
}

export async function readSecrets(dir: string, warn?: SettingsWarn): Promise<AppSecrets> {
  return cleanSecrets(await readJsonFile(path.join(dir, SECRETS_FILE)), SECRETS_FILE, warn);
}

/** Write `data` to `file` atomically at mode 0600: temp file in the same folder, fsync, rename, fsync the folder. */
export async function writeFileAtomic0600(file: string, data: string): Promise<void> {
  const dir = path.dirname(file);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    throw writeError(err, file);
  }
  const tmp = path.join(dir, `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const fh = await open(tmp, 'wx', 0o600);
    try {
      await fh.writeFile(data, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw writeError(err, file);
  }
  try {
    const dh = await open(dir, 'r');
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  } catch {
    // Folder fsync isn't supported everywhere; the rename already happened.
  }
}

function writeError(err: unknown, file: string): AppSettingsError {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') {
    return new AppSettingsError(`${path.basename(file)} cannot be written: the config folder is read-only`, 'config-read-only');
  }
  return new AppSettingsError(`${path.basename(file)} could not be written (${code ?? 'error'})`);
}

type Patch<T> = { [K in keyof T]?: T[K] | null };

/** 28.2 review: one write at a time per file, so two saves can't drop each other's changes. */
const queues = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(key, next.catch(() => undefined));
  return next;
}

/** Merge `patch` into `server-settings.json` (shallow; `blob_store` is replaced whole; `null` removes a key). */
export async function writeAppSettings(dir: string, patch: Patch<AppSettings>): Promise<AppSettings> {
  return serialized(path.join(path.resolve(dir), APP_SETTINGS_FILE), () => writeAppSettingsNow(dir, patch));
}

async function writeAppSettingsNow(dir: string, patch: Patch<AppSettings>): Promise<AppSettings> {
  const current = await readAppSettings(dir);
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else if (v !== undefined) next[k] = v;
  }
  const cleaned = cleanSettings({ version: VERSION, ...next }, APP_SETTINGS_FILE);
  await writeFileAtomic0600(path.join(dir, APP_SETTINGS_FILE), `${JSON.stringify({ version: VERSION, ...cleaned }, null, 2)}\n`);
  return cleaned;
}

/** Merge `patch` into `secrets.json` (`null` removes a key). */
export async function writeSecrets(dir: string, patch: Patch<AppSecrets>): Promise<void> {
  return serialized(path.join(path.resolve(dir), SECRETS_FILE), () => writeSecretsNow(dir, patch));
}

async function writeSecretsNow(dir: string, patch: Patch<AppSecrets>): Promise<void> {
  const current = await readSecrets(dir);
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else if (v !== undefined) next[k] = v;
  }
  const cleaned = cleanSecrets({ version: VERSION, ...next }, SECRETS_FILE);
  await writeFileAtomic0600(path.join(dir, SECRETS_FILE), `${JSON.stringify({ version: VERSION, ...cleaned }, null, 2)}\n`);
}
