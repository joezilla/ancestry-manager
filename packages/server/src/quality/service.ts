/**
 * Stories 23.2–23.6 — what the quality page, the person page and the MCP tool
 * ask for, built from the cached analysis (compute.ts).
 */
import { countByType, listTodos, openTodoIndex, type Provenance } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { executeCreateTodo, TODO_REF } from '../operations/todos.js';
import { isProblemDetails, type ProblemDetails } from '../problem-details.js';
import { AREA_LABEL, CHECK_BY_ID, CHECKS, type Area } from './checks.js';
import { getQuality } from './compute.js';
import { LINEAGE_WEIGHT, type Issue, type Lineage, type PersonScore } from './engine.js';
import { getActivity, getStorage } from './stats.js';

export async function qualitySummary(ctx: ServerContext, home?: string | null) {
  const { result, computedAt } = await getQuality(ctx, home);
  return {
    computed_at: computedAt,
    home: result.home,
    score: result.score,
    rag: result.rag,
    areas: Object.fromEntries(
      (Object.keys(result.areas) as Area[]).map((a) => [a, { ...result.areas[a], label: AREA_LABEL[a] }]),
    ),
    rag_counts: result.rag_counts,
    people_total: result.people_total,
    checks: result.checks,
    duplicate_pairs: result.duplicate_pairs,
  };
}

interface IssueRowArgs {
  check: string;
  home?: string | null | undefined;
  lineage?: Lineage[];
  limit?: number;
  offset?: number;
}

