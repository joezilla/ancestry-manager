import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listTodos } from '@ancestry-manager/core';
import { makeHarness, PROV, type Harness } from './test-harness.js';

/** Story 22.1 — research to-dos over MCP: written directly, with provenance. */
describe('Story 22.1 — to-dos', () => {
  let h: Harness;
  let pid: string;
  beforeEach(async () => {
    h = await makeHarness();
    const p = await h.call('create_person', { display_name: 'Haußmann, Bernhard Theodor', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: p.body.request_id, human_reasoning: 'setup' });
    pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
  });
  afterEach(async () => {
    await h.close();
  });

  it('add_todo writes directly (no staging) and records the agent', async () => {
    const r = await h.call('add_todo', {
      subject: pid,
      title: 'Birth has no source',
      kind: 'unsourced',
      priority: 'high',
      details: 'Born 18 Oct 1817 is only from the Ancestry tree.\n\nCheck Pasewalk baptisms.',
      refs: [`${pid}#CO-01KS0000000000000000000001`],
      _provenance: PROV,
    });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    const todo = (r.body as { todo: Record<string, unknown> }).todo;
    expect(todo).toMatchObject({ subject: pid, kind: 'unsourced', priority: 'high', status: 'open', created_by: { kind: 'agent', model: PROV.model } });
    expect(String(todo.id)).toMatch(/^TD-/);
    // Not staged: nothing in the review queue.
    expect(((await h.call('list_staged_writes', { status: 'proposed' })).body.rows as unknown[]).length).toBe(0);
    // Details are the markdown body, readable with get_entity.
    const e = (await h.call('get_entity', { id: todo.id })).body as { body?: string };
    expect(JSON.stringify(e)).toContain('Check Pasewalk baptisms.');
  });

  it('list_todos: open ones by default, per subject, highest priority first', async () => {
    await h.call('add_todo', { subject: pid, title: 'Second spouse dates conflict', kind: 'inconsistent', _provenance: PROV });
    await h.call('add_todo', { subject: pid, title: 'Birth has no source', kind: 'unsourced', priority: 'high', _provenance: PROV });
    const list = await h.call('list_todos', { subject: pid });
    const rows = list.body.rows as Array<{ title: string; subject_name: string }>;
    expect(rows.map((r) => r.title)).toEqual(['Birth has no source', 'Second spouse dates conflict']);
    expect(rows[0]!.subject_name).toBe('Haußmann, Bernhard Theodor');
  });

  it('update_todo closes with a resolution and can reopen', async () => {
    const r = await h.call('add_todo', { subject: pid, title: 'Statute page not on the 1857 fact', kind: 'missing', _provenance: PROV });
    const id = (r.body as { todo: { id: string } }).todo.id;
    const done = await h.call('update_todo', { id, status: 'done', resolution: 'Linked AT-… to CO-…', _provenance: PROV });
    expect(done.ok, JSON.stringify(done.body)).toBe(true);
    expect((done.body as { todo: Record<string, unknown> }).todo).toMatchObject({ status: 'done', resolution: 'Linked AT-… to CO-…' });
    expect((done.body as { todo: Record<string, unknown> }).todo.resolved_at).toBeTruthy();
    expect(listTodos(h.ctx.index, { subject_id: pid, status: ['open'] }).total).toBe(0);

    const reopened = await h.call('update_todo', { id, status: 'open', _provenance: PROV });
    expect((reopened.body as { todo: Record<string, unknown> }).todo.resolved_at).toBeUndefined();
  });

  it('refuses unknown subjects, bad kinds, missing provenance and empty updates', async () => {
    expect((await h.call('add_todo', { subject: 'P-01KS0000000000000000000000', title: 'x', kind: 'missing', _provenance: PROV })).body.status).toBe(404);
    expect((await h.call('add_todo', { subject: pid, title: 'x', kind: 'nonsense', _provenance: PROV })).ok).toBe(false);
    expect((await h.call('add_todo', { subject: pid, title: 'x', kind: 'missing' })).ok).toBe(false);
    const r = await h.call('add_todo', { subject: pid, title: 'x', kind: 'missing', _provenance: PROV });
    const id = (r.body as { todo: { id: string } }).todo.id;
    expect(String((await h.call('update_todo', { id, _provenance: PROV })).body.detail)).toMatch(/nothing to change/);
  });

  it('a retry with the same _request_id does not create a second to-do', async () => {
    const rid = '01KS0000000000000000000TD1';
    await h.call('add_todo', { subject: pid, title: 'x', kind: 'missing', _provenance: PROV, _request_id: rid });
    await h.call('add_todo', { subject: pid, title: 'x', kind: 'missing', _provenance: PROV, _request_id: rid });
    expect(listTodos(h.ctx.index, { subject_id: pid }).total).toBe(1);
  });
});
