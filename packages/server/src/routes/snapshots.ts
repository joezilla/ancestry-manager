/**
 * Story 29.2 (git-refs-spec §6, §7) — snapshots: named points of the research.
 *
 *   GET    /api/snapshots                        every snapshot, newest first (read)
 *   POST   /api/snapshots {title, reasoning, at?} take one (write; applied at once)
 *   DELETE /api/snapshots/:slug                  delete one (settings: the owner; web only)
 *
 * MCP: `list_snapshots`, `create_snapshot` (same results; no delete tool).
 *
 * Main-only (app.ts MAIN_ONLY, mcp-tools MAIN_ONLY_TOOLS): they take `at` or the
 * slug explicitly. Viewing a snapshot is `X-Rootline-Branch: snap/<slug>` (or
 * the MCP `branch` argument), which opens a read-only context (branch pool).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BranchError, createSnapshot, deleteSnapshot, listSnapshots, SNAPSHOT_SLUG_PATTERN, type SnapshotInfo, type SnapshotProvenance } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentity, actingPrincipal, actingUsername } from '../auth/acting.js';
import { envelopeFromHeaders, validateProvenanceEnvelope } from '../provenance/validate.js';
import { refProvenance } from '../auth/direct-write-policy.js';
import { branchProblem, branchProblemDetails } from './branches.js';

const mainRoot = (ctx: ServerContext) => ctx.main?.root ?? ctx.dataRepoRoot;

/** Who made it, for `created_by`: the token name for an agent, else the username, else `owner` (local). */
function principalName(): string {
  const p = actingPrincipal();
  if (p?.kind === 'token') return p.tokenName;
  return actingUsername() ?? 'owner';
}

export async function executeListSnapshots(ctx: ServerContext): Promise<{ snapshots: (SnapshotInfo & { open: boolean })[] }> {
  const list = await listSnapshots(mainRoot(ctx));
  return { snapshots: list.map((s) => ({ ...s, open: ctx.branches?.isOpen(s.name) ?? false })) };
}

function snapshotFail(err: unknown, requestId: string): ProblemDetails {
  if (err instanceof BranchError) return branchProblemDetails(err, requestId, 'Snapshot not taken');
  throw err;
}

/**
 * Review 29.2 — provenance of an HTTP create, as other routes read it: the
 * `x-ai-*` headers name an agent (validated, 400 when incomplete); none, or
 * the web app's `x-ai-model: human-ui`, is the human — for a person: a token's
 * call is the token's own provenance (Story 35.3, `refProvenance`).
 */
export function snapshotProvenanceFromHeaders(headers: Record<string, string | string[] | undefined>, requestId: string): SnapshotProvenance | ProblemDetails {
  const model = headers['x-ai-model'];
  if (model === undefined || model === '' || model === 'human-ui') return refProvenance(actingPrincipal(), { kind: 'human' });
  const raw = envelopeFromHeaders(headers, requestId);
  if (isProblemDetails(raw)) return raw;
  const env = validateProvenanceEnvelope(raw, requestId);
  if (isProblemDetails(env)) return env;
  return { kind: 'agent', model: env.model, version: env.version, prompt_template_id: env.prompt_template_id };
}

/** Shared by the route and the MCP tool. */
export async function executeCreateSnapshot(
  ctx: ServerContext,
  requestId: string,
  args: Record<string, unknown>,
  provenance: SnapshotProvenance,
): Promise<(SnapshotInfo & { status: 'created' | 'exists' }) | ProblemDetails> {
  const extra = Object.keys(args).find((k) => !['title', 'reasoning', 'at'].includes(k));
  if (extra) return validationProblem(requestId, `snapshots: unexpected property '${extra}' (allowed: title, reasoning, at)`);
  if (typeof args.title !== 'string') return validationProblem(requestId, 'snapshots: title must be text');
  if (typeof args.reasoning !== 'string') return validationProblem(requestId, 'snapshots: say why you take this snapshot (reasoning)');
  if (args.at !== undefined && (typeof args.at !== 'string' || !args.at.trim())) return validationProblem(requestId, 'snapshots: at must be main, a branch name or a commit');
  try {
    const identity = actingIdentity(ctx);
    return await createSnapshot(mainRoot(ctx), {
      title: args.title,
      reasoning: args.reasoning,
      ...(typeof args.at === 'string' ? { at: args.at.trim() } : {}),
      by: principalName(),
      provenance,
      ...(identity ? { identity } : {}),
    });
  } catch (err) {
    return snapshotFail(err, requestId);
  }
}

export function registerSnapshotRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/snapshots', async () => executeListSnapshots(ctx));

  app.post('/api/snapshots', async (request: FastifyRequest, reply: FastifyReply) => {
    const b = request.body as Record<string, unknown> | null;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendProblem(reply, validationProblem(request.requestId, 'snapshots: body must be an object'));
    const provenance = snapshotProvenanceFromHeaders(request.headers as Record<string, string | string[] | undefined>, request.requestId);
    if (isProblemDetails(provenance)) return sendProblem(reply, provenance);
    const result = await executeCreateSnapshot(ctx, request.requestId, b, provenance);
    if (isProblemDetails(result)) return sendProblem(reply, result);
    if (result.status === 'created') request.log.info({ msg: 'snapshot_created' }, 'snapshot_created');
    return reply.code(result.status === 'created' ? 201 : 200).send(result);
  });

  app.delete('/api/snapshots/:slug', async (request, reply) => {
    const slug = (request.params as { slug?: string }).slug ?? '';
    if (!SNAPSHOT_SLUG_PATTERN.test(slug)) return sendProblem(reply, validationProblem(request.requestId, 'snapshots: not a snapshot name'));
    try {
      const res = await deleteSnapshot(mainRoot(ctx), slug, {
        settled: async (name) => {
          if (ctx.branches) await ctx.branches.settled(name);
        },
        forget: async (name) => {
          if (ctx.branches) await ctx.branches.forget(name);
        },
      });
      request.log.info({ msg: 'snapshot_deleted' }, 'snapshot_deleted');
      return res;
    } catch (err) {
      if (err instanceof BranchError) return branchProblem(request, reply, err, 'Snapshot not deleted');
      throw err;
    }
  });
}