/** People hit by one check, most important (lineage) and weakest first. */
export async function qualityIssues(ctx: ServerContext, args: IssueRowArgs) {
  const def = CHECK_BY_ID.get(args.check);
  if (!def) return null;
  const { result, base } = await getQuality(ctx, args.home);
  const todos = openTodoIndex(ctx.index);
  const lineageOk = (l: Lineage) => !args.lineage?.length || args.lineage.includes(l) || (l === 'home' && args.lineage.includes('ancestor'));
  let rows = [...result.persons.values()]
    .filter((p) => lineageOk(p.lineage))
    .map((p) => ({ p, issues: p.issues.filter((i) => i.check === args.check) }))
    .filter((x) => x.issues.length > 0);
  // A duplicate pair appears once.
  if (args.check === 'possible-duplicate') {
    const seen = new Set<string>();
    rows = rows.filter(({ p, issues }) => {
      const other = issues[0]!.other_id!;
      const key = [p.id, other].sort().join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  rows.sort(
    (a, b) =>
      LINEAGE_WEIGHT[b.p.lineage] - LINEAGE_WEIGHT[a.p.lineage] ||
      (a.p.generation ?? 99) - (b.p.generation ?? 99) ||
      a.p.score - b.p.score ||
      a.p.name.localeCompare(b.p.name),
  );
  const limit = Math.min(Math.max(args.limit ?? 100, 1), 500);
  const offset = Math.max(args.offset ?? 0, 0);
  const birthYear = (id: string) => base.people.get(id)?.birth?.year ?? null;
  return {
    check: { ...def, area_label: AREA_LABEL[def.area] },
    total: rows.length,
    rows: rows.slice(offset, offset + limit).map(({ p, issues }) => ({
      person_id: p.id,
      name: p.name,
      birth_year: birthYear(p.id),
      lineage: p.lineage,
      ...(p.generation !== undefined ? { generation: p.generation } : {}),
      score: p.score,
      rag: p.rag,
      issues: issues.map((i) => ({ detail: i.detail, refs: i.refs, ...(i.other_id ? { other_id: i.other_id } : {}) })),
      ...(issues[0]?.other_id
        ? { other: { id: issues[0].other_id, name: result.persons.get(issues[0].other_id)?.name ?? issues[0].other_id, birth_year: birthYear(issues[0].other_id) } }
        : {}),
      has_open_todo: todos.get(p.id)?.checks.has(args.check) ?? false,
      open_todos: todos.get(p.id)?.count ?? 0,
    })),
  };
}

function describeIssues(issues: Issue[]) {
  return issues.map((i) => {
    const def = CHECK_BY_ID.get(i.check)!;
    return {
      check: i.check,
      title: def.title,
      area: def.area,
      tab: def.tab,
      hint: def.hint,
      detail: i.detail,
      refs: i.refs,
      ...(i.other_id ? { other_id: i.other_id } : {}),
    };
  });
}

/** One person's record score, issues and rank. */
export async function personQuality(ctx: ServerContext, id: string, home?: string | null) {
  const { result } = await getQuality(ctx, home);
  const p = result.persons.get(id);
  if (!p) return null;
  const todos = openTodoIndex(ctx.index).get(id);
  return {
    id: p.id,
    name: p.name,
    score: p.score,
    rag: p.rag,
    lineage: p.lineage,
    ...(p.generation !== undefined ? { generation: p.generation } : {}),
    areas: p.areas,
    issues: describeIssues(p.issues),
    rank: result.ranked.indexOf(id) + 1,
    of: result.ranked.length,
    open_todos: todos?.count ?? 0,
    open_todo_checks: [...(todos?.checks ?? [])],
  };
}

export interface PeopleArgs {
  home?: string | null | undefined;
  lineage?: Lineage[];
  rag?: Array<'red' | 'amber' | 'green'>;
  q?: string;
  sort?: 'score' | 'name';
  limit?: number;
  offset?: number;
}

/** Everyone with their score, weakest first (or by name). */
export async function peopleScores(ctx: ServerContext, args: PeopleArgs) {
  const { result } = await getQuality(ctx, args.home);
  const todos = openTodoIndex(ctx.index);
  const q = args.q?.trim().toLowerCase();
  let list: PersonScore[] = result.ranked.map((id) => result.persons.get(id)!);
  if (args.lineage?.length) list = list.filter((p) => args.lineage!.includes(p.lineage) || (p.lineage === 'home' && args.lineage!.includes('ancestor')));
  if (args.rag?.length) list = list.filter((p) => args.rag!.includes(p.rag));
  if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
  if (args.sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  const limit = Math.min(Math.max(args.limit ?? 100, 1), 500);
  const offset = Math.max(args.offset ?? 0, 0);
  return {
    total: list.length,
    rows: list.slice(offset, offset + limit).map((p) => ({
      id: p.id,
      name: p.name,
      lineage: p.lineage,
      ...(p.generation !== undefined ? { generation: p.generation } : {}),
      score: p.score,
      rag: p.rag,
      areas: p.areas,
      issues: p.issues.length,
      top_issue: p.issues.length ? CHECK_BY_ID.get(p.issues[0]!.check)!.title : null,
      open_todos: todos.get(p.id)?.count ?? 0,
    })),
  };
}

/** Scores for a list of ids (people list column, tree cards). */
export async function scoresFor(ctx: ServerContext, ids: string[], home?: string | null) {
  const { result } = await getQuality(ctx, home);
  const out: Record<string, { score: number; rag: string }> = {};
  for (const id of ids) {
    const p = result.persons.get(id);
    if (p) out[id] = { score: p.score, rag: p.rag };
  }
  return out;
}

export async function repositoryStats(ctx: ServerContext, home?: string | null) {
  const { result, base, computedAt, sourceStats } = await getQuality(ctx, home);
  const [activity, storage] = await Promise.all([getActivity(ctx), getStorage(ctx)]);
  const byType = countByType(ctx.index);
  const open = listTodos(ctx.index, { status: ['open'], limit: 1 }).total;
  const closed = listTodos(ctx.index, { status: ['done', 'wontfix'], limit: 1 }).total;
  const c = base.counts;
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
  return {
    computed_at: computedAt,
    contents: {
      people: byType.person,
      sources: byType.source,
      places: byType.place,
      artifacts: byType.artifact,
      events: byType.event,
      attachments: byType.attachment,
      facts: c.facts,
      relations: c.relations,
      evidence: sourceStats.evidence,
      todos_open: open,
      todos_closed: closed,
      coverage: {
        vital_facts_sourced: { n: c.vitalSourced, of: c.vitalFacts, pct: pct(c.vitalSourced, c.vitalFacts) },
        people_with_photo: { n: c.withPhoto, of: base.people.size, pct: pct(c.withPhoto, base.people.size) },
        places_linked: { n: c.placesLinked, of: c.placesLinked + c.placesText, pct: pct(c.placesLinked, c.placesLinked + c.placesText) },
        sources_with_scans: { n: sourceStats.sources_with_scans, of: sourceStats.sources, pct: pct(sourceStats.sources_with_scans, sourceStats.sources) },
      },
    },
    shape: { ...result.shape, home: result.home },
    activity,
    storage,
  };
}

/** Story 23.4 — turn one check's issues into to-dos, skipping people who already have one open for it. */
export async function createTodosFromIssues(
  ctx: ServerContext,
  requestId: string,
  args: { check: string; person_ids: string[]; home?: string | null | undefined },
  by: Provenance,
): Promise<{ created: Array<{ person_id: string; todo_id: string }>; skipped: Array<{ person_id: string; reason: string }> } | ProblemDetails | null> {
  const def = CHECK_BY_ID.get(args.check);
  if (!def) return null;
  const { result } = await getQuality(ctx, args.home);
  const todos = openTodoIndex(ctx.index);
  const created: Array<{ person_id: string; todo_id: string }> = [];
  const skipped: Array<{ person_id: string; reason: string }> = [];
  // Story 35.5 review: the same ref rule as add_todo (artifacts AR- or A-).
  const REF = TODO_REF;
  for (const [n, pid] of [...new Set(args.person_ids)].entries()) {
    const p = result.persons.get(pid);
    const issues = p?.issues.filter((i) => i.check === args.check) ?? [];
    if (!p || issues.length === 0) {
      skipped.push({ person_id: pid, reason: 'no such issue' });
      continue;
    }
    if (todos.get(pid)?.checks.has(args.check)) {
      skipped.push({ person_id: pid, reason: 'already has an open to-do for this' });
      continue;
    }
    const title = (issues.length === 1 ? `${def.title}: ${issues[0]!.detail}` : `${def.title} (${issues.length})`).slice(0, 200);
    const details = `${issues.map((i) => `- ${i.detail}`).join('\n')}\n\n${def.hint}`;
    const refs = [...new Set(issues.flatMap((i) => i.refs))].filter((r) => REF.test(r)).slice(0, 50);
    const res = await executeCreateTodo(
      ctx,
      `${requestId}-${n}`.slice(0, 64),
      {
        subject: pid,
        title,
        kind: def.todoKind,
        priority: p.lineage === 'home' || p.lineage === 'ancestor' ? 'high' : 'normal',
        details,
        ...(refs.length ? { refs } : {}),
        check: args.check,
      },
      by,
    );
    if (isProblemDetails(res)) {
      if (created.length === 0) return res;
      skipped.push({ person_id: pid, reason: res.detail ?? 'failed' });
      continue;
    }
    created.push({ person_id: pid, todo_id: res.todo.id });
  }
  return { created, skipped };
}

export const QUALITY_CHECK_IDS = CHECKS.map((c) => c.id);
