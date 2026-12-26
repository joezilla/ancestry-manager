import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppSettingsError, readAppSettings, readSecrets, writeAppSettings, writeSecrets } from './app-settings.js';

/** Story 28.2 — the app-written settings files (server-deployment-spec §4). */
describe('app-written settings', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-app-settings-'));
  });
  afterEach(async () => {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });

  it('a missing file reads as empty', async () => {
    expect(await readAppSettings(dir)).toEqual({});
    expect(await readSecrets(dir)).toEqual({});
  });

  it('writes atomically at mode 0600, merges, and removes keys set to null', async () => {
    await writeAppSettings(dir, { git_identity_name: 'Server', push_interval_minutes: 15 });
    await writeAppSettings(dir, { git_identity_email: 'server@example.invalid', push_interval_minutes: null });
    expect(await readAppSettings(dir)).toEqual({ git_identity_name: 'Server', git_identity_email: 'server@example.invalid' });
    const st = await stat(path.join(dir, 'server-settings.json'));
    expect(st.mode & 0o777).toBe(0o600);
    // No temp files left behind.
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(JSON.parse(await readFile(path.join(dir, 'server-settings.json'), 'utf8')).version).toBe(1);
  });

  it('replaces blob_store as a whole', async () => {
    await writeAppSettings(dir, { blob_store: { driver: 's3', s3_bucket: 'a', s3_endpoint: 'https://e.example' } });
    await writeAppSettings(dir, { blob_store: { driver: 'local', dir: '/blobs' } });
    expect((await readAppSettings(dir)).blob_store).toEqual({ driver: 'local', dir: '/blobs' });
  });

  it('keeps secrets in their own 0600 file', async () => {
    await writeSecrets(dir, { s3_access_key_id: 'AKIAEXAMPLE', s3_secret_access_key: 'EXAMPLESECRET' });
    expect(await readSecrets(dir)).toEqual({ s3_access_key_id: 'AKIAEXAMPLE', s3_secret_access_key: 'EXAMPLESECRET' });
    expect((await stat(path.join(dir, 'secrets.json'))).mode & 0o777).toBe(0o600);
    expect(await readAppSettings(dir)).toEqual({});
  });

  it('errors name the file, never its content', async () => {
    await writeFile(path.join(dir, 'secrets.json'), '{"version":1,"s3_secret_access_key":"TOPSECRET"', 'utf8');
    const err = await readSecrets(dir).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(AppSettingsError);
    expect((err as Error).message).toMatch(/secrets\.json is not valid JSON/);
    expect((err as Error).message).not.toContain('TOPSECRET');
  });

  it('refuses an unknown version and wrong types', async () => {
    await writeFile(path.join(dir, 'server-settings.json'), '{"version":2}', 'utf8');
    await expect(readAppSettings(dir)).rejects.toThrow(/unsupported version/);
    await writeFile(path.join(dir, 'server-settings.json'), '{"version":1,"push_interval_minutes":0}', 'utf8');
    await expect(readAppSettings(dir)).rejects.toThrow(/push_interval_minutes/);
  });

  it('refuses relative paths and serializes concurrent saves', async () => {
    await expect(writeAppSettings(dir, { data_repo_root: 'data' })).rejects.toThrow(/absolute/);
    await expect(writeAppSettings(dir, { blob_store: { driver: 'local', dir: 'blobs' } })).rejects.toThrow(/absolute/);
    await Promise.all([writeAppSettings(dir, { git_identity_name: 'A' }), writeAppSettings(dir, { git_identity_email: 'a@example.invalid' }), writeAppSettings(dir, { push_interval_minutes: 5 })]);
    expect(await readAppSettings(dir)).toEqual({ git_identity_name: 'A', git_identity_email: 'a@example.invalid', push_interval_minutes: 5 });
  });

  it('warns about and ignores unknown keys', async () => {
    await writeFile(path.join(dir, 'server-settings.json'), '{"version":1,"surprise":true,"git_identity_name":"S"}', 'utf8');
    const warnings: string[] = [];
    expect(await readAppSettings(dir, (m) => warnings.push(m))).toEqual({ git_identity_name: 'S' });
    expect(warnings[0]).toMatch(/unknown key "surprise"/);
  });

  it.skipIf(process.getuid?.() === 0)('reports a read-only config folder', async () => {
    await chmod(dir, 0o500);
    const err = await writeAppSettings(dir, { git_identity_name: 'x' }).catch((e: unknown) => e as AppSettingsError);
    expect(err).toBeInstanceOf(AppSettingsError);
    expect((err as AppSettingsError).code).toBe('config-read-only');
  });
});
