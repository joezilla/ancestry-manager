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
 * Access control (see http-exposure.ts): a bearer token when configured
 * (constant-time comparison, never logged); otherwise a Host-header check
 * that blocks DNS rebinding.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ServerContext } from '../context.js';
import { buildMcpServer } from '../mcp.js';
import type { OperationRegistry } from '../operations/registry.js';
import { hostAllowed, type HttpExposure } from './http-exposure.js';

export const MCP_HTTP_PATH = '/mcp';

const digest = (s: string) => createHash('sha256').update(s).digest();

export function bearerMatches(header: string | undefined, token: string): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!m) return false;
  return timingSafeEqual(digest(m[1]!.trim()), digest(token));
}

/** A JSON-RPC error body, which MCP clients surface better than a bare status. */
function rpcError(reply: FastifyReply, status: number, code: number, message: string, headers: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(headers)) reply.header(k, v);
  reply.code(status).type('application/json').send({ jsonrpc: '2.0', error: { code, message }, id: null });
}

export function registerMcpHttpRoute(
  app: FastifyInstance,
  opts: { ctx: ServerContext; registry: OperationRegistry; exposure: HttpExposure },
): void {
  const { ctx, registry, exposure } = opts;

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: MCP_HTTP_PATH,
    handler: async (request: FastifyRequest, reply: FastifyReply) => {
      if (exposure.token !== null) {
        if (!bearerMatches(request.headers.authorization, exposure.token)) {
          request.log.warn({ msg: 'mcp_http_unauthorized', ip: request.ip }, 'mcp_http_unauthorized');
          rpcError(reply, 401, -32001, 'Unauthorized: send Authorization: Bearer <MCP_HTTP_TOKEN>', {
            'www-authenticate': 'Bearer realm="ancestry-manager-mcp"',
          });
          return;
        }
      } else if (exposure.allowedHosts && !hostAllowed(request.headers.host, exposure.allowedHosts)) {
        request.log.warn({ msg: 'mcp_http_bad_host', host: request.headers.host }, 'mcp_http_bad_host');
        rpcError(reply, 403, -32000, 'Forbidden: Host not allowed (add it to MCP_ALLOWED_HOSTS or configure MCP_HTTP_TOKEN)');
        return;
      }
      if (request.method !== 'POST') {
        rpcError(reply, 405, -32000, 'Method not allowed: this server is stateless; send JSON-RPC requests with POST', {
          allow: 'POST',
        });
        return;
      }

      const start = performance.now();
      const server = await buildMcpServer({ ctx, registry });
      // No sessionIdGenerator = stateless (no Mcp-Session-Id), see the header comment.
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      reply.hijack();
      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
        const body = request.body as { method?: unknown; params?: { name?: unknown } } | undefined;
        request.log.info(
          {
            msg: 'mcp_http',
            request_id: request.requestId,
            rpc_method: typeof body?.method === 'string' ? body.method : undefined,
            tool: typeof body?.params?.name === 'string' ? body.params.name : undefined,
            status: reply.raw.statusCode,
            duration_ms: Math.round(performance.now() - start),
          },
          'mcp_http',
        );
      } catch (err) {
        request.log.error({ msg: 'mcp_http_failed', request_id: request.requestId, err }, 'mcp_http_failed');
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { 'content-type': 'application/json' });
          reply.raw.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null }));
        }
      }
    },
  });
}
