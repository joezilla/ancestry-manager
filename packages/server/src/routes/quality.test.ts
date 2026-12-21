import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { listTodos } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { disposeQuality } from '../quality/compute.js';
import { disposeStats } from '../quality/stats.js';

/** Epic 23 — tree quality over HTTP and MCP. */
describe('Epic 23 — tree quality', () => {
  let h: Harness;
  let app: FastifyInstance;
  let pid: string;

  const approve = async (r: { body: Record<string, unknown> }) =>
    h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'test' });
  const get = async (url: string) => {
    const r = await app.inject({ method: 'GET', url });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };

  beforeEach(async () => {
    h = await makeHarness();
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    await approve(await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV }));
    pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
  });
  afterEach(async () => {
    disposeQuality(h.ctx);
    disposeStats(h.ctx);
    await app.close();
    await h.close();
  });

  it('summary: score, areas and checks ranked by impact', async () => {
    const r = await get(`/api/quality?home=${pid}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ home: { id: pid }, people_total: 1 });
    expect(typeof r.body.score).toBe('number');
    expect(['red', 'amber', 'green']).toContain(r.body.rag);
    const checks = r.body.checks as Array<{ id: string; people: number; by_lineage: { ancestor: number } }>;
    expect(checks.find((c) => c.id === 'no-birth')).toMatchObject({ people: 1, by_lineage: { ancestor: 1 } });
    expect(Object.keys(r.body.areas as object).sort()).toEqual(['duplicates', 'evidence', 'inconsistent', 'missing']);
  });

  it('person: record score, issues with their tab, and rank; recomputed after a write', async () => {
    const before = await get(`/api/quality/person/${pid}`);
    expect(before.body).toMatchObject({ id: pid, rank: 1, of: 1 });
    const issues = before.body.issues as Array<{ check: string; tab: string }>;
    expect(issues.find((i) => i.check === 'no-birth')).toMatchObject({ tab: 'facts' });

    const c = await h.call('create_conclusion', { target_entity: pid, fact: 'birth', value: { date: '10 May 1850' }, surety: 'medium', _provenance: PROV });
    expect(c.ok, JSON.stringify(c.body)).toBe(true);
    const a = await approve(c);
    expect(a.ok, JSON.stringify(a.body)).toBe(true);
    const after = await get(`/api/quality/person/${pid}`);
    const checks = (after.body.issues as Array<{ check: string }>).map((i) => i.check);
    expect(checks).not.toContain('no-birth');
    expect(checks).toContain('unsourced-fact');
  });

  it('issues for one check, and to-dos from them (skipping people who already have one)', async () => {
    const issues = await get(`/api/quality/issues?check=no-birth&home=${pid}`);
    expect(issues.body).toMatchObject({ total: 1, check: { id: 'no-birth', title: 'No birth record' } });
    expect((issues.body.rows as Array<Record<string, unknown>>)[0]).toMatchObject({ person_id: pid, lineage: 'home', has_open_todo: false });

    const post = async () =>
      app.inject({ method: 'POST', url: '/api/quality/todos', payload: { check: 'no-birth', person_ids: [pid], home: pid } });
    const first = await post();
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ created: [{ person_id: pid }], skipped: [] });
    const todo = listTodos(h.ctx.index, { subject_id: pid, check: 'no-birth' }).rows[0]!;
    expect(todo).toMatchObject({ title: 'No birth record: No birth or baptism recorded', kind: 'missing', priority: 'high', check_id: 'no-birth' });

    expect((await post()).json()).toMatchObject({ created: [], skipped: [{ person_id: pid, reason: expect.stringMatching(/already/) }] });
    const again = await get(`/api/quality/issues?check=no-birth&home=${pid}`);
    expect((again.body.rows as Array<Record<string, unknown>>)[0]).toMatchObject({ has_open_todo: true, open_todos: 1 });
  });

  it('people list and bulk scores', async () => {
    const people = await get(`/api/quality/people?home=${pid}&rag=red,amber,green`);
    expect(people.body).toMatchObject({ total: 1, rows: [{ id: pid, lineage: 'home' }] });
    const s = await app.inject({ method: 'POST', url: '/api/quality/scores', payload: { ids: [pid] } });
    expect(Object.keys((s.json() as { scores: object }).scores)).toEqual([pid]);
  });

  it('statistics: contents, shape, activity and storage', async () => {
    const r = await get(`/api/stats?home=${pid}`);
    expect(r.status).toBe(200);
    expect(r.body.contents).toMatchObject({ people: 1 });
    expect((r.body.activity as { weeks: unknown[]; total_commits: number }).weeks).toHaveLength(52);
    expect((r.body.activity as { total_commits: number }).total_commits).toBeGreaterThan(0);
    expect((r.body.storage as { files: number }).files).toBeGreaterThan(0);
    expect((r.body.shape as { generations: unknown[] }).generations.length).toBeGreaterThan(0);
  });

  it('rejects bad input', async () => {
    expect((await get('/api/quality?home=nope')).status).toBe(400);
    expect((await get('/api/quality/issues?check=nonsense')).status).toBe(404);
    const bad = await app.inject({ method: 'POST', url: '/api/quality/todos', payload: { check: 'no-birth', person_ids: [] } });
    expect(bad.statusCode).toBe(400);
  });

  it('MCP get_tree_quality: summary, one check, one person, with stats', async () => {
    const s = await h.call('get_tree_quality', { home: pid });
    expect(s.ok).toBe(true);
    expect(s.body).toHaveProperty('checks');
    const c = await h.call('get_tree_quality', { check: 'no-birth', home: pid });
    expect(c.body).toMatchObject({ total: 1 });
    const p = await h.call('get_tree_quality', { person_id: pid });
    expect(p.body).toMatchObject({ id: pid });
    const st = await h.call('get_tree_quality', { include_stats: true });
    expect(st.body).toHaveProperty('stats.contents.people', 1);
    expect((await h.call('get_tree_quality', { bogus: 1 })).ok).toBe(false);
  });

  it('MCP add_todo accepts the check it resolves', async () => {
    const r = await h.call('add_todo', { subject: pid, title: 'No birth record', kind: 'missing', check: 'no-birth', _provenance: PROV });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect(listTodos(h.ctx.index, { check: 'no-birth' }).total).toBe(1);
  });
});
