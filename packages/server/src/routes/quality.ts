/**
 * Epic 23 — tree quality and repository statistics over HTTP (read-only,
 * except creating to-dos from issues).
 *
 *   GET  /api/quality?home=P-…                       summary: score, areas, checks
 *   GET  /api/quality/issues?check=…&home=&lineage=  people hit by one check
 *   GET  /api/quality/people?home=&lineage=&rag=&q=  everyone's record score
 *   GET  /api/quality/person/:id?home=               one person's score + issues
 *   POST /api/quality/scores {ids, home}             scores for many ids
 *   GET  /api/stats?home=                            repository statistics
 *   POST /api/quality/todos {check, person_ids, home} to-dos from issues (as you)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { isProblemDetails, notFoundProblem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { CHECK_BY_ID } from '../quality/checks.js';
import type { Lineage } from '../quality/engine.js';
import {
  createTodosFromIssues,
  peopleScores,
  personQuality,
  qualityIssues,
  qualitySummary,
  repositoryStats,
  scoresFor,
} from '../quality/service.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const LINEAGES: Lineage[] = ['home', 'ancestor', 'close', 'other'];
const RAGS = ['red', 'amber', 'green'] as const;
export const QUALITY_TODOS_MAX = 200;

type Q = Record<string, string | undefined>;

function homeOf(q: Q): string | null | undefined | false {
  if (q.home === undefined || q.home === '') return undefined;
  return PERSON_ID.test(q.home) ? q.home : false;
}
function listOf<T extends string>(raw: string | undefined, allowed: readonly T[]): T[] | null | undefined {
  if (!raw) return undefined;
  const xs = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return xs.every((x) => (allowed as readonly string[]).includes(x)) ? (xs as T[]) : null;
}
function intOf(raw: string | undefined, min: number, max: number): number | null | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function registerQualityRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/quality', async (request: FastifyRequest<{ Querystring: Q }>, reply: FastifyReply) => {
    const home = homeOf(request.query);
    if (home === false) return sendProblem(reply, validationProblem(request.requestId, 'quality: home must be a person id'));
    return qualitySummary(ctx, home);
  });

  app.get('/api/quality/issues', async (request: FastifyRequest<{ Querystring: Q }>, reply: FastifyReply) => {
    const q = request.query;
    const home = homeOf(q);
    const lineage = listOf(q.lineage, LINEAGES);
    const limit = intOf(q.limit, 1, 500);
    const offset = intOf(q.offset, 0, 1_000_000);
    if (home === false || lineage === null || limit === null || offset === null || !q.check) {
      return sendProblem(reply, validationProblem(request.requestId, 'quality/issues: check is required; home, lineage, limit, offset must be valid'));
    }
    const res = await qualityIssues(ctx, {
      check: q.check,
      home,
      ...(lineage ? { lineage } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
    if (!res) return sendProblem(reply, notFoundProblem(request.requestId, `quality/issues: unknown check ${q.check}`));
    return res;
  });

  app.get('/api/quality/people', async (request: FastifyRequest<{ Querystring: Q }>, reply: FastifyReply) => {
    const q = request.query;
    const home = homeOf(q);
    const lineage = listOf(q.lineage, LINEAGES);
    const rag = listOf(q.rag, RAGS);
    const limit = intOf(q.limit, 1, 500);
    const offset = intOf(q.offset, 0, 1_000_000);
    if (home === false || lineage === null || rag === null || limit === null || offset === null || (q.sort && !['score', 'name'].includes(q.sort))) {
      return sendProblem(reply, validationProblem(request.requestId, 'quality/people: invalid filter'));
    }
    return peopleScores(ctx, {
      home,
      ...(lineage ? { lineage } : {}),
      ...(rag ? { rag } : {}),
      ...(q.q ? { q: q.q.slice(0, 100) } : {}),
      ...(q.sort ? { sort: q.sort as 'score' | 'name' } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
  });

  app.get('/api/quality/person/:id', async (request: FastifyRequest<{ Params: { id: string }; Querystring: Q }>, reply: FastifyReply) => {
    const home = homeOf(request.query);
    if (!PERSON_ID.test(request.params.id) || home === false) {
      return sendProblem(reply, validationProblem(request.requestId, 'quality/person: id and home must be person ids'));
    }
    const res = await personQuality(ctx, request.params.id, home);
    if (!res) return sendProblem(reply, notFoundProblem(request.requestId, `quality/person: no person ${request.params.id}`));
    return res;
  });

  app.post('/api/quality/scores', async (request: FastifyRequest, reply: FastifyReply) => {
    const b = (request.body ?? {}) as { ids?: unknown; home?: unknown };
    if (!Array.isArray(b.ids) || b.ids.length > 2000 || !b.ids.every((x) => typeof x === 'string' && PERSON_ID.test(x)) || (b.home !== undefined && (typeof b.home !== 'string' || !PERSON_ID.test(b.home)))) {
      return sendProblem(reply, validationProblem(request.requestId, 'quality/scores: ids must be up to 2000 person ids'));
    }
    return { scores: await scoresFor(ctx, b.ids as string[], b.home as string | undefined) };
  });

  app.get('/api/stats', async (request: FastifyRequest<{ Querystring: Q }>, reply: FastifyReply) => {
    const home = homeOf(request.query);
    if (home === false) return sendProblem(reply, validationProblem(request.requestId, 'stats: home must be a person id'));
    return repositoryStats(ctx, home);
  });

  app.post('/api/quality/todos', async (request: FastifyRequest, reply: FastifyReply) => {
    const b = (request.body ?? {}) as { check?: unknown; person_ids?: unknown; home?: unknown };
    if (
      typeof b.check !== 'string' ||
      !CHECK_BY_ID.has(b.check) ||
      !Array.isArray(b.person_ids) ||
      b.person_ids.length === 0 ||
      b.person_ids.length > QUALITY_TODOS_MAX ||
      !b.person_ids.every((x) => typeof x === 'string' && PERSON_ID.test(x)) ||
      (b.home !== undefined && (typeof b.home !== 'string' || !PERSON_ID.test(b.home)))
    ) {
      return sendProblem(
        reply,
        validationProblem(request.requestId, `quality/todos: check must be a known check and person_ids 1–${QUALITY_TODOS_MAX} person ids`),
      );
    }
    const res = await createTodosFromIssues(
      ctx,
      request.requestId,
      { check: b.check, person_ids: b.person_ids as string[], home: b.home as string | undefined },
      actingHumanProvenance(),
    );
    if (!res) return sendProblem(reply, notFoundProblem(request.requestId, 'quality/todos: unknown check'));
    if (isProblemDetails(res)) return sendProblem(reply, res);
    reply.code(201);
    return res;
  });
}
