import Fastify, { type FastifyInstance } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import type { ServerContext } from './context.js';
import { registerErrorHandlerPlugin } from './plugins/error-handler.js';
import { registerLoggingPlugin } from './plugins/logging.js';
import { registerRequestIdPlugin } from './plugins/request-id.js';
import { registerStaticSpaPlugin } from './plugins/static-spa.js';
import type { OperationRegistry } from './operations/registry.js';
import { registerAllRoutes } from './routes/register.js';

/** Story 6.1 — inbox-attachment upload size cap (50 MiB per file). */
export const UPLOAD_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

export interface BuildAppOptions {
  ctx: ServerContext;
  registry: OperationRegistry;
}

/**
 * Construct a Fastify instance with our plugin stack and all HTTP routes
 * registered. Does NOT call `listen()` — the caller controls the server
 * lifecycle (production bootstrap binds + listens; tests use `inject()`).
 *
 * Plugin order matters:
 *   1. request-id  — must run first so every later hook + log carries it
 *   2. logging     — depends on request-id being present
 *   3. error-handler — catches unhandled throws from routes
 *   4. routes      — last, after middleware is in place
 *
 * Per project-context.md: NO CORS (localhost-only, single-origin). The
 * static-spa plugin is deferred to Story 2.1 (web app shell).
 */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { ctx, registry } = options;

  // Note: we don't pass `ctx.logger` to Fastify directly — Fastify's strict
  // generic inference on the logger surface conflicts with our explicit
  // `FastifyInstance` return type. Instead, pass logger OPTIONS (level only)
  // and let Fastify build its own Pino instance internally; `request.log` is
  // then a Fastify-owned child logger. `ctx.logger` remains available for
  // out-of-request logs (bootstrap, shutdown, MCP path).
  const logLevel =
    (ctx.logger.level as 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal') ?? 'info';
  // CRITICAL: route Fastify's internal Pino to stderr too. stdout is reserved
  // for MCP JSON-RPC frames when the server runs under Claude Desktop's stdio
  // transport — any log byte there corrupts the protocol stream.
  const app = Fastify({
    logger: { level: logLevel, stream: process.stderr },
    // We emit our own request/response logs from the logging plugin so they
    // carry our standard structured fields; the default ones would duplicate.
    disableRequestLogging: true,
  });

  await registerRequestIdPlugin(app);
  await registerLoggingPlugin(app);
  await registerErrorHandlerPlugin(app);

  // Story 6.1 — multipart parser for `/api/upload_attachment`. Limit to one
  // file per request; cap each file at UPLOAD_ATTACHMENT_MAX_BYTES. Field
  // sizes are kept tight too since we don't expect rich form payloads here.
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: UPLOAD_ATTACHMENT_MAX_BYTES,
      files: 1,
      fields: 0,
      headerPairs: 32,
    },
  });

  await registerAllRoutes(app, ctx, registry);

  // Story 2.1: SPA must be registered AFTER routes so `/api/*` wins. In dev
  // mode (NODE_ENV=development) or with STATIC_SPA_DISABLED=1, this is a
  // no-op — Vite's dev server hosts the SPA separately on port 5173 and
  // proxies `/api` back to this server.
  await registerStaticSpaPlugin(app);

  return app;
}
