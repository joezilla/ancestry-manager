/**
 * Story 18.3 — Saved tree views CRUD. HTTP-only (not an MCP tool); direct-execute.
 *
 *   GET    /api/saved_views          -> { rows: SavedViewDoc[] }   newest first
 *   POST   /api/saved_views          -> 201 { saved_view, commit_sha, replayed }
 *   PATCH  /api/saved_views/:id      -> { saved_view, commit_sha, replayed }
 *   DELETE /api/saved_views/:id      -> { deleted: true, id, commit_sha }
 *
 * The list returns whole documents: views are small, and the explorer needs
 * each one's visible set to compute "N new relatives since saved".
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { queryEntities } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, isProblemDetails, problem } from '../problem-details.js';
import { sendProblem, sendBusyIfBusy } from '../plugins/error-handler.js';
import {
  executeCreateSavedView,
  executeDeleteSavedView,
  executeUpdateSavedView,
  loadSavedView,
  parseCreateSavedViewArgs,
  parseUpdateSavedViewArgs,
  type SavedViewDoc,
} from '../operations/saved-views.js';

const LIST_LIMIT = 500;

export function registerSavedViewsRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/saved_views', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const rows = queryEntities(ctx.index, { type: 'saved_view', limit: LIST_LIMIT, offset: 0, orderBy: 'updated_desc' });
      const docs: SavedViewDoc[] = [];
      for (const row of rows) {
        try {
          const doc = await loadSavedView(ctx, row.id);
          if (doc) docs.push(doc);
        } catch (err) {
          request.log.warn({ msg: 'list_saved_views_skipped_corrupt', saved_view_id: row.id, err }, 'list_saved_views: skipped corrupt file');
        }
      }
      return { rows: docs };
    } catch (err) {
      return internal(request, reply, ctx, 'list_saved_views', err);
    }
  });

  app.post('/api/saved_views', async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = parseCreateSavedViewArgs(request.body, request.requestId);
    if (isProblemDetails(parsed)) {
      sendProblem(reply, parsed);
      return;
    }
    try {
      const result = await executeCreateSavedView(ctx, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      reply.code(201);
      return result;
    } catch (err) {
      return internal(request, reply, ctx, 'create_saved_view', err);
    }
  });

  app.patch('/api/saved_views/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const parsed = parseUpdateSavedViewArgs(request.params.id, request.body, request.requestId);
    if (isProblemDetails(parsed)) {
      sendProblem(reply, parsed);
      return;
    }
    try {
      const result = await executeUpdateSavedView(ctx, request.requestId, parsed);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    } catch (err) {
      return internal(request, reply, ctx, 'update_saved_view', err);
    }
  });

  app.delete('/api/saved_views/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    try {
      const result = await executeDeleteSavedView(ctx, request.requestId, request.params.id);
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }
      return result;
    } catch (err) {
      return internal(request, reply, ctx, 'delete_saved_view', err);
    }
  });
}

function internal(request: FastifyRequest, reply: FastifyReply, ctx: ServerContext, op: string, err: unknown): void {
  if (sendBusyIfBusy(request, reply, err)) return; // Story 25.2 review
  const raw = err instanceof Error ? err.message : 'internal error';
  request.log.error({ msg: `${op}_failed`, request_id: request.requestId, err }, `${op}_failed`);
  sendProblem(
    reply,
    problem({
      type: ERROR_TYPES.internal,
      title: 'Internal server error',
      status: 500,
      detail: `${op}: ${raw.split(ctx.dataRepoRoot).join('<data-repo>')}`,
      requestId: request.requestId,
    }),
  );
}
