/**
 * Story 29.6 (ADR-P6 decision 9, git-refs-spec §9) — merging a branch into main
 * record by record, bringing main into a branch, and undoing a merge.
 *
 *   POST /api/branches/merge {name, decisions?, all?, reasoning, keep_branch?, dry_run?, tip, main?}
 *                            dry run: the plan; else one single-parent commit on main (approve);
 *                            `tip` (from the dry run) is required, `main` refuses a moved main
 *   POST /api/branches/update {name, resolutions?, dry_run?, tip?, main?}
 *                            main's newer changes into the branch, a two-parent commit on the
 *                            branch (write: your own branch, else approve); review 35.9: `tip` and
 *                            `main` (from the dry run) refuse a moved branch or main
 *   POST /api/branches/undo-merge {commit, id?, reasoning}
 *                            put back a merge (or one record of it) as a new commit on main (approve)
 *   GET  /api/branches/merge-plan?name=
 *                            the merge plan (a dry run) for everyone who may read (review 29.7:
 *                            the review page is read only without approve)
 *   GET  /api/branches/merges?limit=
 *                            the merges on main, newest first, with what was undone since (read)
 *
 * MCP: merge_branch, update_branch_from_main, undo_merge, list_merges (main-only tools).
 * Retries: the request id (`x-request-id`, `_request_id`) answers the first
 * result again; other arguments are 409 `request_id_reused`. A dry run uses none.
 */
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  BranchError,
  forgetBranchRequests,
  listMerges,
  MAIN_BRANCH,
  MergeError,
  mergeBranch,
  refOf,
  undoMerge,
  updateBranchFromMain,
  type MergeInfo,
  type Provenance,
  type SnapshotProvenance,
  isBranchNameShape,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentity, actingPrincipal, actingUsername } from '../auth/acting.js';
import { branchActionRefusal } from '../auth/branch-write-policy.js';
import { forgetBranchBatches } from '../operations/flush-batch.js';
import { requestFingerprint } from '../operations/execute.js';
import { withBranch } from '../branch/acting-branch.js';
import { namesFor } from '../names.js';
import { actingPrincipalName, assertNoPendingProposals, branchProblemDetails, invalidBranchProblem } from './branches.js';
import { snapshotProvenanceFromHeaders } from './snapshots.js';

const mainRootOf = (ctx: ServerContext) => ctx.main?.root ?? ctx.dataRepoRoot;
const mainIndexOf = (ctx: ServerContext) => ctx.main?.index ?? ctx.index;

/** A merge refusal as Problem Details, with its `conflicts` / `problems` / `ids`. */
export function mergeProblemDetails(err: BranchError, requestId: string, title: string): ProblemDetails {
  const base = branchProblemDetails(err, requestId, title);
  return (err instanceof MergeError ? { ...base, ...err.details } : base) as ProblemDetails;
}

function commitProvenance(p: SnapshotProvenance): Provenance {
  if (p.kind === 'agent') return p;
  const user = actingUsername();
  return user ? { kind: 'human', user } : { kind: 'human' };
}

function unexpected(args: Record<string, unknown>, allowed: string[], requestId: string, what: string): ProblemDetails | null {
  const extra = Object.keys(args).find((k) => !allowed.includes(k));
  return extra ? validationProblem(requestId, `${what}: unexpected property '${extra.slice(0, 40)}' (allowed: ${allowed.join(', ')})`) : null;
}

function branchName(args: Record<string, unknown>, requestId: string): string | ProblemDetails {
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (!name || name === MAIN_BRANCH) return { ...validationProblem(requestId, 'invalid_branch: name the branch (not main)'), code: 'invalid_branch' } as ProblemDetails;
  // Story 35.6 (I-16) — never revision syntax (`main~1`) into git.
  if (!isBranchNameShape(name)) return invalidBranchProblem(requestId, 'name');
  return name;
}

const MERGE_ARGS = ['name', 'decisions', 'all', 'reasoning', 'keep_branch', 'dry_run', 'tip', 'main'];

