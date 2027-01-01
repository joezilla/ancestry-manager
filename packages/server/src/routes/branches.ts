/**
 * Story 31.2, reworked by Stories 29.4 and 29.5 (ADR-P6) — branches of the data repo.
 *
 *   GET  /api/branches                      branches with ahead/behind main, whether open, and
 *                                           (29.5) title, purpose, kind, who opened it, review, pending proposals (read)
 *   POST /api/branches {name?, title?, purpose?, kind?, from?}
 *                                           open a branch with its open commit (write);
 *                                           an agent (token) always gets ai/<principal>/<slug(title)>
 *   POST /api/branches/review {name, summary}
 *                                           ask for review of a branch (write: your own branch, else approve)
 *   GET  /api/branches/discarded?kind=&limit=
 *                                           (29.8) discarded tips (abandoned hypotheses) with their reasoning (read)
 *   POST /api/branches/workspace {}      (29.9) open the caller's workspace work/<username>/main when missing (write)
 *   POST /api/branches/discard {name, reasoning}
 *                                           throw a branch away; its tip is kept as a tag
 *                                           (write: your own branch, else approve).
 *                                           Names are in the body: branch names contain slashes.
 *
 * The checkout stays on main; a branch is viewed by sending its name with each
 * request (X-Rootline-Branch header or ?branch=, see app.ts). Both modes.
 * MCP: list_branches, open_branch, request_branch_review, discard_branch.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  agentBranchPrefix,
  BranchError,
  branchKey,
  branchStatus,
  countBranchProposals,
  discardBranch,
  forgetBranchRequests,
  kindOfName,
  listDiscardedBranches,
  LOCAL_PRINCIPAL,
  MAIN_BRANCH,
  openBranch,
  readBranchMeta,
  requestBranchReview,
  type BranchInfo,
  type BranchMeta,
  type OpenedBranch,
  type SnapshotProvenance,
  USERNAME_RE,
  usernameFitsRef,
  workspaceUserOf,
  revParse,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, isProblemDetails, problem, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentity, actingPrincipal, actingUsername } from '../auth/acting.js';
import { allowed } from '../auth/permissions.js';
import { forgetBranchBatches } from '../operations/flush-batch.js';
import { withBranch } from '../branch/acting-branch.js';
import { snapshotProvenanceFromHeaders } from './snapshots.js';
import { isOwnerPrincipal, isOwnWorkspaceBranch, mayChangeWorkspaceBranch, notYourWorkspaceProblem } from '../branch/workspace.js';

export interface BranchListEntry extends BranchInfo {
  open: boolean;
  /** Story 29.5 — from the open commit (null for main and for branches made before 29.5). */
  title: string | null;
  purpose: string | null;
  kind: BranchMeta['kind'];
  opened_by: string | null;
  /** The latest review request (requested: no write since), or null. */
  review: BranchMeta['review'];
  /** Proposals made on the branch that still wait for a decision (they block a merge). */
  pending_proposals: number;
  /** Review 29.5 — the caller's own branch (they may discard it and ask for its review with `write`). */
  yours: boolean;
}

const mainRootOf = (ctx: ServerContext) => ctx.main?.root ?? ctx.dataRepoRoot;

/** Review 29.5 — how many branches are read from git at once for the list. */
const META_READS_AT_ONCE = 4;

