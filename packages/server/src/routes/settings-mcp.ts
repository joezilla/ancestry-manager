/**
 * Settings screen — MCP over HTTP (settings/mcp-http-settings.ts).
 *
 *   GET    /api/settings/mcp         -> status
 *   PUT    /api/settings/mcp         { enabled: boolean } -> status
 *   POST   /api/settings/mcp/token   {} -> { token, status }   token shown ONCE
 *   DELETE /api/settings/mcp/token   -> status
 *
 * Extra guards, because these routes control remote access and one returns a
 * secret:
 *   - the Host header must be one of this machine's names, so a web page can't
 *     read a fresh token through DNS rebinding;
 *   - PUT/POST require `content-type: application/json`, so a cross-site form
 *     or `text/plain` "simple request" can't flip the switch (JSON forces a
 *     CORS preflight, which this server never approves).
 * On a network bind these routes are local-only anyway (app.ts guard).
 * In auth mode (the Docker server, opened by its LAN address) the Host check is
 * skipped: the routes need a signed-in owner, and writes need the same-origin
 * proof and CSRF token (auth/plugin.ts), which a rebinding page can't produce.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_TYPES, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { McpSettingsError, type McpHttpSettings } from '../settings/mcp-http-settings.js';

export function registerSettingsMcpRoutes(app: FastifyInstance, settings: McpHttpSettings, opts: { authMode?: boolean } = {}): void {
  // Story 27.4: in auth mode /mcp takes personal tokens; the shared token is gone.
  const personalTokensOnly = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!opts.authMode) return false;
    sendProblem(
      reply,
      problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: 'auth mode uses personal tokens for MCP: create one with POST /api/tokens (or pnpm auth:create-token)', requestId: request.requestId }),
    );
    return true;
  };
  const guard = (request: FastifyRequest, reply: FastifyReply, needsJson: boolean): boolean => {
    if (!opts.authMode && !settings.hostIsLocal(request.headers.host)) {
      sendProblem(
        reply,
        problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: 'settings: request not addressed to this machine', requestId: request.requestId }),
      );
      return false;
    }
    if (needsJson && !String(request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      sendProblem(
        reply,
        problem({ type: ERROR_TYPES.validation, title: 'Unsupported media type', status: 415, detail: 'settings: send application/json', requestId: request.requestId }),
      );
      return false;
    }
    return true;
  };
  const fail = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    if (err instanceof McpSettingsError) {
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: err.status, detail: err.message, requestId: request.requestId }));
      return;
    }
    request.log.error({ msg: 'settings_mcp_failed', request_id: request.requestId, err }, 'settings_mcp_failed');
    sendProblem(reply, problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'settings: could not save', requestId: request.requestId }));
  };

  app.get('/api/settings/mcp', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    if (!opts.authMode) return settings.status();
    // Auth mode: /mcp takes personal tokens only; any stored shared token is ignored.
    const s = settings.status();
    return { ...s, token: { configured: false, source: null, hint: null, created_at: null }, auth_mode: true };
  });

  app.put('/api/settings/mcp', async (request, reply) => {
    if (!guard(request, reply, true)) return;
    const body = request.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.enabled !== 'boolean' || Object.keys(body).some((k) => k !== 'enabled')) {
      sendProblem(reply, validationProblem(request.requestId, 'settings: body must be { enabled: boolean }'));
      return;
    }
    try {
      const status = await settings.setEnabled(body.enabled);
      request.log.info({ msg: 'settings_mcp_enabled', enabled: body.enabled }, 'settings_mcp_enabled');
      return status;
    } catch (err) {
      fail(request, reply, err);
      return;
    }
  });

  app.post('/api/settings/mcp/token', async (request, reply) => {
    if (!guard(request, reply, true)) return;
    if (personalTokensOnly(request, reply)) return;
    try {
      const out = await settings.generateToken();
      request.log.info({ msg: 'settings_mcp_token_generated', hint: out.status.token.hint }, 'settings_mcp_token_generated');
      reply.header('cache-control', 'no-store');
      return out;
    } catch (err) {
      fail(request, reply, err);
      return;
    }
  });

  app.delete('/api/settings/mcp/token', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    if (personalTokensOnly(request, reply)) return;
    try {
      const status = await settings.clearToken();
      request.log.info({ msg: 'settings_mcp_token_removed' }, 'settings_mcp_token_removed');
      return status;
    } catch (err) {
      fail(request, reply, err);
      return;
    }
  });
}
