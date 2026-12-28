import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { git } from '@ancestry-manager/core';
import { buildApp, setupAllowed } from '../app.js';
import { buildServerContext } from '../context.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { HTTP_PERMISSIONS } from '../auth/permissions.js';

/** Story 28.6 — first-run server setup: the gate and the setup API. */
const SECRET = 'TOP-SECRET-KEY-VALUE';
let base: string;
let data: string;
let config: string;
const saved: Record<string, string | undefined> = {};
const cleanups: Array<() => Promise<void>> = [];

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'ancestry-setup-'));
  data = path.join(base, 'data');
  config = path.join(base, 'config');
  await mkdir(data);
  await mkdir(config);
  for (const k of ['ANCESTRY_CONFIG_DIR', 'ANCESTRY_STATE_DIR', 'ANCESTRY_S3_ENDPOINT', 'ANCESTRY_GIT_NAME']) saved[k] = process.env[k];
  process.env.ANCESTRY_CONFIG_DIR = config;
  delete process.env.ANCESTRY_STATE_DIR;
  delete process.env.ANCESTRY_S3_ENDPOINT;
  delete process.env.ANCESTRY_GIT_NAME;
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // Work started by finish (index catch-up, state files) can still be writing for a moment;
  // retry on ENOTEMPTY instead of failing the test (seen once under full-suite load).
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function makeApp(opts: { serverMode?: boolean; setup?: boolean } = {}) {
  const ctx = await buildServerContext({ dataRepoRoot: data, useInMemoryIndex: true, blobStoreConfig: null, port: 3000, logger: pino({ level: 'silent' }) });
  if (opts.serverMode !== false) {
    ctx.serverMode = true;
    if (opts.setup !== false) {
      ctx.lifecycle = { status: 'setup-required' };
      ctx.serverSetup = { phase: 'needs-config' };
    }
  }
  const audit = vi.fn();
  ctx.audit = audit;
  const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
  cleanups.push(async () => {
    ctx.gitSync?.stop();
    await app.close();
    ctx.index.close();
  });
  return { app, ctx, audit };
}

async function waitPhase(app: Awaited<ReturnType<typeof makeApp>>['app'], phase: string) {
  await vi.waitFor(
    async () => {
      expect((await app.inject({ method: 'GET', url: '/api/server/setup' })).json().phase).toBe(phase);
    },
    { timeout: 15_000, interval: 50 },
  );
}

describe('setup gate', () => {
  it('allows only health, auth, the setup API and the web app', () => {
    expect(setupAllowed('GET', '/api/health')).toBe(true);
    expect(setupAllowed('POST', '/api/auth/login')).toBe(true);
    expect(setupAllowed('PUT', '/api/server/settings')).toBe(true);
    expect(setupAllowed('GET', '/setup/server')).toBe(true);
    expect(setupAllowed('GET', '/assets/app.js')).toBe(true);
    expect(setupAllowed('GET', '/api/people')).toBe(false);
    expect(setupAllowed('POST', '/mcp')).toBe(false);
    expect(setupAllowed('POST', '/somewhere')).toBe(false);
    // 28.6 review: encoded or dotted paths are matched the way the router will see them.
    expect(setupAllowed('GET', '/%61pi/people')).toBe(false);
    expect(setupAllowed('GET', '/x/../api/people')).toBe(false);
    expect(setupAllowed('GET', '/API/people')).toBe(false);
    expect(setupAllowed('POST', '/%6dcp')).toBe(false);
    expect(setupAllowed('GET', '/%zz')).toBe(false);
  });

  it('answers 503 server-setup-required elsewhere while setting up, and health says so', async () => {
    const { app } = await makeApp();
    const people = await app.inject({ method: 'GET', url: '/api/people' });
    expect(people.statusCode).toBe(503);
    expect(people.json().type).toMatch(/server-setup-required$/);
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'setup-required', server_mode: true });
  });

  it('setup routes are owner-only and 404 in local mode', async () => {
    for (const k of ['GET /api/server/setup', 'POST /api/server/deploy-key', 'POST /api/server/test/git', 'POST /api/server/test/blobs', 'PUT /api/server/settings', 'POST /api/server/finish']) {
      expect(HTTP_PERMISSIONS[k]).toBe('settings');
    }
    const { app } = await makeApp({ serverMode: false });
    expect((await app.inject({ method: 'GET', url: '/api/server/setup' })).statusCode).toBe(404);
  });
});

