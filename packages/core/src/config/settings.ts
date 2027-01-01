import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readAppSettings, readSecrets, type AppSecrets, type AppSettings, type SettingsWarn } from './app-settings.js';
import { configDir, configFilePath } from './paths.js';
import { parseTomlTable } from './toml-table.js';

/**
 * Story 28.2 — one place that resolves settings from their four sources
 * (ADR-P5 decision 4, server-deployment-spec §3):
 *
 *   environment  >  .ancestry-manager.toml  >  server-settings.json / secrets.json  >  default
 *
 * An empty environment variable counts as unset (as before). A value from the
 * environment or the toml is "locked": the wizard can't change it.
 */

type Env = Record<string, string | undefined>;

export type SettingSource = 'env' | 'toml' | 'app' | 'default';

export interface SettingsSnapshot {
  configDir: string;
  /** The whole `.ancestry-manager.toml` text, or undefined when there is none. */
  tomlText: string | undefined;
  app: AppSettings;
  secrets: AppSecrets;
}

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

/** The toml text from the config folder (`ANCESTRY_CONFIG_DIR`, else `fallback`), or undefined. */
export async function readConfigToml(env: Env = process.env, fallback: string = process.cwd()): Promise<string | undefined> {
  const file = configFilePath(env, fallback); // a bad ANCESTRY_CONFIG_DIR throws ConfigPathError
  try {
    return await readFile(file, 'utf8');
  } catch (err) {
    // 28.2 review: only a missing file counts as "no toml"; an unreadable one (EACCES on a
    // mounted /config) must not silently drop [auth] and [blob_store].
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new SettingsError(`.ancestry-manager.toml cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'}): check its owner and mode`);
  }
}

/**
 * A flat `key = "value"` string from the toml text, with the reader's
 * historical semantics: any line, double-quoted value, first match wins.
 */
export function readTomlTopString(text: string | undefined, key: string): string | undefined {
  if (!text) return undefined;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"$/);
    if (m && m[1] === key) return m[2];
  }
  return undefined;
}

/** Read the toml and both app files from the config folder. */
export async function loadSettingsSnapshot(env: Env = process.env, fallback: string = process.cwd(), warn?: SettingsWarn): Promise<SettingsSnapshot> {
  const dir = configDir(env, fallback);
  const [tomlText, app, secrets] = await Promise.all([readConfigToml(env, fallback), readAppSettings(dir, warn), readSecrets(dir, warn)]);
  return { configDir: dir, tomlText, app, secrets };
}

const envValue = (env: Env, key: string): string | undefined => {
  const v = env[key];
  return v === undefined || v.trim() === '' ? undefined : v;
};

export interface Resolved<T> {
  value: T | undefined;
  source: SettingSource;
  /** True when the environment or the toml sets it (the wizard can't change it). */
  locked: boolean;
}

function pick<T>(envV: T | undefined, tomlV: T | undefined, appV: T | undefined, dflt?: T): Resolved<T> {
  if (envV !== undefined) return { value: envV, source: 'env', locked: true };
  if (tomlV !== undefined) return { value: tomlV, source: 'toml', locked: true };
  if (appV !== undefined) return { value: appV, source: 'app', locked: false };
  return { value: dflt, source: 'default', locked: false };
}

export function resolveDataRepoRoot(snap: SettingsSnapshot, env: Env = process.env): Resolved<string> {
  let toml = readTomlTopString(snap.tomlText, 'data_repo_root') || undefined;
  // 28.2 review: with ANCESTRY_CONFIG_DIR set, a relative toml path is relative to that folder
  // (without it, the historical start-folder behaviour stays).
  if (toml !== undefined && !path.isAbsolute(toml) && envValue(env, 'ANCESTRY_CONFIG_DIR') !== undefined) toml = path.resolve(snap.configDir, toml);
  return pick(envValue(env, 'ANCESTRY_DATA_REPO_ROOT'), toml, snap.app.data_repo_root);
}

export function resolveGitIdentity(snap: SettingsSnapshot, env: Env = process.env): { name: string; email: string } | undefined {
  const name = pick(envValue(env, 'ANCESTRY_GIT_NAME'), readTomlTopString(snap.tomlText, 'git_identity_name') || undefined, snap.app.git_identity_name).value;
  const email = pick(envValue(env, 'ANCESTRY_GIT_EMAIL'), readTomlTopString(snap.tomlText, 'git_identity_email') || undefined, snap.app.git_identity_email).value;
  return name && email ? { name, email } : undefined;
}

export const DEFAULT_PUSH_INTERVAL_MINUTES = 15;

function parseInterval(raw: string | undefined, where: string): number | undefined {
  if (raw === undefined) return undefined;
  const t = raw.trim();
  if (!/^\d{1,4}$/.test(t) || Number(t) < 1 || Number(t) > 1440) throw new SettingsError(`${where} must be a whole number of minutes from 1 to 1440`);
  return Number(t);
}

