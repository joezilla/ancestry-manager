import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getBacklinks, readEntity } from '@ancestry-manager/core';
import { makeHarness, PROV, type Harness } from './test-harness.js';
import { createEvidenceOperation } from '../operations/create-evidence.js';
import { TODO_REF } from '../operations/todos.js';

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

  for (const legacy of [false, true]) {
    it(`Story 35.5 review: a citation [[artifact:${legacy ? 'A' : 'AR'}-…]] links to the artifact`, async () => {
      const artifactId = `${legacy ? 'A' : 'AR'}-01KS00000000000000000000A3`;
      await approve(await h.call('create_artifact', { artifact_id: artifactId, description: 'A brass key', current_custodian_id: pid, display_name: 'Reppot key', _provenance: PROV }));
      const n = await h.call('create_note', { target_id: pid, body: `Kept the [[artifact:${artifactId}|key]].`, _provenance: PROV });
      expect(n.ok, JSON.stringify(n.body)).toBe(true);
      await approve(n);
      expect(getBacklinks(h.ctx.index, artifactId).map((b) => b.sourceId)).toEqual([pid]);
    });
  }

  it('Story 35.5 review: create_artifact never overwrites an artifact or makes a twin with the same ULID', async () => {
    const id = 'A-01KS00000000000000000000A4';
    await approve(await h.call('create_artifact', { artifact_id: id, description: 'The Reppot quilt', current_custodian_id: pid, display_name: 'Quilt', _provenance: PROV }));
    const before = await readEntity(h.ctx.dataRepoRoot, 'artifact', id);

    const again = await h.call('create_artifact', { artifact_id: id, description: 'Something else', current_custodian_id: pid, _provenance: PROV });
    expect(again.ok, JSON.stringify(again.body)).toBe(true);
    expect(again.body.status).toBe('exists');
    expect(again.body.artifact_id).toBe(id);

    const twin = await h.call('create_artifact', { artifact_id: 'AR-01KS00000000000000000000A4', description: 'A twin', current_custodian_id: pid, _provenance: PROV });
    expect(twin.ok).toBe(false);
    expect(JSON.stringify(twin.body)).toContain('never renamed');

    // Two proposals for one new id: the second approval refuses instead of overwriting the first.
    const newId = 'AR-01KS00000000000000000000A5';
    const p1 = await h.call('create_artifact', { artifact_id: newId, description: 'First', current_custodian_id: pid, display_name: 'First', _provenance: PROV });
    const p2 = await h.call('create_artifact', { artifact_id: newId, description: 'Second', current_custodian_id: pid, display_name: 'Second', _provenance: PROV });
    await approve(p1);
    const a2 = await h.call('approve_staged_write', { staged_request_id: p2.body.request_id, human_reasoning: 'second' });
    expect(a2.ok).toBe(false);
    expect((await readEntity(h.ctx.dataRepoRoot, 'artifact', newId)).frontmatter.display_name).toBe('First');
    expect(await readEntity(h.ctx.dataRepoRoot, 'artifact', id)).toEqual(before);
  });

  it('Story 35.5 review: to-do refs (add_todo and quality to-dos share TODO_REF) take AR- and A- artifacts', () => {
    expect(TODO_REF.test('AR-01KS00000000000000000000A1')).toBe(true);
    expect(TODO_REF.test('A-01KS00000000000000000000A1')).toBe(true);
    expect(TODO_REF.test('AX-01KS00000000000000000000A1')).toBe(false);
  });

  it('create_evidence takes AR- and A- artifacts as subjects', () => {
    for (const ref of ['AR-01KS00000000000000000000A1', 'A-01KS00000000000000000000A1']) {
      const r = createEvidenceOperation.parseArgs({ target_source_id: 'S-01KS00000000000000000000S1', statement: 'Pictured on the page', subject_refs: [ref] }, '01KS0000000000000000000RQ1');
      expect(r, JSON.stringify(r)).not.toHaveProperty('status');
    }
  });
});
