/**
 * Epic 23 — MCP read tool `get_tree_quality`.
 *   {}                    → tree summary: score, areas, checks by impact
 *   { check }             → people hit by that check (your line first)
 *   { person_id }         → one person's record score and issues
 *   { include_stats }     → plus repository statistics
 */
import type { ServerContext } from '../context.js';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import { CHECKS } from './checks.js';
import type { Lineage } from './engine.js';
import { personQuality, qualityIssues, qualitySummary, repositoryStats } from './service.js';

const PERSON_ID = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;

export const QUALITY_TOOL_DEF = {
  name: 'get_tree_quality',
  description:
    "How solid the tree is, weighted toward the home person's own line (direct ancestors count most). " +
    'No arguments: the overall score (0–100, red/amber/green), four areas (missing data, inconsistencies, evidence gaps, duplicates) and every check ranked by impact. ' +
    'With check: the people it affects, ancestors first, each with details and refs. With person_id: that person\'s record score and issues. ' +
    'Use it to choose what to work on; flag what you cannot fix now with add_todo (pass check so it shows as handled).',
  inputSchema: {
    type: 'object',
    properties: {
      check: { type: 'string', enum: CHECKS.map((c) => c.id) },
      person_id: { type: 'string', pattern: PERSON_ID.source },
      home: { type: 'string', pattern: PERSON_ID.source, description: "Whose line to weight (default: the archive's first person)." },
      lineage: { type: 'array', items: { type: 'string', enum: ['ancestor', 'close', 'other'] }, description: 'With check: only these people.' },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'With check: rows to return (default 50).' },
      offset: { type: 'integer', minimum: 0 },
      include_stats: { type: 'boolean', description: 'Also return repository statistics (contents, tree shape, activity, storage).' },
    },
    additionalProperties: false,
  },
} as const;

export async function executeQualityTool(ctx: ServerContext, requestId: string, args: Record<string, unknown>): Promise<unknown | ProblemDetails> {
  for (const k of Object.keys(args)) {
    if (!['check', 'person_id', 'home', 'lineage', 'limit', 'offset', 'include_stats', '_request_id'].includes(k)) {
      return validationProblem(requestId, `get_tree_quality: unexpected property '${k}'`);
    }
  }
  const home = args.home;
  if (home !== undefined && (typeof home !== 'string' || !PERSON_ID.test(home))) return validationProblem(requestId, 'get_tree_quality: home must be a person id');
  if (args.person_id !== undefined) {
    if (typeof args.person_id !== 'string' || !PERSON_ID.test(args.person_id)) return validationProblem(requestId, 'get_tree_quality: person_id must be a person id');
    const p = await personQuality(ctx, args.person_id, home as string | undefined);
    return p ?? validationProblem(requestId, `get_tree_quality: no person ${args.person_id}`);
  }
  let out: Record<string, unknown>;
  if (args.check !== undefined) {
    const lineage = Array.isArray(args.lineage) ? (args.lineage as Lineage[]) : undefined;
    const limit = typeof args.limit === 'number' ? Math.min(Math.max(Math.trunc(args.limit), 1), 200) : 50;
    const offset = typeof args.offset === 'number' ? Math.max(Math.trunc(args.offset), 0) : 0;
    const res = await qualityIssues(ctx, { check: String(args.check), home: home as string | undefined, ...(lineage ? { lineage } : {}), limit, offset });
    if (!res) return validationProblem(requestId, `get_tree_quality: unknown check ${String(args.check)}`);
    out = res;
  } else {
    out = await qualitySummary(ctx, home as string | undefined);
  }
  if (args.include_stats === true) out = { ...out, stats: await repositoryStats(ctx, home as string | undefined) };
  return out;
}
