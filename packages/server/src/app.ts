import { attachLiveEvents } from './live-events.js';
import path from 'node:path';
import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import { KIND_RULES, perfEnabled } from '@otlet/core';
import { PerfAggregator } from './perf/aggregator.js';
import { registerPerfRoutes } from './routes/perf-stats.js';
import { registerBlobMaintenanceRoutes } from './routes/blob-maintenance.js';
import { type ServerContext } from './context.js';
import { redactingChildLoggerFactory, serverLoggerOptions } from './log-redaction.js';
import { registerErrorHandlerPlugin } from './plugins/error-handler.js';
import { registerLoggingPlugin } from './plugins/logging.js';
import { registerRequestIdPlugin } from './plugins/request-id.js';
import { isNeverSpaPath, registerStaticSpaPlugin } from './plugins/static-spa.js';
import type { OperationRegistry } from './operations/registry.js';
import { registerAllRoutes } from './routes/register.js';
import { isLoopbackIp, type HttpExposure } from './transport/http-exposure.js';
import { MCP_HTTP_PATH, registerMcpHttpRoute } from './transport/streamable-http.js';
import { registerLocalOriginGuard } from './transport/local-origin-guard.js';
import { recordRejectedToken, registerAuth, type AuthRuntime } from './auth/plugin.js';
import { assertRouteListed, capabilityFor } from './auth/permissions.js';
import { BranchError } from '@otlet/core';
import { acquireBranch, requestedBranch, runInBranch, runInMain } from './branch/acting-branch.js';
import { branchProblem } from './routes/branches.js';
import { countWorkspaceBranches } from './branch/workspace.js';
import { assertWritePolicyListed, decideRefWrite, isReadCapability, refWriteRefusalByName, routeWritePolicy } from './auth/branch-write-policy.js';

/**
 * Routes about the app or the repo as a whole, not one branch's
 * records: they always run on main, whatever branch the request names
 * (accounts, settings, sync with GitHub, blob maintenance, the live stream,
 * the branch list itself).
 */
const MAIN_ONLY = /^\/api\/(auth|me|users|tokens|settings|server|sync|blobs|blob_queue|branches|diff|snapshots|health|events|audit|perf_stats|perf_reset|staged-writes\/stream)(\/|$)/;
export function isMainOnlyRoute(url: string): boolean {
  return MAIN_ONLY.test(url);
}
import { runAs } from './auth/acting.js';
import { rawEnvelopeFromHeaders, runAsTokenWrite } from './auth/direct-write-policy.js';
import { tokenPrincipal } from './auth/tokens.js';
import { LOCAL_PRINCIPAL, type Principal } from '@otlet/core';
import type { McpHttpSettings } from './settings/mcp-http-settings.js';
import { registerSettingsMcpRoutes } from './routes/settings-mcp.js';
import { registerServerSyncRoutes } from './routes/server-sync.js';
import { registerDataSyncRoutes } from './routes/data-sync.js';
import { registerServerSetupRoutes } from './routes/server-setup.js';
import { registerPreferencesRoutes } from './routes/preferences.js';
import { problem, ERROR_TYPES } from './problem-details.js';
import { sendProblem } from './plugins/error-handler.js';

/**
 * Multipart plugin-level upload cap.
 *
 * Set to the maximum hard_max across all AttachmentKinds in KIND_RULES so
 * that any kind's largest legitimate file (video at 500 MB) can flow through
 * the parser. The PER-KIND hard cap is then enforced inside the upload route
 * after magic-byte detection has classified the upload's kind.
 */
export const UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES = Math.max(
  ...Object.values(KIND_RULES).map((r) => r.hard_max),
);

