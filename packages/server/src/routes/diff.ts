/**
 * git-refs-spec §6, §8: what changed, per record.
 *
 *   GET /api/diff?id=&from=&to=                        one record between two points (read)
 *   GET /api/branches/changes?name=&types=&kinds=&cursor=&limit=
 *                                                      what a branch changed since it left main (read)
 *
 * MCP: `diff_entity`, `get_branch_changes` (same results).
 *
 * Both are main-only (app.ts MAIN_ONLY, mcp-tools MAIN_ONLY_TOOLS): they take
 * refs explicitly and read git in main's root, so viewing a branch never
 * opens a worktree for them. The branch name goes in the query string, not
 * the path: branch names contain slashes (as 29.4's discard takes it in its body).
 */
import type { FastifyInstance } from 'fastify';
import { BranchError, diffBranch, diffDiscarded, diffEntity, diffRefs, MAIN_BRANCH, DIFF_ENTITY_TYPES, DIFF_PAGE_MAX, DIFF_STATUS_KINDS, SNAPSHOT_SLUG_PATTERN, type ChangeStatus, type DiffPage, type EntityType } from '@otlet/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { idsIn, namesFor } from '../names.js';
import { branchProblemDetails } from './branches.js';

const ENTITY_TYPES: ReadonlySet<string> = new Set(DIFF_ENTITY_TYPES);
const STATUS_KINDS: ReadonlySet<string> = new Set(DIFF_STATUS_KINDS);

const mainRoot = (ctx: ServerContext) => ctx.main?.root ?? ctx.dataRepoRoot;

function branchFail(err: unknown, requestId: string): ProblemDetails {
  if (err instanceof BranchError) return branchProblemDetails(err, requestId, 'No diff');
  throw err;
}

/**
 * Names for the records a diff mentions: the page's own (from its files),
 * then main's index, then the index of each side that is an open branch now
 * (never opened just for names).
 */
