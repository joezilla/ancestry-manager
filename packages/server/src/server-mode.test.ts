import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { resolveAuthMode } from './auth/mode.js';
import { LOG_REDACT_PATHS } from './context.js';
import { ServerModeError, resolveServerMode } from './server-mode.js';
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

  it('keeps an explicit on', () => {
    const m = resolveServerMode({ ANCESTRY_SERVER_MODE: 'on', ANCESTRY_STATE_DIR: '/state' }, '[auth]\nenabled = true\n');
    expect(resolveAuthMode(m.authEnv, '[auth]\nenabled = true\n').enabled).toBe(true);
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
  it('runs hooks in order, survives a failing and a slow hook', async () => {
    const order: string[] = [];
    const warnings: string[] = [];
    await runShutdownHooks(
      [
        { name: 'a', run: async () => void order.push('a') },
        { name: 'fails', run: async () => Promise.reject(new Error('boom')) },
        { name: 'slow', run: () => new Promise((r) => setTimeout(r, 1000)) },
        { name: 'b', run: async () => void order.push('b') },
      ],
      { warn: (_o, m) => void warnings.push(m ?? '') },
      50,
    );
    expect(order).toEqual(['a', 'b']);
    expect(warnings).toEqual([expect.stringMatching(/failed/), expect.stringMatching(/time limit/)]);
  });
});
