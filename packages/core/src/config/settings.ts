import { readFile } from 'node:fs/promises';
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
  try {
    return await readFile(configFilePath(env, fallback), 'utf8');
  } catch {
    return undefined;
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
  return v === undefined || v === '' ? undefined : v;
};

export interface Resolved<T> {
  value: T | undefined;
  source: SettingSource;
}

function pick<T>(envV: T | undefined, tomlV: T | undefined, appV: T | undefined, dflt?: T): Resolved<T> {
  if (envV !== undefined) return { value: envV, source: 'env' };
  if (tomlV !== undefined) return { value: tomlV, source: 'toml' };
  if (appV !== undefined) return { value: appV, source: 'app' };
  return { value: dflt, source: 'default' };
}

export function resolveDataRepoRoot(snap: SettingsSnapshot, env: Env = process.env): Resolved<string> {
  return pick(envValue(env, 'ANCESTRY_DATA_REPO_ROOT'), readTomlTopString(snap.tomlText, 'data_repo_root') || undefined, snap.app.data_repo_root);
}

export function resolveGitIdentity(snap: SettingsSnapshot, env: Env = process.env): { name: string; email: string } | undefined {
  const name = pick(envValue(env, 'ANCESTRY_GIT_NAME'), readTomlTopString(snap.tomlText, 'git_identity_name') || undefined, snap.app.git_identity_name).value;
  const email = pick(envValue(env, 'ANCESTRY_GIT_EMAIL'), readTomlTopString(snap.tomlText, 'git_identity_email') || undefined, snap.app.git_identity_email).value;
  return name && email ? { name, email } : undefined;
}

export const DEFAULT_PUSH_INTERVAL_MINUTES = 15;

function parseInterval(raw: string | undefined, where: string): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1440) throw new SettingsError(`${where} must be a whole number of minutes from 1 to 1440`);
  return n;
}

export function resolvePushIntervalMinutes(snap: SettingsSnapshot, env: Env = process.env): Resolved<number> {
  return pick(
    parseInterval(envValue(env, 'ANCESTRY_PUSH_INTERVAL_MINUTES'), 'ANCESTRY_PUSH_INTERVAL_MINUTES'),
    parseInterval(readTomlTopString(snap.tomlText, 'push_interval_minutes') ?? tomlNumber(snap.tomlText, 'push_interval_minutes'), 'push_interval_minutes'),
    snap.app.push_interval_minutes,
    DEFAULT_PUSH_INTERVAL_MINUTES,
  );
}

function tomlNumber(text: string | undefined, key: string): string | undefined {
  if (!text) return undefined;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('[')) return undefined; // top-level only
    const m = t.match(/^([A-Za-z0-9_]+)\s*=\s*([0-9]+)\s*(?:#.*)?$/);
    if (m && m[1] === key) return m[2];
  }
  return undefined;
}

/**
 * The `[blob_store]` layer from the app files, in toml key names, for
 * `loadBlobStoreConfig(env, tomlText, app)`. Secrets come from `secrets.json`.
 */
export function blobStoreAppLayer(snap: SettingsSnapshot): Record<string, string> {
  const out: Record<string, string> = {};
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
}

/** Every wizard field with its source and lock state. Secrets report only `set`. */
export function describeWizardFields(snap: SettingsSnapshot, env: Env = process.env): Record<WizardFieldKey, FieldState> {
  let blobToml: Record<string, string> = {};
  if (snap.tomlText) {
    try {
      blobToml = parseTomlTable(snap.tomlText, 'blob_store', (m) => new SettingsError(m));
    } catch {
      blobToml = {};
    }
  }
  const appBlob = blobStoreAppLayer(snap);
  const out = {} as Record<WizardFieldKey, FieldState>;
  for (const f of WIZARD_FIELDS) {
    let r: Resolved<string | number>;
    if (f.key.startsWith('blob_store.')) {
      const k = f.key.slice('blob_store.'.length);
      r = pick<string | number>(envValue(env, f.env), blobToml[k] || undefined, appBlob[k] || undefined);
    } else if (f.key === 'push_interval_minutes') {
      try {
        r = resolvePushIntervalMinutes(snap, env);
      } catch {
        r = { value: undefined, source: envValue(env, f.env) !== undefined ? 'env' : 'toml' };
      }
    } else {
      const appV = snap.app[f.key as 'data_repo_root' | 'git_identity_name' | 'git_identity_email'];
      r = pick<string | number>(envValue(env, f.env), readTomlTopString(snap.tomlText, f.key) || undefined, appV);
    }
    const state: FieldState = { source: r.source, locked: r.source === 'env' || r.source === 'toml', env: f.env };
    if (f.secret) state.set = r.value !== undefined && r.value !== '';
    else if (r.value !== undefined) state.value = r.value;
    out[f.key] = state;
  }
  return out;
}