/** Story 29.6 — merge a branch into main (HTTP and MCP); `approve` is checked by the caller's permission table. */
export async function executeMergeBranch(ctx: ServerContext, requestId: string, args: Record<string, unknown>, provenance: SnapshotProvenance): Promise<unknown> {
  const bad = unexpected(args, MERGE_ARGS, requestId, 'merge');
  if (bad) return bad;
  const name = branchName(args, requestId);
  if (typeof name !== 'string') return name;
  for (const k of ['keep_branch', 'dry_run']) if (args[k] !== undefined && typeof args[k] !== 'boolean') return validationProblem(requestId, `merge: ${k} must be true or false`);
  for (const k of ['tip', 'main']) {
    if (args[k] !== undefined && (typeof args[k] !== 'string' || !/^[0-9a-f]{7,64}$/i.test(args[k] as string))) return validationProblem(requestId, `merge: ${k} must be the commit id the dry run answered`);
  }
  // The branch-write policy (Story 35.3): a workspace user can't merge (29.9), a workspace is
  // merged by an owner only (review 29.9). Dry runs are open to every reader.
  if (args.dry_run !== true) {
    const refused = await branchActionRefusal({ principal: actingPrincipal(), mainRoot: mainRootOf(ctx), name, action: 'merge', requestId, title: 'Not merged' });
    if (refused) return refused;
  }
  const mainRoot = mainRootOf(ctx);
  const pool = ctx.branches;
  const identity = actingIdentity(ctx);
  try {
    const res = await mergeBranch(mainRoot, name, {
      decisions: args.decisions,
      all: args.all,
      reasoning: args.reasoning,
      keepBranch: args.keep_branch === true,
      dryRun: args.dry_run === true,
      ...(typeof args.tip === 'string' ? { expectedTip: args.tip.toLowerCase() } : {}),
      ...(typeof args.main === 'string' ? { expectedMain: args.main.toLowerCase() } : {}),
      requestId,
      fingerprint: requestFingerprint('merge_branch', args),
      provenance: commitProvenance(provenance),
      decidedBy: actingPrincipalName(),
      ...(identity ? { identity } : {}),
      mainIndex: mainIndexOf(ctx),
      validator: ctx.validator,
      ...(pool ? { branchLockRoot: path.join(pool.folderOf(refOf(name)), 'tree') } : {}),
      preflight: async () => {
        await assertNoPendingProposals(mainRoot, name);
        if (pool?.isPinned(name)) throw new BranchError(`branch "${name}" has an open batch; end it first (nothing was changed)`, 409, 'branch_busy');
      },
      closeBranch: async (n) => {
        if (pool) await pool.forget(n);
      },
      afterDelete: (n) => {
        forgetBranchBatches(ctx, n);
        forgetBranchRequests(mainIndexOf(ctx), n);
      },
    });
    return res;
  } catch (err) {
    if (err instanceof BranchError) return mergeProblemDetails(err, requestId, 'Not merged');
    throw err;
  }
}

/** Story 29.6 — bring main's newer changes into a branch (HTTP and MCP): your own branch with `write`, else `approve`. */
export async function executeUpdateBranch(ctx: ServerContext, requestId: string, args: Record<string, unknown>, provenance: SnapshotProvenance): Promise<unknown> {
  const bad = unexpected(args, ['name', 'resolutions', 'dry_run', 'tip', 'main'], requestId, 'update');
  if (bad) return bad;
  const name = branchName(args, requestId);
  if (typeof name !== 'string') return name;
  if (args.dry_run !== undefined && typeof args.dry_run !== 'boolean') return validationProblem(requestId, 'update: dry_run must be true or false');
  for (const k of ['tip', 'main']) {
    if (args[k] !== undefined && (typeof args[k] !== 'string' || !/^[0-9a-f]{7,64}$/i.test(args[k] as string))) return validationProblem(requestId, `update: ${k} must be the commit id the dry run answered`);
  }
  const identity = actingIdentity(ctx);
  try {
    if (args.dry_run !== true) {
      const refused = await branchActionRefusal({ principal: actingPrincipal(), mainRoot: mainRootOf(ctx), name, action: 'update', requestId, title: 'Branch not updated' });
      if (refused) return refused;
      // Review 29.6 — as for a merge: main's versions must not land under proposals
      // built on the older records, nor under an agent's open batch.
      await assertNoPendingProposals(mainRootOf(ctx), name);
      if (ctx.branches?.isPinned(name)) throw new BranchError(`branch "${name}" has an open batch; end it first (nothing was changed)`, 409, 'branch_busy');
    }
    return await withBranch(ctx.branches, name, async (bc) => {
      if (!bc || bc.isMain || bc.readOnly) throw new BranchError(`"${name}" is not a branch that can be updated`, 409, 'branch_conflict');
      return updateBranchFromMain(mainRootOf(ctx), name, {
        branchRoot: bc.root,
        branchIndex: bc.index,
        resolutions: args.resolutions,
        dryRun: args.dry_run === true,
        // Review 35.9 — the plan the caller reviewed: a moved branch or main is refused.
        ...(typeof args.tip === 'string' ? { expectedTip: args.tip.toLowerCase() } : {}),
        ...(typeof args.main === 'string' ? { expectedMain: args.main.toLowerCase() } : {}),
        requestId,
        fingerprint: requestFingerprint('update_branch_from_main', args),
        provenance: commitProvenance(provenance),
        ...(identity ? { identity } : {}),
        validator: ctx.validator,
      });
    });
  } catch (err) {
    if (err instanceof BranchError) return mergeProblemDetails(err, requestId, 'Branch not updated');
    throw err;
  }
}