export function resolvePushIntervalMinutes(snap: SettingsSnapshot, env: Env = process.env): Resolved<number> {
  return pick(
    parseInterval(envValue(env, 'ANCESTRY_PUSH_INTERVAL_MINUTES'), 'ANCESTRY_PUSH_INTERVAL_MINUTES'),
    parseInterval(tomlTopRaw(snap.tomlText, 'push_interval_minutes'), 'push_interval_minutes in .ancestry-manager.toml'),
    snap.app.push_interval_minutes,
    DEFAULT_PUSH_INTERVAL_MINUTES,
  );
}

/** Story 29.4 (git-refs-spec §3) — the branch pool's limits. */
export const DEFAULT_MAX_OPEN_BRANCHES_SETTING = 8;
export const DEFAULT_BRANCH_IDLE_MINUTES = 30;

function parseWhole(raw: string | undefined, where: string, min: number, max: number, unit: string): number | undefined {
  if (raw === undefined) return undefined;
  const t = raw.trim();
  if (!/^\d{1,5}$/.test(t) || Number(t) < min || Number(t) > max) throw new SettingsError(`${where} must be a whole number${unit} from ${min} to ${max}`);
  return Number(t);
}

/**
 * `max_open_branches` (1–32, default 8) and `branch_idle_minutes` (1–1440,
 * default 30), from ANCESTRY_MAX_OPEN_BRANCHES / ANCESTRY_BRANCH_IDLE_MINUTES
 * or the top level of `.ancestry-manager.toml`.
 */
export function resolveBranchPoolSettings(snap: SettingsSnapshot, env: Env = process.env): { maxOpen: number; idleMinutes: number } {
  const maxOpen = pick(
    parseWhole(envValue(env, 'ANCESTRY_MAX_OPEN_BRANCHES'), 'ANCESTRY_MAX_OPEN_BRANCHES', 1, 32, ''),
    parseWhole(tomlTopRaw(snap.tomlText, 'max_open_branches'), 'max_open_branches in .ancestry-manager.toml', 1, 32, ''),
    undefined,
    DEFAULT_MAX_OPEN_BRANCHES_SETTING,
  ).value as number;
  const idleMinutes = pick(
    parseWhole(envValue(env, 'ANCESTRY_BRANCH_IDLE_MINUTES'), 'ANCESTRY_BRANCH_IDLE_MINUTES', 1, 1440, ' of minutes'),
    parseWhole(tomlTopRaw(snap.tomlText, 'branch_idle_minutes'), 'branch_idle_minutes in .ancestry-manager.toml', 1, 1440, ' of minutes'),
    undefined,
    DEFAULT_BRANCH_IDLE_MINUTES,
  ).value as number;
  return { maxOpen, idleMinutes };
}

/**
 * A top-level toml value as text: `key = 123`, `key = "123"` or `key = '123'`, optional
 * comment. A present but unreadable line returns its raw text so the caller can refuse it.
 */
function tomlTopRaw(text: string | undefined, key: string): string | undefined {
  if (!text) return undefined;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('[')) return undefined; // top-level only
    const m = t.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m || m[1] !== key) continue;
    const v = (m[2] ?? '').replace(/\s+#.*$/, '').trim();
    const q = /^"([^"]*)"$/.exec(v) ?? /^'([^']*)'$/.exec(v);
    return q ? q[1] : v;
  }
  return undefined;
}

/**
 * The `[blob_store]` layer from the app files, in toml key names, for
 * `loadBlobStoreConfig(env, tomlText, app)`. Secrets come from `secrets.json`.
 */
export function blobStoreAppLayer(snap: SettingsSnapshot, env: Env = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  // 28.2 review: the app-written blob store (and its keys) is used as a whole or not at all.
  // Once the environment or the toml sets any blob-store setting, the wizard's values are
  // ignored, so saved credentials are never sent to an endpoint someone else configured.
  if (blobStoreSetOutsideApp(snap, env) !== null) return out;
  const b = snap.app.blob_store;
  if (b) {
    out.driver = b.driver;
    if (b.dir) out.dir = b.dir;
    if (b.s3_endpoint) out.s3_endpoint = b.s3_endpoint;
    if (b.s3_bucket) out.s3_bucket = b.s3_bucket;
    if (b.s3_region) out.s3_region = b.s3_region;
  }
  if (snap.secrets.s3_access_key_id) out.s3_access_key_id = snap.secrets.s3_access_key_id;
  if (snap.secrets.s3_secret_access_key) out.s3_secret_access_key = snap.secrets.s3_secret_access_key;
  return out;
}

const BLOB_ENV_KEYS = ['ANCESTRY_BLOB_DRIVER', 'ANCESTRY_BLOB_DIR', 'ANCESTRY_S3_ENDPOINT', 'ANCESTRY_S3_BUCKET', 'ANCESTRY_S3_REGION', 'ANCESTRY_S3_ACCESS_KEY_ID', 'ANCESTRY_S3_SECRET_ACCESS_KEY'];
const BLOB_TOML_KEYS = ['driver', 'dir', 's3_endpoint', 's3_bucket', 's3_region', 's3_access_key_id', 's3_secret_access_key'];

