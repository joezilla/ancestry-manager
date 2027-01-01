/**
 * Story 31.2, reworked by Story 29.4 (ADR-P6) — branches of the data repo.
 *
 *   GET  /api/branches                      branches with ahead/behind main and whether open (read)
 *   POST /api/branches {name}               a new branch from main (write)
 *   POST /api/branches/discard {name, reasoning}
 *                                           throw a branch away; its tip is kept as a tag (approve).
 *                                           The name is in the body: branch names contain slashes.
 *
 * The checkout stays on main; a branch is viewed by sending its name with each
 * request (X-Rootline-Branch header or ?branch=, see app.ts). Both modes.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BranchError, branchStatus, createBranch, discardBranch, type BranchInfo } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentity, actingUsername } from '../auth/acting.js';
import { forgetBranchBatches } from '../operations/flush-batch.js';

export interface BranchListEntry extends BranchInfo {
  open: boolean;
}

/** Branches, main first, for the route and the MCP tool. */
export async function listBranches(ctx: ServerContext): Promise<{ branches: BranchListEntry[] }> {
  const root = ctx.main?.root ?? ctx.dataRepoRoot;
  const s = await branchStatus(root);
  return { branches: s.branches.map((b) => ({ ...b, open: ctx.branches?.isOpen(b.name) ?? b.name === 'main' })) };
}

/** Story 29.4 — one mapping of branch errors to problem types, for HTTP and MCP. */
export function branchErrorType(err: BranchError): string {
  return err.status === 400 ? ERROR_TYPES.validation : err.status === 404 ? ERROR_TYPES.not_found : err.status === 503 ? ERROR_TYPES.busy : ERROR_TYPES.conflict;
}

/** The Problem Details for a BranchError (with `code`); shared by routes and MCP tools. */
export function branchProblemDetails(err: BranchError, requestId: string, title = 'Branch not changed'): ProblemDetails {
  return { ...problem({ type: branchErrorType(err), title, status: err.status, detail: `${err.code}: ${err.message}`, requestId }), code: err.code } as ProblemDetails;
}

export function branchProblem(request: FastifyRequest, reply: FastifyReply, err: BranchError, title = 'Branch not changed') {
  return sendProblem(reply, branchProblemDetails(err, request.requestId, title) as never);
}

export function registerBranchRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const fail = (request: FastifyRequest, reply: FastifyReply, err: unknown) => {
    if (err instanceof BranchError) return branchProblem(request, reply, err);
    request.log.error({ msg: 'branch_failed', request_id: request.requestId, err }, 'branch_failed');
    return sendProblem(reply, problem({ type: ERROR_TYPES.internal, title: 'Internal server error', status: 500, detail: 'branches: the branch could not be changed; see the server log', requestId: request.requestId }));
  };
  const objectBody = (request: FastifyRequest, allowed: string[]): Record<string, unknown> | string => {
    const b = request.body as Record<string, unknown> | null;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body must be an object';
    const extra = Object.keys(b).find((k) => !allowed.includes(k));
    if (extra) return `unexpected property '${extra}' (allowed: ${allowed.join(', ')})`;
    return b;
  };
  const mainRoot = () => ctx.main?.root ?? ctx.dataRepoRoot;

  app.get('/api/branches', async () => listBranches(ctx));

  app.post('/api/branches', async (request, reply) => {
    const b = objectBody(request, ['name']);
    if (typeof b === 'string') return sendProblem(reply, validationProblem(request.requestId, `branches: ${b}`));
    if (typeof b.name !== 'string' || !b.name.trim()) return sendProblem(reply, validationProblem(request.requestId, 'branches: name must be a branch name'));
    try {
      const made = await createBranch(mainRoot(), b.name.trim());
      request.log.info({ msg: 'branch_created' }, 'branch_created');
      return reply.code(201).send(made);
    } catch (err) {
      return fail(request, reply, err);
    }
  });

  app.post('/api/branches/discard', async (request, reply) => {
    const b = objectBody(request, ['name', 'reasoning']);
    if (typeof b === 'string') return sendProblem(reply, validationProblem(request.requestId, `branches: ${b}`));
    if (typeof b.reasoning !== 'string' || !b.reasoning.trim()) return sendProblem(reply, validationProblem(request.requestId, 'branches: say why the branch is discarded (reasoning)'));
    if (b.reasoning.length > 2000) return sendProblem(reply, validationProblem(request.requestId, 'branches: reasoning is longer than 2000 characters'));
    if (typeof b.name !== 'string' || !b.name.trim()) return sendProblem(reply, validationProblem(request.requestId, 'branches: name must be a branch name'));
    const name = b.name.trim();
    try {
      const identity = actingIdentity(ctx);
      const res = await discardBranch(mainRoot(), name, {
        reasoning: b.reasoning,
        by: actingUsername() ?? identity?.name ?? 'owner',
        ...(identity ? { identity } : {}),
        forget: async (n) => {
          if (ctx.branches) await ctx.branches.forget(n);
        },
      });
      forgetBranchBatches(ctx, name);
      request.log.info({ msg: 'branch_discarded' }, 'branch_discarded');
      return res;
    } catch (err) {
      return fail(request, reply, err);
    }
  });
}