/** Story 29.6 — undo a merge, or one record of it (HTTP and MCP; approve). */
export async function executeUndoMerge(ctx: ServerContext, requestId: string, args: Record<string, unknown>, provenance: SnapshotProvenance): Promise<unknown> {
  const bad = unexpected(args, ['commit', 'id', 'reasoning'], requestId, 'undo');
  if (bad) return bad;
  if (typeof args.commit !== 'string') return validationProblem(requestId, 'undo: commit must be the merge commit id');
  // The branch-write policy (Story 35.3): an undo approves a change on main (29.9: not a workspace user's).
  const refused = await branchActionRefusal({ principal: actingPrincipal(), mainRoot: mainRootOf(ctx), name: MAIN_BRANCH, action: 'approve', requestId, title: 'Not undone' });
  if (refused) return refused;
  const identity = actingIdentity(ctx);
  try {
    return await undoMerge(mainRootOf(ctx), args.commit.trim(), {
      ...(args.id !== undefined ? { id: args.id as string } : {}),
      reasoning: args.reasoning,
      requestId,
      fingerprint: requestFingerprint('undo_merge', args),
      provenance: commitProvenance(provenance),
      ...(identity ? { identity } : {}),
      mainIndex: mainIndexOf(ctx),
      validator: ctx.validator,
    });
  } catch (err) {
    if (err instanceof BranchError) return mergeProblemDetails(err, requestId, 'Not undone');
    throw err;
  }
}

export interface MergeListEntry extends MergeInfo {
  /** Names of the records the decisions mention (from main's index). */
  names: Record<string, string>;
}

/** Story 29.6 — the merges on main, newest first (HTTP and MCP). */
export async function executeListMerges(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<{ merges: MergeListEntry[] } | ProblemDetails> {
  const bad = unexpected(args, ['limit'], requestId, 'list_merges');
  if (bad) return bad;
  let limit = 20;
  if (args.limit !== undefined) {
    const n = typeof args.limit === 'string' ? Number(args.limit) : args.limit;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 50) return validationProblem(requestId, 'list_merges: limit must be a whole number from 1 to 50');
    limit = n;
  }
  const merges = await listMerges(mainRootOf(ctx), { limit });
  const main = { ...ctx, index: mainIndexOf(ctx) } as ServerContext;
  return { merges: merges.map((m) => ({ ...m, names: namesFor(main, m.decisions.map((d) => d.id)) })) };
}

export function registerBranchMergeRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const objectBody = (request: FastifyRequest): Record<string, unknown> | null => {
    const b = request.body as Record<string, unknown> | null;
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  };
  const post = (url: string, run: typeof executeMergeBranch, event: (res: Record<string, unknown>) => string | null) =>
    app.post(url, async (request: FastifyRequest, reply: FastifyReply) => {
      const b = objectBody(request);
      if (!b) return sendProblem(reply, validationProblem(request.requestId, 'branches: body must be an object'));
      const provenance = snapshotProvenanceFromHeaders(request.headers as Record<string, string | string[] | undefined>, request.requestId);
      if (isProblemDetails(provenance)) return sendProblem(reply, provenance);
      const res = await run(ctx, request.requestId, b, provenance);
      if (isProblemDetails(res)) return sendProblem(reply, res);
      // Logs carry no branch names (NFR21).
      const msg = event(res as Record<string, unknown>);
      if (msg) request.log.info({ msg }, msg);
      return res;
    });

  post('/api/branches/merge', executeMergeBranch, (r) => (r.status === 'merged' ? 'branch_merged' : null));
  post('/api/branches/update', executeUpdateBranch, (r) => (r.status === 'updated' ? 'branch_updated_from_main' : null));
  post('/api/branches/undo-merge', executeUndoMerge, () => 'merge_undone');

  // Review 29.7 — the plan alone (what a dry run answers) needs only read: a viewer sees the review page read only.
  app.get('/api/branches/merge-plan', async (request, reply) => {
    const q = request.query as Record<string, unknown>;
    const bad = unexpected(q, ['name'], request.requestId, 'merge-plan');
    if (bad) return sendProblem(reply, bad);
    const res = await executeMergeBranch(ctx, request.requestId, { name: q.name, dry_run: true }, { kind: 'human' });
    if (isProblemDetails(res)) return sendProblem(reply, res);
    return res;
  });

  app.get('/api/branches/merges', async (request, reply) => {
    const res = await executeListMerges(ctx, request.requestId, { ...(request.query as Record<string, unknown>) });
    if (isProblemDetails(res)) return sendProblem(reply, res);
    return res;
  });
}
