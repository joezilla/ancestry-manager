import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { idsIn } from '../names.js';

/** Rootline 2.0, Story 32.4 — names instead of bare IDs (docs/ui/ui-rules.md §3.5). */
type Body = Record<string, unknown>;

describe('names for record IDs', () => {
  let h: Harness;
  let app: FastifyInstance;
  let sourceId: string;

  beforeEach(async () => {
    h = await makeHarness();
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    const src = await h.call('create_source', {
      title: 'Letter from Karl to Elise, 1912',
      source_type: 'letter',
      _provenance: PROV,
    });
    await h.call('approve_staged_write', {
      staged_request_id: src.body.request_id,
      human_reasoning: 'ok',
    });
    sourceId = ((await h.call('query', { type: 'source' })).body.rows as Array<{ id: string }>)[0]!
      .id;
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('resolve_names answers names for known IDs and leaves the rest out', async () => {
    const unknown = 'P-01HXZZZZZZZZZZZZZZZZZZZZZZ';
    const r = await app.inject({
      method: 'POST',
      url: '/api/resolve_names',
      payload: { ids: [sourceId, unknown, 'not-an-id'] },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as Body).names).toEqual({ [sourceId]: 'Letter from Karl to Elise, 1912' });
  });

  it('resolve_names refuses a non-array and more than 200 IDs', async () => {
    expect(
      (await app.inject({ method: 'POST', url: '/api/resolve_names', payload: { ids: 'x' } }))
        .statusCode,
    ).toBe(400);
    const many = Array.from({ length: 201 }, () => sourceId);
    expect(
      (await app.inject({ method: 'POST', url: '/api/resolve_names', payload: { ids: many } }))
        .statusCode,
    ).toBe(400);
  });

  it('staged writes name their target in the list and the detail, and the detail names what the payload mentions', async () => {
    const prop = await h.call('update_source_metadata', {
      source_id: sourceId,
      frontmatter: { title: 'Letter from Karl to Elise, Köln, 1912' },
      _provenance: PROV,
    });
    expect(prop.body.request_id, JSON.stringify(prop.body)).toBeTruthy();
    const reqId = prop.body.request_id as string;
    const list = await app.inject({
      method: 'GET',
      url: '/api/list_staged_writes?status=proposed',
    });
    const row = ((list.json() as Body).rows as Body[]).find((x) => x.request_id === reqId)!;
    expect(row.target_entity).toBe(sourceId);
    expect(row.target_name).toBe('Letter from Karl to Elise, 1912');
    const detail = (
      await app.inject({ method: 'GET', url: `/api/get_staged_write?request_id=${reqId}` })
    ).json() as Body;
    expect(detail.target_name).toBe('Letter from Karl to Elise, 1912');
    expect(detail.names).toMatchObject({ [sourceId]: 'Letter from Karl to Elise, 1912' });
  });

  it('idsIn finds record IDs in strings, arrays and keys, and nothing else', () => {
    const p = 'P-01HXAAAAAAAAAAAAAAAAAAAAAA';
    const s = 'S-01HXBBBBBBBBBBBBBBBBBBBBBB';
    const at = 'AT-01HXCCCCCCCCCCCCCCCCCCCCCC';
    expect(
      [
        ...idsIn({
          a: [p, { [s]: `see ${at}` }],
          b: 'batch-01HX',
          c: 'EV-01HXDDDDDDDDDDDDDDDDDDDDDD',
        }),
      ].sort(),
    ).toEqual([at, p, s].sort());
  });
});