/** Branches, main first, for the route and the MCP tool. */
export async function listBranches(ctx: ServerContext, opts: { reviewRequested?: boolean } = {}): Promise<{ branches: BranchListEntry[] }> {
  const root = mainRootOf(ctx);
  const s = await branchStatus(root);
  const entryOf = async (b: BranchInfo): Promise<BranchListEntry> => {
    const open = ctx.branches?.isOpen(b.name) ?? b.name === MAIN_BRANCH;
    if (b.name === MAIN_BRANCH) {
      return { ...b, open, title: null, purpose: null, kind: 'plain', opened_by: null, review: null, pending_proposals: 0, yours: false };
    }
    let meta: BranchMeta | null = null;
    try {
      meta = await readBranchMeta(root, b.name);
    } catch {
      // Review 29.5 — a failed read is logged (by key only: git's message names the branch, NFR21),
      // and the kind comes from the name; it is not shown as "no review, nothing waiting" for a fact.
      ctx.logger.warn({ branch_key: branchKey(`refs/heads/${b.name}`) }, 'list_branches: could not read a branch’s open commit');
    }
    return {
      ...b,
      open,
      title: meta?.title ?? null,
      purpose: meta?.purpose ?? null,
      kind: meta?.kind ?? kindOfName(b.name),
      opened_by: meta?.opened_by ?? null,
      review: meta?.review ?? null,
      pending_proposals: meta?.pending_proposals ?? 0,
      yours: meta !== null && ownsBranch(b.name, meta),
    };
  };
  // Review 29.5 — a few at a time, not one after another.
  const branches: BranchListEntry[] = new Array(s.branches.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(META_READS_AT_ONCE, s.branches.length) }, async () => {
      while (next < s.branches.length) {
        const at = next++;
        branches[at] = await entryOf(s.branches[at]!);
      }
    }),
  );
  // Story 29.7 — the review queue's branch items: the latest review request is newer than the latest write.
  // Review 29.7 — main is never a review item, so a filtered answer leaves it out (true or false).
  if (opts.reviewRequested !== undefined) return { branches: branches.filter((b) => b.name !== MAIN_BRANCH && (b.review?.requested === true) === opts.reviewRequested) };
  return { branches };
}

/** Story 29.4 — one mapping of branch errors to problem types, for HTTP and MCP. */
export function branchErrorType(err: BranchError): string {
  if (err.code === 'not_your_branch') return ERROR_TYPES.forbidden;
  return err.status === 400 ? ERROR_TYPES.validation : err.status === 404 ? ERROR_TYPES.not_found : err.status === 503 ? ERROR_TYPES.busy : ERROR_TYPES.conflict;
}

/** The Problem Details for a BranchError (with `code`); shared by routes and MCP tools. */
export function branchProblemDetails(err: BranchError, requestId: string, title = 'Branch not changed'): ProblemDetails {
  // Story 29.5 — `not_your_branch` is a permission refusal (403, spec §6).
  const status = err.code === 'not_your_branch' ? 403 : err.status;
  return { ...problem({ type: branchErrorType(err), title, status, detail: `${err.code}: ${err.message}`, requestId }), code: err.code } as ProblemDetails;
}

export function branchProblem(request: FastifyRequest, reply: FastifyReply, err: BranchError, title = 'Branch not changed') {
  return sendProblem(reply, branchProblemDetails(err, request.requestId, title) as never);
}

/**
 * Story 29.5 — who acts, as a name for `opened_by` and `ai/<principal>/`: the
 * token name for an agent's token, else the username, else `owner` (local mode,
 * stdio and the shared /mcp token), as snapshots record it.
 */
export function actingPrincipalName(): string {
  const p = actingPrincipal();
  if (p?.kind === 'token') return p.tokenName;
  return actingUsername() ?? 'owner';
}

/**
 * Review 29.5 — who acts, as a stable key recorded in the open commit
 * (`opened_by_id`) and compared for ownership: `token:<id>`, `user:<id>`, or
 * `owner` (local mode, stdio and the shared /mcp token). Names can look alike
 * (two tokens called "Claude", a token named like a user); ids can't.
 */
export function actingPrincipalKey(): string {
  const p = actingPrincipal();
  if (p?.kind === 'token') return `token:${p.tokenId}`;
  if (p?.kind === 'user') return `user:${p.userId}`;
  return 'owner';
}

/**
 * Story 29.5 (D2, spec §4 as built) — an agent: a personal token, or an HTTP
 * call with agent `x-ai-*` headers (review 29.5: the headers count too, so a
 * script in local mode is not treated as a person). Web sessions are people.
 */
export function actingIsAgent(provenance: SnapshotProvenance): boolean {
  return actingPrincipal()?.kind === 'token' || provenance.kind === 'agent';
}

/**
 * Review 29.5 — is a branch the caller's own? Decided by the open commit's
 * `opened_by_id` (a stable key); an open commit without one compares
 * `opened_by`; a branch with no open commit (made before 29.5) is yours when
 * it is under your `ai/<principal>/`.
 */
export function ownsBranch(name: string, meta: BranchMeta): boolean {
  // Story 29.9 — a workspace belongs to the account its name says (`work/<username>/…`).
  if (workspaceUserOf(name) !== null) return isOwnWorkspaceBranch(name, actingPrincipal());
  if (meta.opened_by_id) return meta.opened_by_id === actingPrincipalKey();
  if (meta.opened_by) return meta.opened_by === actingPrincipalName();
  return meta.open_commit === null && name.startsWith(agentBranchPrefix(actingPrincipalName()));
}

