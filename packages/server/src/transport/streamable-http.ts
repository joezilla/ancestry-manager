/**
 * Story 11.4 — the MCP server over Streamable HTTP, at `/mcp` on the Fastify port.
 *
 * Stateless mode (MCP Streamable HTTP spec, no `Mcp-Session-Id`): each POST
 * gets a fresh MCP `Server` + transport, so nothing accumulates in memory
 * between requests and any number of clients can connect. The tools are plain
 * request/response, so responses are JSON rather than SSE streams. GET (the
 * optional server-to-client stream) and DELETE (session end) answer 405, as
 * the spec allows for a server without sessions.
 *
 * The tool catalog and behavior are exactly the stdio server's: both come from
 * `buildMcpServer()`, and AI provenance travels inside each write tool's
 * arguments (`_provenance`), not in transport headers.
 *
 * Switched on and off at runtime (settings/mcp-http-settings.ts): while off,
 * /mcp answers 404. Access control: a bearer token when one is configured
 * (environment or Settings screen; compared as SHA-256 in constant time,
 * never logged), otherwise a Host-header check that blocks DNS rebinding.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ServerContext } from '../context.js';
import { buildMcpServer } from '../mcp.js';
import type { OperationRegistry } from '../operations/registry.js';
import type { McpHttpSettings } from '../settings/mcp-http-settings.js';
import { MCP_HTTP_BODY_LIMIT } from '../mcp-tools/limits.js';
import { perfEnabled, recordSpan } from '@ancestry-manager/core';
import type { IncomingMessage } from 'node:http';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { Principal } from '@ancestry-manager/core';
import { parseBearer } from '../auth/tokens.js';

export const MCP_HTTP_PATH = '/mcp';

/** A JSON-RPC error body, which MCP clients surface better than a bare status. */
function rpcError(reply: FastifyReply, status: number, code: number, message: string, headers: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(headers)) reply.header(k, v);
  reply.code(status).type('application/json').send({ jsonrpc: '2.0', error: { code, message }, id: null });
}