/** 'env' or 'toml' when either sets a blob-store connection setting (then the app layer is off), else null. Throws on a broken [blob_store]. */
export function blobStoreSetOutsideApp(snap: SettingsSnapshot, env: Env = process.env): 'env' | 'toml' | null {
  if (BLOB_ENV_KEYS.some((k) => envValue(env, k) !== undefined)) return 'env';
  if (snap.tomlText) {
    const t = parseTomlTable(snap.tomlText, 'blob_store', (m) => new SettingsError(m));
    if (BLOB_TOML_KEYS.some((k) => (t[k] ?? '') !== '')) return 'toml';
  }
  return null;
}

/** The fields the wizard and Settings → Server can write (spec §3), in a stable order. */
export const WIZARD_FIELDS = [
  { key: 'data_repo_root', env: 'ANCESTRY_DATA_REPO_ROOT', secret: false },
  { key: 'git_identity_name', env: 'ANCESTRY_GIT_NAME', secret: false },
  { key: 'git_identity_email', env: 'ANCESTRY_GIT_EMAIL', secret: false },
  { key: 'push_interval_minutes', env: 'ANCESTRY_PUSH_INTERVAL_MINUTES', secret: false },
  { key: 'blob_store.driver', env: 'ANCESTRY_BLOB_DRIVER', secret: false },
  { key: 'blob_store.dir', env: 'ANCESTRY_BLOB_DIR', secret: false },
  { key: 'blob_store.s3_endpoint', env: 'ANCESTRY_S3_ENDPOINT', secret: false },
  { key: 'blob_store.s3_bucket', env: 'ANCESTRY_S3_BUCKET', secret: false },
  { key: 'blob_store.s3_region', env: 'ANCESTRY_S3_REGION', secret: false },
  { key: 'blob_store.s3_access_key_id', env: 'ANCESTRY_S3_ACCESS_KEY_ID', secret: true },
  { key: 'blob_store.s3_secret_access_key', env: 'ANCESTRY_S3_SECRET_ACCESS_KEY', secret: true },
] as const;

export type WizardFieldKey = (typeof WIZARD_FIELDS)[number]['key'];

export interface FieldState {
  source: SettingSource;
  locked: boolean;
  /** Present for non-secret fields that have a value. */
  value?: string | number;
  /** Present for secret fields: whether a value exists anywhere. Never the value. */
  set?: boolean;
  /** The environment variable that sets it, so the UI can name it. */
  env: string;
  /** Set when the config can't be read for this field (e.g. a broken [blob_store] table). */
  error?: string;
}

/** Every wizard field with its source and lock state. Secrets report only `set`. */
export function describeWizardFields(snap: SettingsSnapshot, env: Env = process.env): Record<WizardFieldKey, FieldState> {
  let blobToml: Record<string, string> = {};
  let blobError: string | undefined;
  let blobOutside: 'env' | 'toml' | null = null;
  try {
    if (snap.tomlText) blobToml = parseTomlTable(snap.tomlText, 'blob_store', (m) => new SettingsError(m));
    blobOutside = blobStoreSetOutsideApp(snap, env);
  } catch (err) {
    blobError = (err as Error).message;
  }
  const appBlob = blobError ? {} : blobStoreAppLayer(snap, env);
  const out = {} as Record<WizardFieldKey, FieldState>;
  for (const f of WIZARD_FIELDS) {
    let r: Resolved<string | number>;
    if (f.key.startsWith('blob_store.')) {
      const k = f.key.slice('blob_store.'.length);
      r = pick<string | number>(envValue(env, f.env), blobToml[k] || undefined, appBlob[k] || undefined);
      if (blobError) r = { ...r, source: 'toml', locked: true };
      else if (blobOutside !== null && !r.locked) r = { ...r, source: blobOutside, locked: true }; // the app layer is off as a whole
    } else if (f.key === 'push_interval_minutes') {
      try {
        r = resolvePushIntervalMinutes(snap, env);
      } catch {
        r = { value: undefined, source: envValue(env, f.env) !== undefined ? 'env' : 'toml', locked: true };
      }
    } else {
      const appV = snap.app[f.key as 'data_repo_root' | 'git_identity_name' | 'git_identity_email'];
      r = pick<string | number>(envValue(env, f.env), readTomlTopString(snap.tomlText, f.key) || undefined, appV);
    }
    const state: FieldState = { source: r.source, locked: r.locked, env: f.env };
    if (blobError && f.key.startsWith('blob_store.')) state.error = blobError;
    if (f.secret) state.set = r.value !== undefined && r.value !== '';
    else if (r.value !== undefined) state.value = r.value;
    out[f.key] = state;
  }
  return out;
}
