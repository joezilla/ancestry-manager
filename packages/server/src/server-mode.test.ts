import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { resolveAuthMode } from './auth/mode.js';
import { LOG_REDACT_PATHS } from './context.js';
import { ServerModeError, assertServerModeAuth, resolveServerMode } from './server-mode.js';
import { runShutdownHooks } from './shutdown-hooks.js';

/** Story 28.3 — server mode, log redaction and shutdown hooks. */
describe('resolveServerMode', () => {
  it('is off by default and passes the environment through untouched', () => {
    const env = { ANCESTRY_AUTH: 'off' };
    const m = resolveServerMode(env);
    expect(m.enabled).toBe(false);
    expect(m.authEnv).toBe(env);
    expect(resolveServerMode({ ANCESTRY_SERVER_MODE: 'off' }).enabled).toBe(false);
    expect(resolveServerMode({ ANCESTRY_SERVER_MODE: '' }).enabled).toBe(false);
  });

  it('turns auth on when nothing sets it', () => {
    const env = { ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: '/state' };
    const m = resolveServerMode(env);
    expect(m.enabled).toBe(true);
    expect(m.authEnv.ANCESTRY_AUTH).toBe('on');
    expect(resolveAuthMode(m.authEnv).enabled).toBe(true);
    expect(env).not.toHaveProperty('ANCESTRY_AUTH'); // never mutates the caller's env
  });

  it('refuses an explicit off from the environment or the toml', () => {
    expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: '1', ANCESTRY_STATE_DIR: '/state', ANCESTRY_AUTH: 'off' })).toThrow(/requires auth/);
    expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: 'true', ANCESTRY_STATE_DIR: '/state' }, '[auth]\nenabled = false\n')).toThrow(ServerModeError);
  });

  it('keeps an explicit on and refuses every other spelling', () => {
    const m = resolveServerMode({ ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: '/state' }, '[auth]\nenabled = true\n');
    expect(m.enabled).toBe(true);
    expect(m.authEnv.ANCESTRY_AUTH).toBeUndefined();
    for (const v of ['0', 'no', 'disabled', 'false', 'OFF']) {
      expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: '/state', ANCESTRY_AUTH: v })).toThrow(ServerModeError);
    }
  });

  it('assertServerModeAuth refuses server mode with auth resolved off', () => {
    const on = resolveServerMode({ ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: '/state' });
    expect(() => assertServerModeAuth(on, { enabled: false })).toThrow(/requires auth/);
    expect(() => assertServerModeAuth(on, { enabled: true })).not.toThrow();
    expect(() => assertServerModeAuth(resolveServerMode({}), { enabled: false })).not.toThrow();
  });

  it('needs an absolute ANCESTRY_STATE_DIR', () => {
    expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: 'on' })).toThrow(/ANCESTRY_STATE_DIR/);
    expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: 'state' })).toThrow(/absolute/);
  });

  it('rejects a value that is neither on nor off', () => {
    expect(() => resolveServerMode({ ANCESTRY_SERVER_MODE: 'maybe' })).toThrow(/on or off/);
  });
});

describe('log redaction', () => {
  it('no S3 key, password, token or auth header reaches the log', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const log = pino({ redact: { paths: LOG_REDACT_PATHS, censor: '[redacted]' } }, sink);
    log.info({ s3_secret_access_key: 'SECRET-1', config: { secretAccessKey: 'SECRET-2', accessKeyId: 'SECRET-3' } }, 'a');
    log.info({ body: { password: 'SECRET-4' }, req: { headers: { authorization: 'Bearer SECRET-5', cookie: 'amt_session=SECRET-6' } } }, 'b');
    log.info({ outer: { inner: { s3_access_key_id: 'SECRET-7' } }, token: 'SECRET-8' }, 'c');
    const all = lines.join('');
    for (let i = 1; i <= 8; i++) expect(all).not.toContain(`SECRET-${i}`);
    expect(all).toContain('[redacted]');
  });
});

describe('runShutdownHooks', () => {
  it('runs hooks in order within one shared budget; a slow hook is aborted and the rest skipped', async () => {
    const order: string[] = [];
    const warnings: string[] = [];
    let aborted = false;
    let sawIdle: boolean | undefined;
    await runShutdownHooks(
      [
        { name: 'a', run: async (c) => void (order.push('a'), (sawIdle = c.queueIdle)) },
        { name: 'fails', run: async () => Promise.reject(new Error('boom')) },
        { name: 'slow', run: (c) => new Promise((r) => { c.signal.addEventListener('abort', () => { aborted = true; r(undefined); }); }) },
        { name: 'b', run: async () => void order.push('b') },
      ],
      { warn: (_o, m) => void warnings.push(m ?? '') },
      { budgetMs: 50, queueIdle: false },
    );
    expect(order).toEqual(['a']);
    expect(sawIdle).toBe(false);
    expect(aborted).toBe(true);
    expect(warnings).toEqual([expect.stringMatching(/failed/), expect.stringMatching(/ran out of time/), expect.stringMatching(/skipped/)]);
  });
});

describe('request logs are redacted too (Fastify logger)', () => {
  it('a secret logged through request.log does not appear', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = (await import('node:path')).default;
    const { buildServerContext } = await import('./context.js');
    const { buildApp } = await import('./app.js');
    const { buildDefaultRegistry } = await import('./operations/index.js');
    const { gitInit } = await import('@ancestry-manager/core');
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-redact-'));
    await gitInit(dir);
    const ctx = await buildServerContext({ dataRepoRoot: dir, useInMemoryIndex: true, blobStoreConfig: null, port: 0, logger: pino({ level: 'info' }, new Writable({ write: (_c, _e, cb) => cb() })) });
    const lines: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    const app = await buildApp({ ctx, registry: buildDefaultRegistry() });
    (process.stderr as unknown as { write: (c: unknown) => boolean }).write = (c: unknown) => (lines.push(String(c)), true);
    try {
      // request.log is a child of this Fastify logger, so it carries the same redaction.
      app.log.warn({ body: { password: 'SECRET-A' }, headers: { authorization: 'Bearer SECRET-B' } }, 'test');
      app.log.child({ reqId: 'x' }).warn({ req: { headers: { cookie: 'amt_session=SECRET-C' } } }, 'test');
    } finally {
      (process.stderr as unknown as { write: typeof orig }).write = orig;
      await app.close();
      ctx.index.close();
      await rm(dir, { recursive: true, force: true });
    }
    const all = lines.join('');
    expect(all).toContain('test');
    expect(all).not.toContain('SECRET-A');
    expect(all).not.toContain('SECRET-B');
    expect(all).not.toContain('SECRET-C');
  });
});
