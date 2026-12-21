import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeHarness, PROV, type Harness } from './test-harness.js';

/**
 * Story 21.5 — facts carry their full detail and media: update_conclusion
 * value_patch / attachment_ids / evidence_refs, create_conclusion
 * attachment_ids. All staged and approved like any write.
 */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('Story 21.5 — fact detail and media over MCP', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  async function approve(r: { body: Record<string, unknown> }) {
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
  }

  async function personWithFact(value: unknown) {
    const p = await h.call('create_person', { display_name: 'Haußmann, Bernhard Theodor', _provenance: PROV });
    await approve(p);
    const pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
    const c = await h.call('create_conclusion', { target_entity: pid, fact: 'customevent', value, surety: 'low', _provenance: PROV });
    expect(c.ok, JSON.stringify(c.body)).toBe(true);
    await approve(c);
    const fm = (await h.call('get_entity', { id: pid })).body as { frontmatter?: { conclusions: Array<Record<string, unknown>> } };
    const conclusions = (fm.frontmatter ?? (fm as unknown as { conclusions: Array<Record<string, unknown>> })).conclusions;
    return { pid, cid: conclusions[0]!.id as string };
  }

  async function conclusion(pid: string) {
    const fm = (await h.call('get_entity', { id: pid })).body as { frontmatter?: { conclusions: Array<Record<string, unknown>> } };
    return (fm.frontmatter ?? (fm as unknown as { conclusions: Array<Record<string, unknown>> })).conclusions[0]!;
  }

  async function uploadImage(): Promise<string> {
    const up = await h.call('upload_attachment', { filename: 'bank-statute.png', content_base64: TINY_PNG.toString('base64') });
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    const ca = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
    await approve(ca);
    return attachment_id as string;
  }

  it('value_patch adds a title and description; null removes a key', async () => {
    const { pid, cid } = await personWithFact({ date: '16 Mar 1857', place_text: 'Danzig' });
    const up = await h.call('update_conclusion', {
      entity_id: pid,
      conclusion_id: cid,
      value_patch: { title: 'Founding board, Danziger Privat-Actien-Bank', description: 'Named as no. 7 of ten founding members.', place_text: null },
      _provenance: PROV,
    });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    await approve(up);
    expect((await conclusion(pid)).value).toEqual({
      date: '16 Mar 1857',
      title: 'Founding board, Danziger Privat-Actien-Bank',
      description: 'Named as no. 7 of ten founding members.',
    });
  });

  it('attachment_ids put media on a fact; [] clears it; unknown ids are refused', async () => {
    const { pid, cid } = await personWithFact({ date: '16 Mar 1857' });
    const bad = await h.call('update_conclusion', {
      entity_id: pid,
      conclusion_id: cid,
      attachment_ids: ['AT-01KS0000000000000000000000'],
      _provenance: PROV,
    });
    expect(bad.ok).toBe(false);
    expect(String(bad.body.detail)).toMatch(/does not exist/);

    const at = await uploadImage();
    const set = await h.call('update_conclusion', { entity_id: pid, conclusion_id: cid, attachment_ids: [at], _provenance: PROV });
    await approve(set);
    expect((await conclusion(pid)).attachment_ids).toEqual([at]);

    const clear = await h.call('update_conclusion', { entity_id: pid, conclusion_id: cid, attachment_ids: [], _provenance: PROV });
    await approve(clear);
    expect((await conclusion(pid)).attachment_ids).toBeUndefined();
  });

  it('create_conclusion accepts attachment_ids', async () => {
    const at = await uploadImage();
    const p = await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV });
    await approve(p);
    const pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
    const c = await h.call('create_conclusion', {
      target_entity: pid,
      fact: 'residence',
      value: { place_text: 'Danzig' },
      surety: 'medium',
      attachment_ids: [at],
      _provenance: PROV,
    });
    expect(c.ok, JSON.stringify(c.body)).toBe(true);
    await approve(c);
    expect((await conclusion(pid)).attachment_ids).toEqual([at]);
  });

  it('evidence_refs replaces the citations', async () => {
    const { pid, cid } = await personWithFact({ date: '16 Mar 1857' });
    const ref = 'S-01KS0000000000000000000000#EV-01KS0000000000000000000001';
    const up = await h.call('update_conclusion', { entity_id: pid, conclusion_id: cid, evidence_refs: [ref], _provenance: PROV });
    await approve(up);
    expect((await conclusion(pid)).evidence_refs).toEqual([ref]);
  });

  it('refuses a value_patch on a date or string value, bad ref shapes, and an empty call', async () => {
    const dated = await personWithFact({ precision: 'exact', value: '1857-03-16', surety: 'low' });
    const r1 = await h.call('update_conclusion', { entity_id: dated.pid, conclusion_id: dated.cid, value_patch: { description: 'x' }, _provenance: PROV });
    expect(r1.ok).toBe(false);
    expect(String(r1.body.detail)).toMatch(/needs an object value/);

    const r2 = await h.call('update_conclusion', { entity_id: dated.pid, conclusion_id: dated.cid, value_patch: { place_ref: 'Danzig' }, _provenance: PROV });
    expect(r2.ok).toBe(false);
    expect(String(r2.body.detail)).toMatch(/place_ref must match/);

    const r3 = await h.call('update_conclusion', { entity_id: dated.pid, conclusion_id: dated.cid, _provenance: PROV });
    expect(r3.ok).toBe(false);
    expect(String(r3.body.detail)).toMatch(/at least one of/);
  });
});
