/**
 * A person's display preferences (dark mode, "Show branch markers"), kept on
 * the server so they follow the person to every device:
 *
 *   GET   /api/me/preferences   → { preferences }   (only stored values; the web applies defaults)
 *   PATCH /api/me/preferences   { color_mode?, show_branch_markers? }  (null clears a key)
 *
 * Auth mode: one row per user in auth.db, for a session or the person's own
 * token. Local mode (no accounts): one shared record in the state folder.
 * Capability `read` (permissions.ts): every role, a read-scoped token and the
 * local principal; a share link is refused. They change nothing in the
 * archive, so they are main-only (app.ts) and never open a branch. No MCP tool.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthStoreError, LocalPreferencesFile, PreferencesError, validatePreferencesPatch, type AuthStore, type Preferences } from '@otlet/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, notFoundProblem, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerPreferencesRoutes(app: FastifyInstance, ctx: ServerContext, authStore?: AuthStore): void {
  // Opened on first use: the state folder is resolved then, as the index does.
  let localFile: LocalPreferencesFile | null = null;
  const local = () => (localFile ??= new LocalPreferencesFile(ctx.dataRepoRoot));

  /** The acting person's id (auth mode), or null in local mode; undefined when nobody is signed in. */
  const whose = (request: FastifyRequest): string | null | undefined => {
    if (!authStore) return null;
    const p = request.principal;
    return p && (p.kind === 'user' || p.kind === 'token') ? p.userId : undefined;
  };
  const noPerson = (request: FastifyRequest, reply: FastifyReply) => {
    sendProblem(reply, problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: 'preferences belong to a signed-in person', requestId: request.requestId }));
    return reply;
  };
  const answer = (reply: FastifyReply, preferences: Preferences) => {
    reply.header('cache-control', 'no-store');
    return { preferences };
  };

  app.get('/api/me/preferences', async (request, reply) => {
    const id = whose(request);
    if (id === undefined) return noPerson(request, reply);
    return answer(reply, id === null ? local().read() : authStore!.getPreferences(id));
  });

  app.patch('/api/me/preferences', async (request, reply) => {
    const id = whose(request);
    if (id === undefined) return noPerson(request, reply);
    let patch;
    try {
      patch = validatePreferencesPatch(request.body);
    } catch (err) {
      if (err instanceof PreferencesError) {
        sendProblem(reply, validationProblem(request.requestId, `preferences: ${err.message}`));
        return reply;
      }
      throw err;
    }
    try {
      return answer(reply, id === null ? local().patch(patch) : authStore!.patchPreferences(id, patch));
    } catch (err) {
      if (err instanceof AuthStoreError && err.code === 'not_found') {
        sendProblem(reply, notFoundProblem(request.requestId, 'no such user'));
        return reply;
      }
      throw err;
    }
  });
}