export interface BuildAppOptions {
  ctx: ServerContext;
  registry: OperationRegistry;
  /**
   * Network exposure (transport/http-exposure.ts). When it enables
   * Streamable HTTP, the MCP server is mounted at /mcp. When the bind address
   * is reachable from the network, every route except /mcp answers 403 to
   * non-loopback clients: the REST API and web app stay local-only.
   */
  exposure?: HttpExposure;
  /**
   * MCP-over-HTTP runtime settings (Settings screen). When given, /mcp is
   * mounted (answering 404 while switched off) and /api/settings/mcp exists.
   */
  mcpSettings?: McpHttpSettings;
  /**
   * Auth mode (auth/plugin.ts). Given only when OTLET_AUTH=on:
   * login, sessions, CSRF and the interim role rule. It replaces the earlier
   * "only /mcp from other machines" hook. Omitted (local mode): no auth code runs.
   */
  auth?: AuthRuntime;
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
 * static-spa plugin serves the web app (plugins/static-spa.ts).
 */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { ctx, registry, exposure, mcpSettings, auth } = options;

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
    // Request-path logs are redacted like ctx.logger, through the same
    // redactor (log-redaction.ts).
    logger: { ...serverLoggerOptions(logLevel), stream: process.stderr },
    // A request logger's bindings skip the log hook: redacted here (ids, paths).
    childLoggerFactory: redactingChildLoggerFactory,
    // We emit our own request/response logs from the logging plugin so they
    // carry our standard structured fields; the default ones would duplicate.
    // (Through a LogController: the top-level `disableRequestLogging` option
    // is deprecated in Fastify 5, FSTDEP023.)
    logController: new LogController({ disableRequestLogging: true }),
    // Trust X-Forwarded-* only from the configured proxy hops (never `true`).
    ...(auth && auth.mode.trustProxy.length > 0 ? { trustProxy: auth.mode.trustProxy } : {}),
  });

  // The permission table (auth/permissions.ts). Registration time
  // only (no per-request cost): a route with no entry stops the server here, in
  // both modes. In auth mode each handler also runs as its request's principal
  // (auth/acting.ts), so writes are authored by the acting user.
  app.decorateRequest('principal', auth ? null : { getter: () => LOCAL_PRINCIPAL, setter: () => undefined });
  app.decorateRequest('writeDecision', null);
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    // A route acts on the request's ref unless it is about the app or main's refs.
    const refScoped = route.url.startsWith('/api/') && !isMainOnlyRoute(route.url);
    for (const m of methods) {
      assertRouteListed(m, route.url);
      // Every route that isn't a read has an entry of the right kind in the branch-write policy's table.
      assertWritePolicyListed(m, route.url, capabilityFor(m, route.url), refScoped);
    }
    const handler = route.handler;
    // One capability and entry for every method of the route (startup stops otherwise).
    const { capability: cap, entry: policy } = routeWritePolicy(methods, route.url, capabilityFor);
    const allowDirect = route.config?.allowDirect === true;
    if (allowDirect && !(policy?.scope === 'ref' && policy.main === 'stage')) {
      throw new Error(`route ${methods[0]} ${route.url} allows direct_execute but has no staged form in HTTP_WRITE_POLICY`);
    }
    // Every handler runs on the request's branch (X-Otlet-Branch,
    // else ?branch=, else main), holding that branch open while it runs; in auth
    // mode also as its principal. Routes about the app or the repo as a
    // whole run on main. `/mcp` passes the header's branch on as each tool
    // call's default (a tool's `branch` argument wins), see mcp-tools/register.ts.
    if (route.url === '/mcp') {
      route.handler = function (this: unknown, request, reply) {
        const p = auth ? request.principal : null;
        const run = () => (p ? runAs(p, () => handler.call(this as never, request, reply)) : handler.call(this as never, request, reply));
        return runInMain(run);
      };
      return;
    }
    // direct-write-policy.ts: a token's request is recorded as the token in every
    // write it makes, and a token that can't approve can't delete records.
    const asPrincipal = (p: Principal, request: FastifyRequest, call: () => unknown) =>
      runAs(p, () => runAsTokenWrite(p, rawEnvelopeFromHeaders(request.headers as Record<string, string | string[] | undefined>, request.requestId), request.requestId, call));
    if (isMainOnlyRoute(route.url) || !route.url.startsWith('/api/')) {
      route.handler = function (this: unknown, request, reply) {
        const p = auth ? request.principal : null;
        const run = () => (p ? asPrincipal(p, request, () => handler.call(this as never, request, reply)) : handler.call(this as never, request, reply));
        return runInMain(run);
      };
      return;
    }
    route.handler = async function (this: unknown, request, reply) {
      let lease;
      try {
        const wanted = requestedBranch(request.headers, request.query);
        // Someone else's workspace is refused by its name, before the branch is looked up.
        if (policy?.scope === 'ref' && !isReadCapability(cap)) {
          const refused = refWriteRefusalByName({ principal: auth ? request.principal : null, name: wanted, entry: policy, capability: cap, requestId: request.requestId });
          if (refused) return sendProblem(reply, refused);
        }
        lease = await acquireBranch(ctx.branches, wanted);
      } catch (err) {
        if (err instanceof BranchError) return branchProblem(request, reply, err, 'Branch not available');
        throw err;
      }
      try {
        const bc = lease?.ctx;
        const p = auth ? request.principal : null;
        // The one branch-write policy (auth/branch-write-policy.ts) for every route that
        // changes something on the request's ref: read-only refs, workspaces, ai/ ownership, main.
        if (policy?.scope === 'ref' && !isReadCapability(cap)) {
          const body = request.body as Record<string, unknown> | null | undefined;
          const decision = await decideRefWrite({
            principal: p,
            ref: bc,
            entry: policy,
            capability: cap,
            wantsDirect: allowDirect && !!body && typeof body === 'object' && body.direct_execute === true,
            mainRoot: ctx.main?.root ?? ctx.dataRepoRoot,
            requestId: request.requestId,
          });
          if (decision.outcome === 'refuse') return sendProblem(reply, decision.problem);
          request.writeDecision = decision;
        }
        const run = () => (p ? asPrincipal(p, request, () => handler.call(this as never, request, reply)) : handler.call(this as never, request, reply));
        return await (bc ? runInBranch(bc, run) : run());
      } finally {
        lease?.release();
      }
    };
  });

  await registerRequestIdPlugin(app);
  await registerLoggingPlugin(app);
  await registerErrorHandlerPlugin(app);

  // OAuth discovery and its fallback endpoints answer a JSON 404 before any
  // other rule (sign-in, the network-bind "only /mcp" rule, the local-mode Host
  // guard, server setup): an MCP client's Connect then learns that there is no
  // OAuth, instead of meeting a 401 or 403 that reads as "sign in here".
  // Nothing runs for these paths, so no other route becomes reachable.
  // The body also carries OAuth's error fields, so a client that reads it as an
  // OAuth error (after POST /register) shows the sentence, not a parse failure.
  app.addHook('onRequest', async (request, reply) => {
    const pattern = request.routeOptions?.url;
    if (typeof pattern === 'string' && pattern !== '' && pattern !== '/*') return;
    if (!isNeverSpaPath(request.url)) return;
    const detail = NO_OAUTH_DETAIL;
    sendProblem(
      reply,
      problem({ type: ERROR_TYPES.not_found, title: 'Not found', status: 404, detail, requestId: request.requestId, extras: { error: 'invalid_request', error_description: detail } }),
    );
    return reply;
  });

  // Multipart parser for `/api/upload_attachment`.
  // Limit to one file per request; cap each file at UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES
  // (the maximum across all kinds). Per-kind hard caps are enforced inside
  // the route after magic-byte detection classifies the upload's kind.
  // Raises `fields` to 1 so the upload route can accept an optional
  // `_batch_id` form field alongside the file. `fieldSize` caps the value at
  // 200 bytes — a ULID is 26 chars; the budget leaves room for future shape
  // extension while bounding the buffer.
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: UPLOAD_ATTACHMENT_PLUGIN_MAX_BYTES,
      files: 1,
      fields: 1,
      fieldSize: 200,
      headerPairs: 32,
    },
  });

  if (auth) {
    // A new account can't take the username of a workspace that is still there.
    auth.workspaceBranchCount ??= (username) => countWorkspaceBranches(ctx.main?.root ?? ctx.dataRepoRoot, username);
    await registerAuth(app, auth);
  } else if (exposure?.networkExposed) {
    app.addHook('onRequest', async (request, reply) => {
      const path = request.url.split('?')[0];
      if (path === MCP_HTTP_PATH || isLoopbackIp(request.ip)) return;
      reply
        .code(403)
        .type('application/problem+json')
        .send(
          problem({
            type: ERROR_TYPES.forbidden,
            title: 'Forbidden',
            status: 403,
            detail: 'Only the MCP endpoint (/mcp) is reachable from other machines.',
            requestId: request.requestId,
          }),
        );
      return reply;
    });
  }
  if (!auth) {
    // Local mode has no sign-in, so every request must be addressed to this
    // machine by name and come from its own pages: no DNS rebinding, no cross-site or
    // other-port (multipart) requests, no framing, no proxies. /mcp keeps its own Host
    // rule. See transport/local-origin-guard.ts.
    registerLocalOriginGuard(app, { allowedHosts: exposure?.allowedHosts });
  }

  // Until the first-run server setup finishes, only health, sign-in, the setup API
  // and the web app answer; everything else is 503 server-setup-required (ADR-P5 decision 6).
  app.addHook('onRequest', async (request, reply) => {
    if (ctx.lifecycle?.status !== 'setup-required') return;
    if (setupAllowed(request.method, request.url)) return;
    sendProblem(
      reply,
      problem({ type: ERROR_TYPES.server_setup_required, title: 'Server setup required', status: 503, detail: 'Finish setting up the server first (open the app in a browser and sign in as the owner).', requestId: request.requestId }),
    );
    return reply;
  });

  await registerAllRoutes(app, ctx, registry);
  // Display preferences per person (auth.db), or one shared record in local mode.
  registerPreferencesRoutes(app, ctx, auth?.store);

  // Perf mode (OTLET_PERF=1): aggregate core's timing events,
  // monitor the event loop, and serve /api/perf_stats (404 when off).
  const perf = perfEnabled() ? new PerfAggregator({ logger: ctx.logger }) : null;
  if (perf) {
    perf.start();
    // Registered right away so a later failure in buildApp still stops it.
    app.addHook('onClose', async () => {
      perf.stop();
    });
  }
  registerPerfRoutes(app, perf);
  // Storage maintenance screen (human-only; never MCP).
  registerBlobMaintenanceRoutes(app, ctx, { allowedHosts: exposure?.allowedHosts, authMode: auth !== undefined });
  // Scheduled sync status and controls (404 in local mode).
  registerServerSyncRoutes(app, ctx);
  registerDataSyncRoutes(app, ctx);
  // First-run server setup and Settings → Server (404 in local mode).
  registerServerSetupRoutes(app, ctx);

  if (mcpSettings) {
    registerMcpHttpRoute(app, { ctx, registry, settings: mcpSettings, ...(auth ? { tokenAuth: (v: string) => tokenPrincipal(auth.store, v), onTokenRejected: (req, hint) => recordRejectedToken(auth, req, hint) } : {}) });
    registerSettingsMcpRoutes(app, mcpSettings, { authMode: auth !== undefined });
  }

  // SPA must be registered AFTER routes so `/api/*` wins. In dev
  // mode (NODE_ENV=development) or with STATIC_SPA_DISABLED=1, this is a
  // no-op — Vite's dev server hosts the SPA separately on port 5173 and
  // proxies `/api` back to this server.
  await registerStaticSpaPlugin(app);


  // Every committed write becomes a `changed` event (live UI).
  const detachLiveEvents = attachLiveEvents(ctx);
  app.addHook('onClose', async () => {
    detachLiveEvents();
  });

  return app;
}

/** What a client probing for OAuth is told (see the OAuth hook in buildApp). */
export const NO_OAUTH_DETAIL = 'Otlet has no OAuth sign-in. Give the client your Otlet token instead: it sends it to /mcp as Authorization: Bearer <token>.';

/** What answers while the server setup is unfinished. */
export function setupAllowed(method: string, url: string): boolean {
  // Match what the router will match: percent-decoded, dot segments resolved.
  let p = url.split('?')[0] ?? '';
  try {
    p = decodeURIComponent(p);
  } catch {
    return false;
  }
  p = path.posix.normalize(p).toLowerCase();
  if (p === '/api/health') return method === 'GET' || method === 'HEAD';
  if (p.startsWith('/api/auth/') || p === '/api/auth') return true;
  if (p.startsWith('/api/server/')) return true;
  if (p === '/mcp' || p.startsWith('/mcp/')) return false;
  if (p === '/api' || p.startsWith('/api/')) return false;
  return method === 'GET' || method === 'HEAD'; // the web app shell and its assets
}
