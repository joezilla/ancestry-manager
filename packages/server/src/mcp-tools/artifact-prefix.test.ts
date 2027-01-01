import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEntity } from '@ancestry-manager/core';
import { makeHarness, PROV, type Harness } from './test-harness.js';
import { createEvidenceOperation } from '../operations/create-evidence.js';

/**
 * Story 35.5 — new artifacts get AR- ids; artifacts created before 35.5 keep
 * their A- ids, and every tool that takes an artifact accepts both. Invented
 * names only.
 */
describe('Story 35.5 — artifact id prefixes over MCP', () => {
  let h: Harness;
  let pid: string;
  const approve = async (r: { body: Record<string, unknown> }) => {
    const a = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'setup' });
    expect(a.ok, JSON.stringify(a.body)).toBe(true);
  };
  beforeEach(async () => {
    h = await makeHarness();
    const p = await h.call('create_person', { display_name: 'Reppot, Clara', _provenance: PROV });
    await approve(p);
    pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
  });
  afterEach(async () => {
    await h.close();
  });

  it('create_artifact mints an AR- id', async () => {
    const r = await h.call('create_artifact', { description: 'A silver pocket watch', current_custodian_id: pid, display_name: 'Pocket watch', _provenance: PROV });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    await approve(r);
    const rows = (await h.call('query', { type: 'artifact' })).body.rows as Array<{ id: string }>;
    expect(rows.map((x) => x.id)).toEqual([expect.stringMatching(/^AR-[0-9A-HJKMNP-TV-Z]{26}$/)]);
  });

  for (const legacy of [false, true]) {
    const label = legacy ? 'a legacy A- artifact' : 'an AR- artifact';
    it(`${label}: readable, updatable, and a to-do and a note can name it`, async () => {
      const artifactId = `${legacy ? 'A' : 'AR'}-01KS00000000000000000000A1`;
      const c = await h.call('create_artifact', { artifact_id: artifactId, description: 'The Reppot family bible', current_custodian_id: pid, display_name: 'Family bible', _provenance: PROV });
      expect(c.ok, JSON.stringify(c.body)).toBe(true);
      await approve(c);
      expect((await h.call('get_entity', { id: artifactId })).ok).toBe(true);

      const u = await h.call('update_artifact_metadata', { artifact_id: artifactId, frontmatter: { display_name: 'Reppot family bible' }, _provenance: PROV });
      expect(u.ok, JSON.stringify(u.body)).toBe(true);
      await approve(u);
      const file = await readEntity(h.ctx.dataRepoRoot, 'artifact', artifactId);
      expect(file.frontmatter.id).toBe(artifactId);
      expect(file.frontmatter.display_name).toBe('Reppot family bible');

      const t = await h.call('add_todo', { subject: artifactId, title: 'Find the printer', kind: 'question', refs: [artifactId], _provenance: PROV });
      expect(t.ok, JSON.stringify(t.body)).toBe(true);

      const n = await h.call('create_note', { target_id: artifactId, body: 'Inscribed on the flyleaf.', _provenance: PROV });
      expect(n.ok, JSON.stringify(n.body)).toBe(true);
      await approve(n);
      expect((await readEntity(h.ctx.dataRepoRoot, 'artifact', artifactId)).body).toContain('Inscribed on the flyleaf.');
    });
  }

  it('create_evidence takes AR- and A- artifacts as subjects', () => {
    for (const ref of ['AR-01KS00000000000000000000A1', 'A-01KS00000000000000000000A1']) {
      const r = createEvidenceOperation.parseArgs({ target_source_id: 'S-01KS00000000000000000000S1', statement: 'Pictured on the page', subject_refs: [ref] }, '01KS0000000000000000000RQ1');
      expect(r, JSON.stringify(r)).not.toHaveProperty('status');
    }
  });
});
