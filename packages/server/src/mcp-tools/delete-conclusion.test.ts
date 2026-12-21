import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from './test-harness.js';

const run = promisify(execFile);

/**
 * Story 21.7 — delete_conclusion removes a fact. Staged like any write,
 * applied by approve_staged_write in one git commit.
 */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);

type Conclusion = Record<string, unknown> & { id: string };

describe('Story 21.7 — delete_conclusion', () => {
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
    return res;
  }

  async function conclusions(pid: string): Promise<Conclusion[]> {
    const fm = (await h.call('get_entity', { id: pid })).body as { frontmatter?: { conclusions?: Conclusion[] }; conclusions?: Conclusion[] };
    return (fm.frontmatter ?? fm).conclusions ?? [];
  }

  async function person(): Promise<string> {
    const p = await h.call('create_person', { display_name: 'Reppot, Otto', _provenance: PROV });
    await approve(p);
    return ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
  }

  async function fact(pid: string, fields: Record<string, unknown>): Promise<string> {
    const before = new Set((await conclusions(pid)).map((c) => c.id));
    const c = await h.call('create_conclusion', { target_entity: pid, surety: 'medium', ...fields, _provenance: PROV });
    expect(c.ok, JSON.stringify(c.body)).toBe(true);
    await approve(c);
    return (await conclusions(pid)).find((x) => !before.has(x.id))!.id;
  }

  it('stages, then approval removes only that fact', async () => {
    const pid = await person();
    const born = await fact(pid, { fact: 'occupation', value: 'Baker' });
    const died = await fact(pid, { fact: 'residence', value: 'Danzig' });

    const del = await h.call('delete_conclusion', { entity_id: pid, conclusion_id: born, reason: 'duplicate', _provenance: PROV });
    expect(del.ok, JSON.stringify(del.body)).toBe(true);
    expect(del.body.status).toBe('staged');
    // Still there until approved.
    expect((await conclusions(pid)).map((c) => c.id)).toContain(born);

    await approve(del);
    expect((await conclusions(pid)).map((c) => c.id)).toEqual([died]);

    const { stdout } = await run('git', ['log', '-1', '--format=%B'], { cwd: h.ctx.dataRepoRoot });
    expect(stdout).toMatch(/delete_conclusion/);
  });

  it('deleting the preferred fact does not promote a sibling', async () => {
    const pid = await person();
    const a = await fact(pid, { fact: 'occupation', value: 'Baker', preferred: true });
    const b = await fact(pid, { fact: 'occupation', value: 'Miller' });
    await approve(await h.call('delete_conclusion', { entity_id: pid, conclusion_id: a, _provenance: PROV }));
    const left = await conclusions(pid);
    expect(left.map((c) => c.id)).toEqual([b]);
    expect(left[0]!.preferred).not.toBe(true);
  });

  it('keeps the attachment record the fact linked', async () => {
    const pid = await person();
    const up = await h.call('upload_attachment', { filename: 'birth.png', content_base64: TINY_PNG.toString('base64') });
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV }));
    const born = await fact(pid, { fact: 'occupation', value: 'Baker', attachment_ids: [attachment_id] });

    await approve(await h.call('delete_conclusion', { entity_id: pid, conclusion_id: born, _provenance: PROV }));
    expect(await conclusions(pid)).toEqual([]);
    const att = await h.call('get_entity', { id: attachment_id as string });
    expect(att.ok, JSON.stringify(att.body)).toBe(true);
  });

  it('refuses bad args and unknown facts', async () => {
    const pid = await person();
    const born = await fact(pid, { fact: 'occupation', value: 'Baker' });
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ entity_id: 'S-01HXSOURCE00000000000000AB', conclusion_id: born }, /Person ID/],
      [{ entity_id: pid, conclusion_id: 'nope' }, /CO-<ULID>/],
      [{ entity_id: pid, conclusion_id: born, reason: '   ' }, /non-whitespace/],
      [{ entity_id: pid, conclusion_id: born, extra: 1 }, /unexpected property/],
      [{ entity_id: pid, conclusion_id: 'CO-01KS0000000000000000000000' }, /not found/],
      [{ entity_id: 'P-01KS0000000000000000000000', conclusion_id: born }, /not found/],
    ];
    for (const [args, re] of cases) {
      const r = await h.call('delete_conclusion', { ...args, _provenance: PROV });
      expect(r.ok, JSON.stringify(args)).toBe(false);
      expect(String(r.body.detail), JSON.stringify(args)).toMatch(re);
    }
    expect((await conclusions(pid)).map((c) => c.id)).toEqual([born]);
  });

  it('a second staged delete of the same fact fails at approval', async () => {
    const pid = await person();
    const born = await fact(pid, { fact: 'occupation', value: 'Baker' });
    const first = await h.call('delete_conclusion', { entity_id: pid, conclusion_id: born, _provenance: PROV });
    const second = await h.call('delete_conclusion', { entity_id: pid, conclusion_id: born, _provenance: PROV });
    await approve(first);
    const res = await h.call('approve_staged_write', { staged_request_id: second.body.request_id, human_reasoning: 'ok' });
    expect(res.ok).toBe(false);
  });

  it('POST /api/delete_conclusion stages; approval removes the fact', async () => {
    const pid = await person();
    const born = await fact(pid, { fact: 'occupation', value: 'Baker' });
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    try {
      const r = await app.inject({
        method: 'POST',
        url: '/api/delete_conclusion',
        headers: {
          'content-type': 'application/json',
          'x-ai-model': 'human-ui',
          'x-ai-version': '1',
          'x-ai-prompt-template-id': 'spa-core-profile-edit-v1',
        },
        payload: { entity_id: pid, conclusion_id: born },
      });
      expect(r.statusCode, r.body).toBe(200);
      const body = r.json() as { request_id: string; status: string };
      expect(body.status).toBe('staged');
      const ap = await app.inject({
        method: 'POST',
        url: '/api/approve_staged_write',
        headers: { 'content-type': 'application/json' },
        payload: { staged_request_id: body.request_id, human_reasoning: 'ok' },
      });
      expect(ap.statusCode, ap.body).toBe(200);
      expect(await conclusions(pid)).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