/**
 * Story 29.5 (ADR-P6 decision 7) — your own branch (`ownsBranch`). Anyone
 * else's needs `approve`, else `403 not_your_branch`.
 */
export async function assertMayChangeBranch(ctx: ServerContext, name: string, what: string): Promise<void> {
  const principal = actingPrincipal() ?? LOCAL_PRINCIPAL;
  // Story 29.9 (spec §2, §6) — a workspace: that person or the owner; approve is not enough.
  if (workspaceUserOf(name) !== null) {
    if (mayChangeWorkspaceBranch(name, principal)) return;
    throw new BranchError(`branch "${name}" is someone else’s workspace; only they and the owner can ${what} it`, 409, 'not_your_branch');
  }
  if (allowed(principal, 'approve')) return;
  const meta = await readBranchMeta(mainRootOf(ctx), name);
  if (ownsBranch(name, meta)) return;
  throw new BranchError(`only whoever opened branch "${name}" (or someone who may approve) can ${what} it`, 409, 'not_your_branch');
}

/**
 * Review 29.5 (spec §4 "a branch the principal may write"; ADR-P6 §2: an
 * `ai/<principal>/…` branch is that agent's working branch) — a write on
 * another principal's `ai/` branch needs `approve`: `403 not_your_branch`.
 * Other branches stay writable with `write` (`work/` comes with 29.9).
 * Decided by the name (cheap, once per write), like the branch it opens.
 */
export function branchWriteRefusal(name: string, requestId: string): ProblemDetails | null {
  // Story 29.9 — someone else's workspace (also checked by the request wrappers).
  if (!mayChangeWorkspaceBranch(name, actingPrincipal())) return notYourWorkspaceProblem(name, requestId);
  if (kindOfName(name) !== 'ai') return null;
  if (allowed(actingPrincipal() ?? LOCAL_PRINCIPAL, 'approve')) return null;
  if (name.startsWith(agentBranchPrefix(actingPrincipalName()))) return null;
  return branchProblemDetails(
    new BranchError(`branch "${name}" is another agent’s working branch; open your own (open_branch), or ask someone who may approve`, 409, 'not_your_branch'),
    requestId,
    'Not written',
  );
}

/**
 * Story 29.5 (spec §4) — a branch with proposals that still wait can't be
 * merged: `409 branch_has_pending_proposals`. For 29.6's `merge_branch`.
 */
export async function assertNoPendingProposals(mainRoot: string, name: string): Promise<void> {
  const n = await countBranchProposals(mainRoot, name);
  if (n > 0) {
    throw new BranchError(`branch "${name}" has ${n} proposal${n === 1 ? '' : 's'} waiting for a decision; approve or reject ${n === 1 ? 'it' : 'them'} first`, 409, 'branch_has_pending_proposals');
  }
}

const ALLOWED_OPEN = ['name', 'title', 'purpose', 'kind', 'from'];

/**
 * Story 29.5 — open a branch (HTTP and MCP). An agent (every MCP caller, or an
 * HTTP token) gets `ai/<principal>/<slug(title)>` and can't pick a name or a
 * kind; a person may give a name (as before) or a title.
 */