describe('setup API', () => {
  it('saves settings; secrets are never sent back; locked fields are refused', async () => {
    const { app } = await makeApp();
    let r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { basics: { git_identity_name: 'Ancestry Server', git_identity_email: 'server@example.invalid', push_interval_minutes: 30 } } });
    expect(r.statusCode).toBe(200);
    r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { blob_store: { driver: 's3', s3_endpoint: 'https://r2.example', s3_bucket: 'b', s3_access_key_id: 'AKIAEXAMPLE', s3_secret_access_key: SECRET } } });
    expect(r.statusCode).toBe(200);
    const state = await app.inject({ method: 'GET', url: '/api/server/setup' });
    expect(state.body).not.toContain(SECRET);
    expect(state.body).not.toContain('AKIAEXAMPLE');
    expect(state.json().fields['blob_store.s3_secret_access_key']).toMatchObject({ set: true, locked: false });
    expect(state.json().fields.push_interval_minutes).toMatchObject({ value: 30, source: 'app' });
    expect(JSON.parse(await readFile(path.join(config, 'secrets.json'), 'utf8')).s3_secret_access_key).toBe(SECRET);
    process.env.ANCESTRY_GIT_NAME = 'From Env';
    r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { basics: { git_identity_name: 'Other' } } });
    expect(r.statusCode).toBe(409);
    expect(r.json().detail).toMatch(/field-locked/);
    process.env.ANCESTRY_S3_ENDPOINT = 'https://env.example';
    r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { blob_store: { driver: 'none' } } });
    expect(r.statusCode).toBe(409);
  });

  it('tests a blob store (local driver) without keeping anything', async () => {
    const { app } = await makeApp();
    const dir = path.join(base, 'blobs');
    const r = await app.inject({ method: 'POST', url: '/api/server/test/blobs', payload: { driver: 'local', dir } });
    expect(r.json()).toMatchObject({ ok: true, steps: [{ name: 'put', ok: true }, { name: 'get', ok: true }, { name: 'delete', ok: true }] });
    const bad = await app.inject({ method: 'POST', url: '/api/server/test/blobs', payload: { driver: 's3', s3_endpoint: 'http://127.0.0.1:9', s3_bucket: 'b', s3_access_key_id: 'k', s3_secret_access_key: SECRET } });
    expect(bad.json().ok).toBe(false);
    expect(bad.body).not.toContain(SECRET);
  });

  it('finish needs the repo choice and the basics', async () => {
    const { app } = await makeApp();
    expect((await app.inject({ method: 'POST', url: '/api/server/finish' })).statusCode).toBe(409);
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' } } });
    const r = await app.inject({ method: 'POST', url: '/api/server/finish' });
    expect(r.statusCode).toBe(409);
    expect(r.json().detail).toMatch(/commit name and email/);
  });

  it('finish (empty archive) switches to ready in place', async () => {
    const { app, ctx, audit } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' }, basics: { git_identity_name: 'Ancestry Server', git_identity_email: 'server@example.invalid' } } });
    expect((await app.inject({ method: 'POST', url: '/api/server/finish' })).statusCode).toBe(202);
    await waitPhase(app, 'ready');
    expect(ctx.lifecycle?.status).toBe('ready');
    expect((await git(data, ['log', '--format=%an'])).trim()).toBe('Ancestry Server');
    expect(JSON.parse(await readFile(path.join(config, 'server-settings.json'), 'utf8')).setup_completed_at).toBeTruthy();
    expect((await app.inject({ method: 'GET', url: '/api/people' })).statusCode).not.toBe(503);
    expect(ctx.gitSync).toBeDefined();
    expect(audit).toHaveBeenCalledWith('server.setup.finished', expect.any(Object));
    expect((await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' } } })).statusCode).toBe(409);
    // Connect it to a GitHub remote later; a second remote is refused.
    const remote = path.join(base, 'later.git');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    expect((await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { remote_url: remote } })).statusCode).toBe(200);
    expect((await git(data, ['remote', 'get-url', 'origin'])).trim()).toBe(remote);
    expect((await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { remote_url: remote } })).statusCode).toBe(409);
    await vi.waitFor(async () => expect((await git(remote, ['branch', '--list', 'main'])).trim()).toContain('main'), { timeout: 10_000 });
  });

  it('finish (clone): a failure stays in setup; a retry with the right remote works and indexes', async () => {
    const remote = path.join(base, 'remote.git');
    const seed = path.join(base, 'seed');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    await git(base, ['clone', '-q', remote, seed]);
    await mkdir(path.join(seed, 'places'));
    const id = 'PL-01RRRRRRRRRRRRRRRRRRRRRRRR';
    await writeFile(path.join(seed, 'places', `${id}.md`), `---\nid: ${id}\ntype: place\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\nname: Somewhere\n---\n`);
    await git(seed, ['add', '-A']);
    await git(seed, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'seed']);
    await git(seed, ['push', '-q', 'origin', 'main']);
    const { app, ctx } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'clone', remote_url: path.join(base, 'missing.git') }, basics: { git_identity_name: 'S', git_identity_email: 's@example.invalid' } } });
    await app.inject({ method: 'POST', url: '/api/server/finish' });
    await waitPhase(app, 'failed');
    expect(ctx.lifecycle?.status).toBe('setup-required');
    expect((await app.inject({ method: 'GET', url: '/api/server/setup' })).json().error).toMatch(/clone failed/);
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'clone', remote_url: remote } } });
    await app.inject({ method: 'POST', url: '/api/server/finish' });
    await waitPhase(app, 'ready');
    expect(ctx.index.db.prepare('SELECT id FROM entities WHERE id = ?').get(id)).toBeTruthy();
  });

  it('two finish requests: one runs, the other is refused', async () => {
    const { app } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' }, basics: { git_identity_name: 'S', git_identity_email: 's@example.invalid' } } });
    const [a, b] = await Promise.all([app.inject({ method: 'POST', url: '/api/server/finish' }), app.inject({ method: 'POST', url: '/api/server/finish' })]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([202, 409]);
    await waitPhase(app, 'ready');
    expect((await git(data, ['rev-list', '--count', 'HEAD'])).trim()).toBe('1');
  });

  it('a failure after the repo step: the retry skips the repo step and finishes (empty archive)', async () => {
    const { app, ctx } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' }, basics: { git_identity_name: 'S', git_identity_email: 's@example.invalid' } } });
    // A broken blob store written behind the API's back (the API refuses it): the blobs step fails.
    const { writeAppSettings } = await import('@ancestry-manager/core');
    await writeAppSettings(config, { blob_store: { driver: 'local', dir: path.join(data, 'blobs') } });
    await app.inject({ method: 'POST', url: '/api/server/finish' });
    await waitPhase(app, 'failed');
    const failed = (await app.inject({ method: 'GET', url: '/api/server/setup' })).json();
    expect(failed.error).toMatch(/inside|outside|repo/i);
    expect(ctx.lifecycle?.status).toBe('setup-required');
    // The choice can't silently change now.
    expect((await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'clone', remote_url: path.join(base, 'x.git') } } })).statusCode).toBe(409);
    await writeAppSettings(config, { blob_store: null });
    await app.inject({ method: 'POST', url: '/api/server/finish' });
    await waitPhase(app, 'ready');
    expect((await git(data, ['rev-list', '--count', 'HEAD'])).trim()).toBe('1');
  });

  it('refuses a local blob folder inside the data, config or state folder', async () => {
    const { app } = await makeApp();
    for (const dir of [path.join(data, 'blobs'), config, 'relative/blobs']) {
      const r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { blob_store: { driver: 'local', dir } } });
      expect(r.statusCode).toBe(422);
    }
  });

  it('saved keys are not sent to another endpoint by the connection test', async () => {
    const { app } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { blob_store: { driver: 's3', s3_endpoint: 'https://r2.example', s3_bucket: 'b', s3_access_key_id: 'AKIAEXAMPLE', s3_secret_access_key: SECRET } } });
    const r = await app.inject({ method: 'POST', url: '/api/server/test/blobs', payload: { driver: 's3', s3_endpoint: 'http://127.0.0.1:9', s3_bucket: 'b' } });
    expect(r.json().ok).toBe(false);
    expect(r.json().error).toMatch(/ACCESS_KEY|secret|key/i); // incomplete: no keys were borrowed
  });

  it('connecting a remote later refuses a repository that already has history', async () => {
    const { app } = await makeApp();
    await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { repo: { mode: 'empty' }, basics: { git_identity_name: 'S', git_identity_email: 's@example.invalid' } } });
    await app.inject({ method: 'POST', url: '/api/server/finish' });
    await waitPhase(app, 'ready');
    const remote = path.join(base, 'busy.git');
    const seed = path.join(base, 'seed2');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    await git(base, ['clone', '-q', remote, seed]);
    await git(seed, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'other history']);
    await git(seed, ['push', '-q', 'origin', 'main']);
    const r = await app.inject({ method: 'PUT', url: '/api/server/settings', payload: { remote_url: remote } });
    expect(r.statusCode).toBe(409);
    expect(r.json().detail).toMatch(/remote-not-empty/);
    expect(await git(data, ['remote'])).toBe('');
  });
});
