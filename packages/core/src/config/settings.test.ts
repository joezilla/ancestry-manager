import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBlobStoreConfig } from '../blobs/config.js';
import { writeAppSettings, writeSecrets } from './app-settings.js';
import { blobStoreAppLayer, describeWizardFields, loadSettingsSnapshot, readTomlTopString, resolveDataRepoRoot, resolveGitIdentity, resolvePushIntervalMinutes } from './settings.js';

/** Story 28.2 — env > toml > app-written files > default (server-deployment-spec §3). */
describe('settings precedence', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-settings-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const env = (extra: Record<string, string> = {}): Record<string, string> => ({ ANCESTRY_CONFIG_DIR: dir, ...extra });

  it('keeps the historical flat-key semantics of the toml reader', () => {
    expect(readTomlTopString('# c\ndata_repo_root = "/r"\n', 'data_repo_root')).toBe('/r');
    expect(readTomlTopString("data_repo_root = '/r'\n", 'data_repo_root')).toBeUndefined();
    expect(readTomlTopString(undefined, 'x')).toBeUndefined();
  });

  it('data repo root: env, then toml, then the app file', async () => {
    await writeAppSettings(dir, { data_repo_root: '/from-app' });
    expect(resolveDataRepoRoot(await loadSettingsSnapshot(env()), env())).toMatchObject({ value: '/from-app', source: 'app' });
    await writeFile(path.join(dir, '.ancestry-manager.toml'), 'data_repo_root = "/from-toml"\n');
    expect(resolveDataRepoRoot(await loadSettingsSnapshot(env()), env())).toMatchObject({ value: '/from-toml', source: 'toml' });
    const e = env({ ANCESTRY_DATA_REPO_ROOT: '/from-env' });
    expect(resolveDataRepoRoot(await loadSettingsSnapshot(e), e)).toMatchObject({ value: '/from-env', source: 'env' });
    const empty = env({ ANCESTRY_DATA_REPO_ROOT: '' });
    expect(resolveDataRepoRoot(await loadSettingsSnapshot(empty), empty).source).toBe('toml');
  });

  it('git identity needs both name and email; new env vars win', async () => {
    await writeAppSettings(dir, { git_identity_name: 'App', git_identity_email: 'app@example.invalid' });
    expect(resolveGitIdentity(await loadSettingsSnapshot(env()), env())).toEqual({ name: 'App', email: 'app@example.invalid' });
    const e = env({ ANCESTRY_GIT_NAME: 'Env' });
    expect(resolveGitIdentity(await loadSettingsSnapshot(e), e)).toEqual({ name: 'Env', email: 'app@example.invalid' });
  });

  it('push interval: default 15, validated', async () => {
    expect(resolvePushIntervalMinutes(await loadSettingsSnapshot(env()), env())).toMatchObject({ value: 15, source: 'default' });
    await writeFile(path.join(dir, '.ancestry-manager.toml'), 'push_interval_minutes = 30\n');
    expect(resolvePushIntervalMinutes(await loadSettingsSnapshot(env()), env())).toMatchObject({ value: 30, source: 'toml' });
    const bad = env({ ANCESTRY_PUSH_INTERVAL_MINUTES: '0' });
    expect(() => resolvePushIntervalMinutes({ configDir: dir, tomlText: undefined, app: {}, secrets: {} }, bad)).toThrow(/1 to 1440/);
  });

  it('blob store: the app layer is the lowest, below env and toml', async () => {
    await writeAppSettings(dir, { blob_store: { driver: 's3', s3_endpoint: 'https://app.example', s3_bucket: 'app-bucket' } });
    await writeSecrets(dir, { s3_access_key_id: 'APPKEY', s3_secret_access_key: 'APPSECRET' });
    const snap = await loadSettingsSnapshot(env());
    const fromApp = loadBlobStoreConfig({}, snap.tomlText, blobStoreAppLayer(snap, {}));
    expect(fromApp).toMatchObject({ driver: 's3', bucket: 'app-bucket', endpoint: 'https://app.example', accessKeyId: 'APPKEY' });
    // 28.2 review: once env or toml set any blob-store setting, the app layer (and its keys) is off as a whole.
    expect(blobStoreAppLayer(snap, { ANCESTRY_S3_ENDPOINT: 'https://other.example' })).toEqual({});
    const withToml = { ...snap, tomlText: '[blob_store]\ns3_bucket = "toml-bucket"\n' };
    expect(blobStoreAppLayer(withToml, {})).toEqual({});
    // The toml names no driver, so there is no store at all: never a mix with the app's endpoint and keys.
    expect(loadBlobStoreConfig({}, withToml.tomlText, blobStoreAppLayer(withToml, {}))).toBeNull();
    // Without the app layer, behaviour is exactly as before.
    expect(loadBlobStoreConfig({}, undefined)).toBeNull();
  });

  it('wizard fields report source and lock; secrets only say whether they are set', async () => {
    await writeAppSettings(dir, { git_identity_name: 'App', blob_store: { driver: 's3', s3_bucket: 'b' } });
    await writeSecrets(dir, { s3_secret_access_key: 'NEVER-SHOWN' });
    await writeFile(path.join(dir, '.ancestry-manager.toml'), 'git_identity_email = "toml@example.invalid"\n');
    const e = env({ ANCESTRY_S3_ENDPOINT: 'https://env.example' });
    const f = describeWizardFields(await loadSettingsSnapshot(e), e);
    expect(f.git_identity_name).toMatchObject({ source: 'app', locked: false, value: 'App' });
    expect(f.git_identity_email).toMatchObject({ source: 'toml', locked: true, value: 'toml@example.invalid' });
    expect(f['blob_store.s3_endpoint']).toMatchObject({ source: 'env', locked: true, env: 'ANCESTRY_S3_ENDPOINT' });
    // The env sets a blob setting, so every blob field is locked and the saved secret is not used.
    expect(f['blob_store.s3_secret_access_key']).toMatchObject({ source: 'env', locked: true, set: false });
    expect(f['blob_store.s3_bucket']).toMatchObject({ locked: true });
    const noEnv = describeWizardFields(await loadSettingsSnapshot(env()), env());
    expect(noEnv['blob_store.s3_secret_access_key']).toEqual({ source: 'app', locked: false, set: true, env: 'ANCESTRY_S3_SECRET_ACCESS_KEY' });
    expect(noEnv['blob_store.s3_access_key_id']).toMatchObject({ set: false });
    expect(JSON.stringify(f)).not.toContain('NEVER-SHOWN');
    expect(f.push_interval_minutes).toMatchObject({ source: 'default', value: 15 });
  });

  it('a broken [blob_store] locks the blob fields with the error', async () => {
    await writeFile(path.join(dir, '.ancestry-manager.toml'), '[blob_store]\ndriver = s3\n');
    const f = describeWizardFields(await loadSettingsSnapshot(env()), env());
    expect(f['blob_store.driver']).toMatchObject({ locked: true, source: 'toml', error: expect.stringMatching(/blob_store/) });
  });

  it('push interval accepts quoted or bare numbers and refuses anything else', async () => {
    const snap = (t: string) => ({ configDir: dir, tomlText: t, app: {}, secrets: {} });
    expect(resolvePushIntervalMinutes(snap('push_interval_minutes = "20" # note\n'), {}).value).toBe(20);
    for (const bad of ['15m', '-5', '15.5', '1_0', '0']) {
      expect(() => resolvePushIntervalMinutes(snap(`push_interval_minutes = ${bad}\n`), {})).toThrow(/1 to 1440/);
    }
    expect(() => resolvePushIntervalMinutes(snap(''), { ANCESTRY_PUSH_INTERVAL_MINUTES: '1e1' })).toThrow();
  });

  it('an unreadable toml is an error, a missing one is not', async () => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(path.join(dir, '.ancestry-manager.toml')); // EISDIR
    await expect(loadSettingsSnapshot(env())).rejects.toThrow(/cannot be read/);
  });

  it('a relative toml data_repo_root resolves against ANCESTRY_CONFIG_DIR', async () => {
    await writeFile(path.join(dir, '.ancestry-manager.toml'), 'data_repo_root = "repo"\n');
    expect(resolveDataRepoRoot(await loadSettingsSnapshot(env()), env()).value).toBe(path.join(dir, 'repo'));
  });
});