export async function executeOpenBranch(
  ctx: ServerContext,
  requestId: string,
  args: Record<string, unknown>,
  provenance: SnapshotProvenance,
  opts: { agent: boolean },
): Promise<OpenedBranch | ProblemDetails> {
  const extra = Object.keys(args).find((k) => !ALLOWED_OPEN.includes(k));
  if (extra) return validationProblem(requestId, `branches: unexpected property '${extra}' (allowed: ${ALLOWED_OPEN.join(', ')})`);
  for (const k of ALLOWED_OPEN) {
    if (args[k] !== undefined && typeof args[k] !== 'string') return validationProblem(requestId, `branches: ${k} must be text`);
  }
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  const kind = typeof args.kind === 'string' ? args.kind : undefined;
  if (!name && !title) return validationProblem(requestId, opts.agent ? 'branches: give the branch a title' : 'branches: name must be a branch name (or give a title)');
  const by = actingPrincipalName();
  try {
    if (opts.agent) {
      if (name) throw new BranchError(`an agent's branch is always named ${agentBranchPrefix(by)}<title>; give a title, not a name`, 409, 'not_your_branch');
      if (kind !== undefined && kind !== 'ai') throw new BranchError('an agent opens only its own ai/ branches', 409, 'not_your_branch');
    } else if (kind !== undefined && kind !== 'plain' && kind !== 'hypo' && kind !== 'work') {
      // Story 29.8 — hypotheses open for people; Story 29.9 — workspaces too.
      throw new BranchError(kind === 'ai' ? 'ai/ branches are opened by agents' : `kind "${kind.slice(0, 20)}" is not a branch kind (plain, hypo or work)`, 400, 'invalid_kind');
    }
    let principal = by;
    if (!opts.agent && kind === 'work') principal = workspacePrefixUser(name);
    const identity = actingIdentity(ctx);
    return await openBranch(mainRootOf(ctx), {
      byId: actingPrincipalKey(),
      title: title || name,
      ...(typeof args.purpose === 'string' ? { purpose: args.purpose } : {}),
      kind: opts.agent ? 'ai' : kind === 'hypo' ? 'hypo' : kind === 'work' ? 'work' : 'plain',
      ...(name ? { name } : {}),
      principal,
      ...(typeof args.from === 'string' && args.from.trim() ? { from: args.from.trim() } : {}),
      by,
      provenance,
      ...(identity ? { identity } : {}),
    });
  } catch (err) {
    if (err instanceof BranchError) return branchProblemDetails(err, requestId, 'Branch not opened');
    throw err;
  }
}

/**
 * Story 29.9 (spec §2: a workspace is created by that user or the owner) —
 * whose `work/<user>/` a person may open under: their own username; the owner
 * any valid username (given in `name`). Local mode has no accounts.
 */
function workspacePrefixUser(name: string): string {
  const p = actingPrincipal();
  if (!p || (p.kind !== 'user' && p.kind !== 'token')) {
    throw new BranchError('workspaces belong to accounts; turn on sign-in (server mode) to use them', 400, 'invalid_kind');
  }
  const user = name ? workspaceUserOf(name) : p.username;
  if (user === null) throw new BranchError('a workspace is named work/<user>/<name>', 400, 'invalid_branch');
  if (user !== p.username && !isOwnerPrincipal(p)) throw new BranchError(`work/${user}/ is someone else’s workspace; open yours under work/${p.username}/`, 409, 'not_your_branch');
  if (!USERNAME_RE.test(user) || !usernameFitsRef(user)) throw new BranchError('that username can’t name a workspace', 400, 'invalid_branch');
  return user;
}

export interface EnsuredWorkspace {
  name: string;
  status: 'opened' | 'exists';
  commit?: string;
}

/**
 * Story 29.9 (spec §11) — open the caller's workspace (`work/<username>/main`)
 * from main's tip when it is missing: the web calls it after sign-in, and after
 * a merge closed the workspace a fresh one starts. Session users only.
 */
export async function executeEnsureWorkspace(
  ctx: ServerContext,
  requestId: string,
  args: Record<string, unknown>,
  opts: { agent?: boolean } = {},
): Promise<EnsuredWorkspace | ProblemDetails> {
  const extra = Object.keys(args).find(() => true);
  if (extra) return validationProblem(requestId, `branches: unexpected property '${extra.slice(0, 40)}' (none allowed)`);
  const p = actingPrincipal();
  // Review 29.9 (AC3) — a token, or an agent calling over a session (`x-ai-*` headers, 29.5): the person opens it.
  if (p?.kind === 'token' || opts.agent) {
    return branchProblemDetails(new BranchError('a workspace is opened by its person in the web app, not with a token', 409, 'not_your_branch'), requestId, 'Workspace not opened');
  }
  const name = p?.kind === 'user' && p.role !== 'owner' && p.workspace ? p.workspace : null;
  if (!p || p.kind !== 'user' || !name) {
    return branchProblemDetails(new BranchError('you have no workspace; your changes go to the branch you view', 404, 'no_workspace'), requestId, 'No workspace');
  }
  const root = mainRootOf(ctx);
  if ((await revParse(root, `refs/heads/${name}`)) !== null) return { name, status: 'exists' };
  try {
    const identity = actingIdentity(ctx);
    const made = await openBranch(root, {
      title: `${p.displayName.trim() || p.username}’s workspace`.slice(0, 200),
      kind: 'work',
      name,
      principal: p.username,
      by: p.username,
      byId: actingPrincipalKey(),
      provenance: { kind: 'human' },
      ...(identity ? { identity } : {}),
    });
    return { name: made.name, status: made.status, commit: made.commit };
  } catch (err) {
    if (err instanceof BranchError) {
      // Two tabs at once: the other one made it.
      if (err.code === 'branch_exists' && (await revParse(root, `refs/heads/${name}`)) !== null) return { name, status: 'exists' };
      return branchProblemDetails(err, requestId, 'Workspace not opened');
    }
    throw err;
  }
}