export function registerMcpHttpRoute(
  app: FastifyInstance,
  opts: {
    ctx: ServerContext;
    registry: OperationRegistry;
    settings: McpHttpSettings;
    /**
     * Story 27.4 — auth mode: resolve a personal token to its principal (null
     * when invalid). Given → a personal token is REQUIRED and Story 11.4's
     * shared token / Host check don't apply. Omitted (local mode) → unchanged.
     */
    tokenAuth?: (value: string) => Principal | null;
    /** Story 27.4 review: audit a rejected token (rate-limited per address). */
    onTokenRejected?: (request: FastifyRequest, hint: string) => void;
  },
): void {
  const { ctx, registry, settings, tokenAuth, onTokenRejected } = opts;
  const principals = new WeakMap<FastifyRequest, Principal>();

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: MCP_HTTP_PATH,
    // Story 20.4: room for an `upload_attachment` call (base64 inflates by
    // 4/3). Fastify's default 1 MiB would cut uploads off at ~750 KB.
    bodyLimit: MCP_HTTP_BODY_LIMIT,
    // Story 20.4: the access checks run in onRequest, BEFORE the body is read,
    // so a large body from a caller without the token is refused unread.
    onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
      if (!settings.isEnabled()) {
        rpcError(reply, 404, -32000, 'MCP over HTTP is switched off (Settings, or MCP_TRANSPORT=streamable-http)');
        return reply;
      }
      if (tokenAuth) {
        const b = parseBearer(request.headers.authorization);
        const principal = b.kind === 'bearer' ? tokenAuth(b.value) : null;
        if (!principal) {
          request.log.warn({ msg: 'mcp_http_unauthorized', ip: request.ip, auth_mode: true }, 'mcp_http_unauthorized');
          onTokenRejected?.(request, b.kind === 'bearer' ? b.value.slice(-4) : b.kind === 'none' ? 'none' : 'malformed');
          rpcError(reply, 401, -32001, 'Unauthorized: auth mode needs a personal token (Authorization: Bearer amt_…; create one with POST /api/tokens or pnpm auth:create-token)', {
            'www-authenticate': 'Bearer realm="ancestry-manager-mcp"',
          });
          return reply;
        }
        principals.set(request, principal);
        if (request.method !== 'POST') {
          rpcError(reply, 405, -32000, 'Method not allowed: this server is stateless; send JSON-RPC requests with POST', { allow: 'POST' });
          return reply;
        }
        return;
      }
      const auth = settings.authorize(request.headers.authorization, request.headers.host);
      if (auth === 'unauthorized') {
        request.log.warn({ msg: 'mcp_http_unauthorized', ip: request.ip }, 'mcp_http_unauthorized');
        rpcError(reply, 401, -32001, 'Unauthorized: send Authorization: Bearer <token> (generate one on the Settings screen)', {
          'www-authenticate': 'Bearer realm="ancestry-manager-mcp"',
        });
        return reply;
      }
      if (auth === 'bad_host') {
        request.log.warn({ msg: 'mcp_http_bad_host', host: request.headers.host }, 'mcp_http_bad_host');
        rpcError(reply, 403, -32000, 'Forbidden: Host not allowed (add it to MCP_ALLOWED_HOSTS or set a token)');
        return reply;
      }
      if (request.method !== 'POST') {
        rpcError(reply, 405, -32000, 'Method not allowed: this server is stateless; send JSON-RPC requests with POST', {
          allow: 'POST',
        });
        return reply;
      }
    },
    handler: async (request: FastifyRequest, reply: FastifyReply) => {
      if (tokenAuth) {
        const p = principals.get(request);
        if (!p || p.kind !== 'token') {
          // 27.4 review: never fall through to `local` in auth mode.
          rpcError(reply, 401, -32001, 'Unauthorized: auth mode needs a personal token');
          return reply;
        }
      }
      const start = performance.now();
      const server = await buildMcpServer({ ctx, registry });
      // Story 25.1 — how much of each call is spent building the per-request
      // MCP server (stateless transport) versus handling the request. Perf
      // mode only: outside it the log line is unchanged.
      const perfOn = perfEnabled();
      const buildMs = performance.now() - start;
      recordSpan('mcp.build_server', buildMs);
      // No sessionIdGenerator = stateless (no Mcp-Session-Id), see the header comment.
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      reply.hijack();
      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });
      const handleStart = performance.now();
      let handleOutcome = 'error';
      // Story 27.4: hand the token's principal to the tool handlers (the SDK
      // passes `req.auth` on as `extra.authInfo`). `token` holds the token's
      // NAME, never its value.
      const principal = principals.get(request);
      if (principal && principal.kind === 'token') {
        (request.raw as IncomingMessage & { auth?: AuthInfo }).auth = {
          token: principal.tokenName,
          clientId: principal.tokenId,
          scopes: [...principal.scopes],
          extra: { principal },
        };
      }
      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
        handleOutcome = 'ok';
        const handleMs = performance.now() - handleStart;
        const body = request.body as { method?: unknown; params?: { name?: unknown } } | undefined;
        request.log.info(
          {
            msg: 'mcp_http',
            request_id: request.requestId,
            rpc_method: typeof body?.method === 'string' ? body.method : undefined,
            tool: typeof body?.params?.name === 'string' ? body.params.name : undefined,
            status: reply.raw.statusCode,
            duration_ms: Math.round(performance.now() - start),
            ...(perfOn ? { build_ms: Math.round(buildMs * 100) / 100, handle_ms: Math.round(handleMs) } : {}),
          },
          'mcp_http',
        );
      } catch (err) {
        request.log.error({ msg: 'mcp_http_failed', request_id: request.requestId, err }, 'mcp_http_failed');
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { 'content-type': 'application/json' });
          reply.raw.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null }));
        }
      } finally {
        // Failed or aborted calls are timed too (label distinguishes them).
        recordSpan('mcp.handle', performance.now() - handleStart, handleOutcome === 'ok' ? undefined : { outcome: handleOutcome });
      }
    },
  });
}
