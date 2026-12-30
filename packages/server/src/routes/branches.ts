/**
 * Story 31.2 — the working branch (Settings → Working branch).
 *
 *   GET  /api/branches                          current branch, local branches, ahead/behind main
 *   POST /api/branches/switch {branch, create?} work on another branch (create: make it from main)
 *   POST /api/branches/reset  {branch}          throw away the current branch's changes: reset it to main
 *
 * Local mode only: the Docker server's GitHub sync works on main, so it answers
 * 409 there. Branches are never pushed. Owner only (permissions.ts: settings).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BranchError, branchStatus, resetBranchToMain, switchBranch } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

export function registerBranchRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const localOnly = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!ctx.serverMode) return true;
    sendProblem(
      reply,
      problem({ type: ERROR_TYPES.conflict, title: 'Not available in server mode', status: 409, detail: 'branches: the server keeps working on main (its GitHub sync pushes main); switch branches on a local copy', requestId: request.requestId }),
    );
    return false;
  };
  const fail = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    if (err instanceof BranchError) {
      const type = err.status === 400 ? ERROR_TYPES.validation : err.status === 404 ? ERROR_TYPES.not_found : ERROR_TYPES.conflict;
      return sendProblem(reply, problem({ type, title: 'Branch not changed', status: err.status, detail: `branches: ${err.message}`, requestId: request.requestId }));
    }
    request.log.error({ msg: 'branch_failed', request_id: request.requestId, err }, 'branch_failed');
    return sendProblem(reply, problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'branches: the branch could not be changed; see the server log', requestId: request.requestId }));
  };
  const bodyOf = (request: FastifyRequest, allowed: string[]): Record<string, unknown> | string => {
    const b = request.body as Record<string, unknown> | null;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body must be an object';
    const extra = Object.keys(b).find((k) => !allowed.includes(k));
    if (extra) return `unexpected property '${extra}' (allowed: ${allowed.join(', ')})`;
    if (typeof b.branch !== 'string' || !b.branch) return 'branch must be a branch name';
    return b;
  };

  app.get('/api/branches', async (request, reply) => {
    if (!localOnly(request, reply)) return reply;
    return branchStatus(ctx.dataRepoRoot);
  });

  app.post('/api/branches/switch', async (request, reply) => {
    if (!localOnly(request, reply)) return reply;
    const b = bodyOf(request, ['branch', 'create']);
    if (typeof b === 'string') return sendProblem(reply, validationProblem(request.requestId, `branches: ${b}`));
    if (b.create !== undefined && typeof b.create !== 'boolean') return sendProblem(reply, validationProblem(request.requestId, 'branches: create must be true or false'));
    try {
      const res = await switchBranch(ctx.dataRepoRoot, ctx.index, b.branch as string, { create: b.create === true });
      request.log.info({ msg: 'branch_switched', created: b.create === true }, 'branch_switched');
      return res;
    } catch (err) {
      return fail(request, reply, err);
    }
  });

  app.post('/api/branches/reset', async (request, reply) => {
    if (!localOnly(request, reply)) return reply;
    const b = bodyOf(request, ['branch']);
    if (typeof b === 'string') return sendProblem(reply, validationProblem(request.requestId, `branches: ${b}`));
    try {
      const res = await resetBranchToMain(ctx.dataRepoRoot, ctx.index, b.branch as string);
      request.log.info({ msg: 'branch_reset_to_main' }, 'branch_reset_to_main');
      return res;
    } catch (err) {
      return fail(request, reply, err);
    }
  });
}