/** Story 29.5 — ask for review of a branch: the review commit (HTTP and MCP). */
export async function executeRequestReview(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<{ name: string; commit: string; requested_at: string } | ProblemDetails> {
  const extra = Object.keys(args).find((k) => !['name', 'summary'].includes(k));
  if (extra) return validationProblem(requestId, `branches: unexpected property '${extra}' (allowed: name, summary)`);
  if (typeof args.name !== 'string' || !args.name.trim() || args.name.trim() === MAIN_BRANCH) {
    return { ...validationProblem(requestId, 'invalid_branch: name the branch to review (not main)'), code: 'invalid_branch' } as ProblemDetails;
  }
  if (typeof args.summary !== 'string' || !args.summary.trim()) {
    return { ...validationProblem(requestId, 'summary_required: say what the branch holds (summary)'), code: 'summary_required' } as ProblemDetails;
  }
  const name = args.name.trim();
  const summary = args.summary;
  try {
    await assertMayChangeBranch(ctx, name, 'ask for review of');
    const identity = actingIdentity(ctx);
    return await withBranch(ctx.branches, name, async (bc) => {
      if (!bc || bc.isMain || bc.readOnly) throw new BranchError(`"${name}" is not a branch that can be reviewed`, 409, 'branch_conflict');
      return requestBranchReview(bc.root, name, { summary, by: actingPrincipalName(), ...(identity ? { identity } : {}) });
    });
  } catch (err) {
    if (err instanceof BranchError) return branchProblemDetails(err, requestId, 'Review not requested');
    throw err;
  }
}

/** Story 29.4, 29.5 — discard a branch (HTTP and MCP): your own with `write`, anyone's with `approve`. */
export async function executeDiscardBranch(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<{ discarded_tag: string } | ProblemDetails> {
  const extra = Object.keys(args).find((k) => !['name', 'reasoning'].includes(k));
  if (extra) return validationProblem(requestId, `branches: unexpected property '${extra}' (allowed: name, reasoning)`);
  if (typeof args.reasoning !== 'string' || !args.reasoning.trim()) return validationProblem(requestId, 'branches: say why the branch is discarded (reasoning)');
  if (args.reasoning.length > 2000) return validationProblem(requestId, 'branches: reasoning is longer than 2000 characters');
  if (typeof args.name !== 'string' || !args.name.trim()) return validationProblem(requestId, 'branches: name must be a branch name');
  const name = args.name.trim();
  try {
    if (name !== MAIN_BRANCH) await assertMayChangeBranch(ctx, name, 'discard');
    const identity = actingIdentity(ctx);
    const res = await discardBranch(mainRootOf(ctx), name, {
      reasoning: args.reasoning,
      by: actingPrincipalName(),
      ...(identity ? { identity } : {}),
      forget: async (n) => {
        if (ctx.branches) await ctx.branches.forget(n);
      },
    });
    forgetBranchBatches(ctx, name);
    // Review 29.5 — its request ids go with it (a new branch may reuse the name).
    forgetBranchRequests(ctx.main?.index ?? ctx.index, name);
    return res;
  } catch (err) {
    if (err instanceof BranchError) return branchProblemDetails(err, requestId);
    throw err;
  }
}

export function registerBranchRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const objectBody = (request: FastifyRequest): Record<string, unknown> | null => {
    const b = request.body as Record<string, unknown> | null;
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  };

  app.get('/api/branches', async (request, reply) => {
    // Story 29.7 — `?review_requested=true` lists the branches waiting for review (the review queue's items).
    const raw = (request.query as Record<string, unknown> | undefined)?.review_requested;
    if (raw === undefined) return listBranches(ctx);
    if (raw !== 'true' && raw !== 'false') return sendProblem(reply, validationProblem(request.requestId, 'branches: review_requested must be true or false'));
    return listBranches(ctx, { reviewRequested: raw === 'true' });
  });

  // Story 29.8 (D4) — what was discarded and why: abandoned hypotheses stay visible. HTTP only.
  app.get('/api/branches/discarded', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>;
    const extra = Object.keys(q).find((k) => k !== 'kind' && k !== 'limit' && k !== 'tag');
    if (extra) return sendProblem(reply, validationProblem(request.requestId, `branches: unexpected parameter '${extra.slice(0, 40)}' (allowed: kind, limit, tag)`));
    // Review 29.8 — `tag` reads one discarded tag (a deep link older than the newest 200); unknown → an empty list.
    const tag = q.tag;
    if (tag !== undefined && (typeof tag !== 'string' || !tag.startsWith('discarded/') || tag.length > 400)) {
      return sendProblem(reply, validationProblem(request.requestId, 'branches: tag must be a discarded/… tag'));
    }
    const kind = q.kind;
    if (kind !== undefined && kind !== 'ai' && kind !== 'hypo' && kind !== 'work' && kind !== 'plain') {
      return sendProblem(reply, validationProblem(request.requestId, 'branches: kind must be ai, hypo, work or plain'));
    }
    let limit = 50;
    if (q.limit !== undefined) {
      limit = typeof q.limit === 'string' && /^\d{1,3}$/.test(q.limit) ? Number(q.limit) : Number.NaN;
      if (!(limit >= 1 && limit <= 200)) return sendProblem(reply, validationProblem(request.requestId, 'branches: limit must be 1–200'));
    }
    const discarded = await listDiscardedBranches(mainRootOf(ctx), { ...(kind ? { kind } : {}), ...(typeof tag === 'string' ? { tag } : {}), limit });
    return { discarded };
  });

  app.post('/api/branches', async (request, reply) => {
    const b = objectBody(request);
    if (!b) return sendProblem(reply, validationProblem(request.requestId, 'branches: body must be an object'));
    const provenance = snapshotProvenanceFromHeaders(request.headers as Record<string, string | string[] | undefined>, request.requestId);
    if (isProblemDetails(provenance)) return sendProblem(reply, provenance);
    const made = await executeOpenBranch(ctx, request.requestId, b, provenance, { agent: actingIsAgent(provenance) });
    if (isProblemDetails(made)) return sendProblem(reply, made);
    if (made.status === 'opened') request.log.info({ msg: 'branch_created' }, 'branch_created');
    return reply.code(made.status === 'opened' ? 201 : 200).send(made);
  });

  // Story 29.9 — open my workspace if it is missing (session users with a workspace).
  app.post('/api/branches/workspace', async (request, reply) => {
    const b = request.body === undefined || request.body === null ? {} : objectBody(request);
    if (!b) return sendProblem(reply, validationProblem(request.requestId, 'branches: body must be an object'));
    const provenance = snapshotProvenanceFromHeaders(request.headers as Record<string, string | string[] | undefined>, request.requestId);
    if (isProblemDetails(provenance)) return sendProblem(reply, provenance);
    const res = await executeEnsureWorkspace(ctx, request.requestId, b, { agent: actingIsAgent(provenance) });
    if (isProblemDetails(res)) return sendProblem(reply, res);
    if (res.status === 'opened') request.log.info({ msg: 'workspace_opened' }, 'workspace_opened');
    return reply.code(res.status === 'opened' ? 201 : 200).send(res);
  });

  app.post('/api/branches/review', async (request, reply) => {
    const b = objectBody(request);
    if (!b) return sendProblem(reply, validationProblem(request.requestId, 'branches: body must be an object'));
    const res = await executeRequestReview(ctx, request.requestId, b);
    if (isProblemDetails(res)) return sendProblem(reply, res);
    request.log.info({ msg: 'branch_review_requested' }, 'branch_review_requested');
    return res;
  });

  app.post('/api/branches/discard', async (request, reply) => {
    const b = objectBody(request);
    if (!b) return sendProblem(reply, validationProblem(request.requestId, 'branches: body must be an object'));
    const res = await executeDiscardBranch(ctx, request.requestId, b);
    if (isProblemDetails(res)) return sendProblem(reply, res);
    request.log.info({ msg: 'branch_discarded' }, 'branch_discarded');
    return res;
  });
}
