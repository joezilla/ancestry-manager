import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newPersonId, type ChangedEvent, type StagedWriteEvent } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { buildDefaultRegistry } from './operations/index.js';
import { makeHarness, PROV, type Harness } from './mcp-tools/test-harness.js';

/**
 * Story 21.2 — every committed write publishes one `changed` event: MCP
 * proposals, approvals, bulk approvals, direct HTTP writes.
 */
describe('Story 21.2 — changed events', () => {
  let h: Harness;
  let app: FastifyInstance;
  let events: StagedWriteEvent[];
  let off: () => void;

  beforeEach(async () => {
    h = await makeHarness();
    // buildApp attaches the live-event publisher for this ctx.
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    events = [];
    off = h.ctx.eventHub.subscribe((e) => events.push(e));
  });
  afterEach(async () => {
    off();
    await app.close();
    await h.close();
  });

  const changed = () => events.filter((e): e is ChangedEvent => e.type === 'changed');

  async function approvedPerson(name: string): Promise<string> {
    const staged = await h.call('create_person', { display_name: name, _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'setup' });
    const q = await h.call('query', { type: 'person' });
    return (q.body.rows as Array<{ id: string }>)[0]!.id;
  }

  it('an MCP proposal publishes a staging change from the agent', async () => {
    await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV });
    const [e] = changed();
    expect(e).toMatchObject({
      operation: 'staged',
      actor: { kind: 'agent', label: PROV.model },
      entities: [],
      staged: [{ status: 'proposed', operation: 'create_person' }],
    });
  });

  it('approving publishes the entity it wrote', async () => {
    const staged = await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV });
    events.length = 0;
    await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
    const all = changed();
    expect(all).toHaveLength(1);
    expect(all[0]!.actor.kind).toBe('human');
    expect(all[0]!.entities).toEqual([expect.objectContaining({ type: 'person', op: 'upsert' })]);
    expect(all[0]!.staged).toEqual([expect.objectContaining({ request_id: staged.body.request_id, status: 'approved' })]);
  });

  it('a bulk approval publishes the people its writes touched', async () => {
    const pid = await approvedPerson('Walsh, Patrick');
    await h.call('create_note', { target_id: pid, body: 'one', _provenance: PROV, _batch_id: 'b' });
    await h.call('create_note', { target_id: pid, body: 'two', _provenance: PROV, _batch_id: 'b' });
    events.length = 0;
    await h.call('bulk_approve_staged_writes', { batch_id: 'b', human_reasoning: 'ok' });
    const touched = changed().flatMap((e) => e.entities.map((x) => x.id));
    expect(touched).toContain(pid);
    expect(changed().flatMap((e) => e.staged.map((s) => s.status))).toEqual(['approved', 'approved']);
  });

  it('direct HTTP writes publish too (create person, saved view)', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/create_person',
      headers: { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-create-person-v1' },
      payload: { display_name: 'Reppot, Otto', direct_execute: true },
    });
    expect(r.statusCode).toBe(200);
    const pid = (r.json() as { person_id: string }).person_id;
    expect(changed().some((e) => e.entities.some((x) => x.id === pid && x.type === 'person'))).toBe(true);

    events.length = 0;
    const center = newPersonId();
    const sv = await app.inject({
      method: 'POST',
      url: '/api/saved_views',
      headers: { 'content-type': 'application/json' },
      payload: { name: 'Otto', view: { center, visible: [center], parent_choice: {}, pinned: {}, zoom: 1 } },
    });
    expect(sv.statusCode).toBe(201);
    expect(changed().some((e) => e.entities.some((x) => x.type === 'saved_view'))).toBe(true);
  });

  it('an idempotent replay publishes nothing', async () => {
    const id = '01KS0000000000000000000000';
    await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: id });
    events.length = 0;
    await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV, _request_id: id });
    expect(changed()).toHaveLength(0);
  });
});
