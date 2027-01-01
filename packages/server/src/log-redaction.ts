import { redactError, redactLogValue, redactText } from '@ancestry-manager/core';
import type { LoggerOptions } from 'pino';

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
 *  - `hooks.logMethod`: every string argument and every value of the merge
 *    object, at any depth, through core's `redactText` (record ids → prefix +
 *    hash, data-repo paths, URL credentials, tokens); errors through
 *    `redactError` (git errors: subcommand, exit, redacted stderr; never argv);
 *  - `serializers.req`: method and route template, never the URL.
 */
export function serverLoggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: { paths: LOG_REDACT_PATHS, censor: '[redacted]' },
    hooks: {
      logMethod(args: unknown[], method: (...a: unknown[]) => void) {
        method.apply(this, redactLogArgs(args));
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

/** The arguments of one pino call, redacted. An Error first argument stays under `err`. */
export function redactLogArgs(args: readonly unknown[]): unknown[] {
  return args.map((a, i) => {
    if (i === 0 && a instanceof Error) return { err: redactError(a) };
    if (typeof a === 'string') return redactText(a);
    return redactLogValue(a);
  });
}