function namesOf(ctx: ServerContext, fromFiles: Record<string, string>, values: unknown, sides: (string | undefined)[]): Record<string, string> {
  const ids = [...idsIn(values, 2000)].filter((i) => !(i in fromFiles));
  const out: Record<string, string> = { ...namesFor(ctx, ids), ...fromFiles };
  for (const side of new Set(sides)) {
    const open = side && side !== MAIN_BRANCH ? ctx.branches?.get(side) : undefined;
    const missing = ids.filter((i) => !out[i]);
    if (!open || missing.length === 0) continue;
    const stmt = open.index.db.prepare('SELECT display_name AS n FROM entities WHERE id = ?');
    for (const i of missing) {
      const row = stmt.get(i) as { n: string | null } | undefined;
      if (row?.n) out[i] = row.n;
    }
  }
  return out;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export async function executeDiffEntity(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<unknown> {
  const extra = Object.keys(args).find((k) => !['id', 'from', 'to'].includes(k));
  if (extra) return validationProblem(requestId, `diff: unexpected property '${extra}' (allowed: id, from, to)`);
  const id = str(args.id);
  const from = str(args.from);
  const to = str(args.to);
  if (!id || !from || !to) return validationProblem(requestId, 'diff: id, from and to are required');
  try {
    const d = await diffEntity(mainRoot(ctx), id, from, to);
    return { ...d, names: namesOf(ctx, d.names, d.change.fields, [from, to]) };
  } catch (err) {
    return branchFail(err, requestId);
  }
}

/** One page's arguments (`types`, `kinds`, `cursor`, `limit`), shared by branch and snapshot changes. */
export function parsePageArgs(
  requestId: string,
  args: Record<string, unknown>,
  label: string,
): { types?: EntityType[]; kinds?: ChangeStatus[]; cursor?: string; limit?: number } | ProblemDetails {
  let types: EntityType[] | undefined;
  if (args.types !== undefined) {
    const list = Array.isArray(args.types) ? args.types : typeof args.types === 'string' ? args.types.split(',') : null;
    if (!list || list.some((t) => typeof t !== 'string' || !ENTITY_TYPES.has(t.trim()))) {
      return validationProblem(requestId, `${label}: types must be record types (${[...ENTITY_TYPES].join(', ')})`);
    }
    types = list.map((t) => (t as string).trim()) as EntityType[];
  }
  let kinds: ChangeStatus[] | undefined;
  if (args.kinds !== undefined) {
    const list = Array.isArray(args.kinds) ? args.kinds : typeof args.kinds === 'string' ? args.kinds.split(',') : null;
    if (!list || list.some((k) => typeof k !== 'string' || !STATUS_KINDS.has(k.trim()))) {
      return validationProblem(requestId, `${label}: kinds must be ${DIFF_STATUS_KINDS.join(', ')}`);
    }
    kinds = list.map((k) => (k as string).trim()) as ChangeStatus[];
  }
  let limit: number | undefined;
  if (args.limit !== undefined) {
    const n = typeof args.limit === 'number' ? args.limit : typeof args.limit === 'string' && /^\d+$/.test(args.limit) ? Number(args.limit) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > DIFF_PAGE_MAX) return validationProblem(requestId, `${label}: limit must be 1–${DIFF_PAGE_MAX}`);
    limit = n;
  }
  const cursor = args.cursor === undefined ? undefined : str(args.cursor);
  if (args.cursor !== undefined && !cursor) return validationProblem(requestId, `${label}: cursor must be the next_cursor of an earlier page`);
  return { ...(types ? { types } : {}), ...(kinds ? { kinds } : {}), ...(cursor ? { cursor } : {}), ...(limit !== undefined ? { limit } : {}) };
}

export async function executeGetBranchChanges(ctx: ServerContext, requestId: string, args: Record<string, unknown>, opts: { discarded?: boolean } = {}): Promise<unknown> {
  const extra = Object.keys(args).find((k) => !['name', 'types', 'kinds', 'cursor', 'limit'].includes(k));
  if (extra) return validationProblem(requestId, `branch changes: unexpected property '${extra}' (allowed: name, types, kinds, cursor, limit)`);
  const name = str(args.name);
  if (!name) return validationProblem(requestId, 'branch changes: name must be a branch name');
  const pageArgs = parsePageArgs(requestId, args, 'branch changes');
  if (isProblemDetails(pageArgs)) return pageArgs;
  const discarded = opts.discarded === true;
  try {
    // Branches only (not main, tags or SHAs); a cursor is tied to its branch.
    // Over HTTP also a `discarded/…` tag (an abandoned hypothesis' page); MCP unchanged.
    const page: DiffPage = discarded && name.startsWith('discarded/') ? await diffDiscarded(mainRoot(ctx), name, pageArgs) : await diffBranch(mainRoot(ctx), name, pageArgs);
    return { branch: name, ...page, names: namesOf(ctx, page.names, page.changes.map((c) => c.fields), [name]) };
  } catch (err) {
    return branchFail(err, requestId);
  }
}

/**
 * What changed on main since a snapshot (the History screen's
 * "Changed on main since then"): the diff from the snapshot's commit to main.
 */
export async function executeGetSnapshotChanges(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<unknown> {
  const extra = Object.keys(args).find((k) => !['slug', 'types', 'cursor', 'limit'].includes(k));
  if (extra) return validationProblem(requestId, `snapshot changes: unexpected property '${extra}' (allowed: slug, types, cursor, limit)`);
  const slug = str(args.slug);
  if (!slug || !SNAPSHOT_SLUG_PATTERN.test(slug)) return validationProblem(requestId, 'snapshot changes: slug must be a snapshot name');
  const opts = parsePageArgs(requestId, args, 'snapshot changes');
  if (isProblemDetails(opts)) return opts;
  const name = `snap/${slug}`;
  try {
    const page: DiffPage = await diffRefs(mainRoot(ctx), name, MAIN_BRANCH, opts);
    return { snapshot: name, ...page, names: namesOf(ctx, page.names, page.changes.map((c) => c.fields), [MAIN_BRANCH]) };
  } catch (err) {
    if (err instanceof BranchError && err.code === 'unknown_ref') return branchFail(new BranchError(`there is no snapshot named "${slug}"`, 404, 'snapshot_not_found'), requestId);
    return branchFail(err, requestId);
  }
}

export function registerDiffRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const send = (reply: Parameters<typeof sendProblem>[0], result: unknown) => {
    if (isProblemDetails(result)) return sendProblem(reply, result);
    return result;
  };
  app.get('/api/diff', async (request, reply) => {
    const q = { ...(request.query as Record<string, unknown>) };
    delete q.branch; // the acting branch is not used here
    return send(reply, await executeDiffEntity(ctx, request.requestId, q));
  });
  app.get('/api/snapshots/changes', async (request, reply) => {
    const q = { ...(request.query as Record<string, unknown>) };
    delete q.branch;
    return send(reply, await executeGetSnapshotChanges(ctx, request.requestId, q));
  });
  app.get('/api/branches/changes', async (request, reply) => {
    const q = { ...(request.query as Record<string, unknown>) };
    delete q.branch;
    return send(reply, await executeGetBranchChanges(ctx, request.requestId, q, { discarded: true }));
  });
}
