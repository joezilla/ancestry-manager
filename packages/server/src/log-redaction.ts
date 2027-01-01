import { redactError, redactLogValue, redactText } from '@ancestry-manager/core';
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { FastifyChildLoggerFactory } from 'fastify/types/logger.js';

/** Story 28.3 — pino redaction: S3 keys, passwords, tokens and auth headers, at any depth pino supports. */
const SECRET_KEYS = [
  's3_access_key_id', 's3_secret_access_key', 'accessKeyId', 'secretAccessKey', 'sessionToken',
  'password', 'currentPassword', 'newPassword', 'current_password', 'new_password', 'password_hash',
  'token', 'access_token', 'refresh_token', 'token_hash', 'secret', 'client_secret', 'apiKey', 'api_key',
  'authorization', 'cookie', 'setup_code', 'setupCode',
];
export const LOG_REDACT_PATHS = [
  ...SECRET_KEYS,
  ...SECRET_KEYS.map((k) => `*.${k}`),
  ...SECRET_KEYS.map((k) => `*.*.${k}`),
  ...SECRET_KEYS.map((k) => `*.*.*.${k}`),
  'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', 'headers["set-cookie"]',
];


/**
 * Story 35.6 — the options every pino logger of the server is built with
 * (ctx.logger and Fastify's request logger), so each log line passes the same
 * redactor:
 *  - `redact` (Story 28.3): secrets by key (passwords, tokens, auth headers);
 *  - `hooks.logMethod`: every string argument and every value (and key) of the
 *    merge object, at any depth, through core's `redactText` (record ids →
 *    prefix + hash, data-repo paths, URL credentials, tokens); errors through
 *    `redactError` (git errors: subcommand, exit, redacted stderr; never argv);
 *    secret-named keys censored at any depth (review 35.6);
 *  - `serializers.req`: method and route template, never the URL.
 * Child loggers' bindings skip `logMethod`: build loggers with
 * {@link createServerLogger}, which redacts them too.
 */
export function serverLoggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: { paths: LOG_REDACT_PATHS, censor: '[redacted]' },
    hooks: {
      logMethod(args: unknown[], method: (...a: unknown[]) => void) {
        method.apply(this, safeRedactLogArgs(args));
      },
    },
    serializers: {
      // Already a plain object when it came through the hook; an Error when pino got it some other way.
      err: (err: unknown) => (err instanceof Error ? redactError(err) : err),
      req: (req: { method?: string; routeOptions?: { url?: string }; id?: unknown }) => ({
        method: req.method,
        route: req.routeOptions?.url ?? '<not_found>',
      }),
    },
  };
}

/**
 * Review 35.6 — a pino logger with {@link serverLoggerOptions} whose child
 * loggers (and theirs) get their bindings redacted too: pino serializes
 * `logger.child({ … })` bindings once, outside `hooks.logMethod`.
 */
export function createServerLogger(level: string, stream: DestinationStream | NodeJS.WritableStream): Logger {
  return redactChildBindings(pino(serverLoggerOptions(level), stream as DestinationStream));
}

/**
 * Review 35.6 — Fastify's `childLoggerFactory`: a request logger's bindings
 * skip the log hook, so they are redacted here (ids, paths).
 */
export const redactingChildLoggerFactory: FastifyChildLoggerFactory = function redactingChildLoggerFactory(logger, bindings, opts) {
  return logger.child(redactLogValue(bindings) as typeof bindings, opts);
};

/** Review 35.6 — make `logger.child(bindings)` redact its bindings (inherited by every descendant). */
export function redactChildBindings<L extends Logger>(logger: L): L {
  const original = logger.child as Logger['child'];
  Object.defineProperty(logger, 'child', {
    configurable: true,
    writable: true,
    value: function redactedChild(this: Logger, bindings: Record<string, unknown>, options?: Parameters<Logger['child']>[1]) {
      let safe: Record<string, unknown>;
      try {
        safe = redactLogValue(bindings) as Record<string, unknown>;
      } catch {
        safe = { redaction_failed: true };
      }
      return original.call(this, safe, options);
    },
  });
  return logger;
}

/**
 * The arguments of one pino call, redacted. An Error first argument stays
 * under `err`; with no message after it, its redacted message becomes the
 * line's `msg` (review 35.6: pino would have taken it from the error). A
 * top-level `req`/`res` (Fastify's own log calls) is left to the serializers,
 * which keep the method, route and status only.
 */
export function redactLogArgs(args: readonly unknown[]): unknown[] {
  const out = args.map((a, i) => {
    if (i === 0 && a instanceof Error) return { err: redactError(a) };
    if (typeof a === 'string') return redactText(a);
    if (i === 0 && a !== null && typeof a === 'object' && !Array.isArray(a) && ('req' in a || 'res' in a)) {
      const { req, res, ...rest } = a as Record<string, unknown>;
      return { ...(redactLogValue(rest) as Record<string, unknown>), ...(req !== undefined ? { req } : {}), ...(res !== undefined ? { res } : {}) };
    }
    return redactLogValue(a);
  });
  if (args[0] instanceof Error && typeof args[1] !== 'string') out.splice(1, 0, (out[0] as { err: { message?: unknown } }).err.message ?? 'error');
  return out;
}

/**
 * Review 35.6 — {@link redactLogArgs} that never throws: a throwing getter, a
 * revoked Proxy or a failing `toJSON` in a logged object must not turn a log
 * call (often inside a catch block) into a second error.
 */
export function safeRedactLogArgs(args: readonly unknown[]): unknown[] {
  try {
    return redactLogArgs(args);
  } catch {
    const msg = args.find((a): a is string => typeof a === 'string');
    return [{ redaction_failed: true }, msg === undefined ? 'log line dropped: it could not be redacted' : safeText(msg)];
  }
}

function safeText(s: string): string {
  try {
    return redactText(s);
  } catch {
    return 'log line dropped: it could not be redacted';
  }
}

/**
 * Review 35.6 — the one line printed when the process dies before or outside
 * a logger (bootstrap failure, uncaught exception): the redacted error, never
 * Node's raw stack with paths, ids and git stderr. A known configuration
 * error is its (redacted) message only.
 */
export function crashLine(label: string, err: unknown, opts: { plain?: boolean } = {}): string {
  if (opts.plain && err instanceof Error) return `${label}: ${redactText(err.message)}`;
  return `${label}: ${JSON.stringify(redactError(err))}`;
}
