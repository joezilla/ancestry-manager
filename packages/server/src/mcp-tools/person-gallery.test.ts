import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeHarness, makeHarnessTemplate, PROV, type Harness, type HarnessTemplate } from './test-harness.js';
import { buildPersonGallery } from '../routes/person-gallery.js';

/** Story 21.6 — person gallery (read) and update_person_attachments (write). */
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
      'hex',
    ),
    Buffer.from([n]),
  ]);

describe('Story 21.6 — person gallery', () => {
  let h: Harness;
  /** The archive `seed` builds through the real tools, once per file; each test starts from a copy. */
  let template: HarnessTemplate;
  let seeded: Awaited<ReturnType<typeof seed>>;
  beforeAll(async () => {
    template = await makeHarnessTemplate(async (t) => {
      h = t;
      seeded = await seed();
    });
  });
  afterAll(async () => {
    await template?.dispose();
  });
  beforeEach(async () => {
    h = await makeHarness({ template });
  });
  afterEach(async () => {
    await h.close();
  });

  async function approve(r: { ok: boolean; body: Record<string, unknown> }) {
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
  }
  const first = async (type: string) => ((await h.call('query', { type })).body.rows as Array<{ id: string }>)[0]!.id;

  async function image(name: string, n: number): Promise<string> {
    const up = await h.call('upload_attachment', { filename: name, content_base64: PNG(n).toString('base64') });
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV }));
    return attachment_id as string;
  }

  async function seed() {
    await approve(await h.call('create_person', { display_name: 'Haußmann, Bernhard Theodor', _provenance: PROV }));
    const pid = await first('person');
    const own = await image('signature.png', 1);
    const onFact = await image('statute-1857.png', 2);
    const scan = await image('register.png', 3);
    await approve(await h.call('attach_to_entity', { target_entity: pid, attachment_id: own, role: 'other', caption: 'Signature', _provenance: PROV }));
    await approve(
      await h.call('create_conclusion', {
        target_entity: pid,
        fact: 'customevent',
        value: { date: '16 Mar 1857', title: 'Founding board' },
        surety: 'low',
        attachment_ids: [onFact],
        _provenance: PROV,
      }),
    );
    await approve(await h.call('create_source', { title: 'Danzig register', _provenance: PROV }));
    const sid = await first('source');
    await approve(await h.call('attach_to_entity', { target_entity: sid, attachment_id: scan, role: 'primary_scan', _provenance: PROV }));
    await approve(await h.call('create_evidence', { target_source_id: sid, statement: 'Haußmann named', subject_refs: [pid], _provenance: PROV }));
    return { pid, sid, own, onFact, scan };
  }

  it('merges own and fact media, lists the facts using each, and groups source scans', async () => {
    const { pid, sid, own, onFact, scan } = seeded;
    const g = (await buildPersonGallery(h.ctx, pid))!;
    const byId = Object.fromEntries(g.items.map((i) => [i.attachment_id, i]));
    expect(Object.keys(byId).sort()).toEqual([own, onFact].sort());
    expect(byId[own]).toMatchObject({ on_person: true, caption: 'Signature', role: 'other', kind: 'img', facts: [] });
    expect(byId[onFact]).toMatchObject({ on_person: false, facts: [{ fact: 'customevent', title: 'Founding board', date: '16 Mar 1857' }] });
    expect(byId[onFact]!.local_path).toMatch(/^attachments\/img\//);
    expect(g.from_sources).toEqual([{ source_id: sid, title: 'Danzig register', items: [expect.objectContaining({ attachment_id: scan, role: 'primary_scan' })] }]);
  });

  it('update_person_attachments: caption, role, clear caption, remove (record stays)', async () => {
    const { pid, own, onFact } = seeded;
    await approve(
      await h.call('update_person_attachments', {
        person_id: pid,
        edits: [{ attachment_id: own, caption: 'Signature, 1857', role: 'supporting_scan' }],
        _provenance: PROV,
      }),
    );
    let g = (await buildPersonGallery(h.ctx, pid))!;
    expect(g.items.find((i) => i.attachment_id === own)).toMatchObject({ caption: 'Signature, 1857', role: 'supporting_scan' });

    await approve(await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: own, caption: null }], _provenance: PROV }));
    g = (await buildPersonGallery(h.ctx, pid))!;
    expect(g.items.find((i) => i.attachment_id === own)!.caption).toBeUndefined();

    await approve(await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: own, remove: true }], _provenance: PROV }));
    g = (await buildPersonGallery(h.ctx, pid))!;
    expect(g.items.map((i) => i.attachment_id)).toEqual([onFact]);
    expect((await h.call('get_entity', { id: own })).ok).toBe(true); // the Attachment record stays
  });

  it('Story 26.4b review: making an entry the portrait demotes the other portrait, clears the legacy filename portrait, and only one item is the profile photo', async () => {
    const { pid, own } = seeded;
    const second = await image('second.png', 9);
    await approve(await h.call('attach_to_entity', { target_entity: pid, attachment_id: second, role: 'portrait', _provenance: PROV }));
    // A legacy filename portrait, as Story 12.4 wrote it.
    const legacyFile = (await h.call('get_entity', { id: own })).body.frontmatter as { local_path: string };
    const name = legacyFile.local_path.slice(legacyFile.local_path.lastIndexOf('/') + 1);
    await approve(await h.call('attach_portrait_to_person', { person_id: pid, attachment_id: name, _provenance: PROV }));
    expect(((await h.call('get_entity', { id: pid })).body.frontmatter as Record<string, unknown>).portrait_attachment_id).toBe(name);

    await approve(await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: own, role: 'portrait' }], _provenance: PROV }));
    const fm = (await h.call('get_entity', { id: pid })).body.frontmatter as { attachments: Array<{ attachment_id: string; role?: string }>; portrait_attachment_id?: string };
    expect(fm.portrait_attachment_id).toBeUndefined();
    expect(fm.attachments.find((a) => a.attachment_id === own)!.role).toBe('portrait');
    expect(fm.attachments.find((a) => a.attachment_id === second)!.role).toBe('other');
    const g = (await buildPersonGallery(h.ctx, pid))!;
    expect(g.items.filter((i) => i.is_portrait).map((i) => i.attachment_id)).toEqual([own]);
  });

  it('Story 26.4b review: with two role-portrait entries (older data), only the first is the profile photo', async () => {
    const { pid, own } = seeded;
    const second = await image('second.png', 8);
    await approve(await h.call('attach_to_entity', { target_entity: pid, attachment_id: second, role: 'other', _provenance: PROV }));
    // Older data: both entries say portrait (written before the one-portrait rule).
    const file = path.join(h.ctx.dataRepoRoot, 'people', `${pid}.md`);
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace(/role: other/g, 'role: portrait'));
    const g = (await buildPersonGallery(h.ctx, pid))!;
    expect(g.items.filter((i) => i.is_portrait).map((i) => i.attachment_id)).toEqual([own]);
  });

  it('refuses ids not in the gallery, roles not allowed for a person, and empty edits', async () => {
    const { pid, onFact } = seeded;
    const notMine = await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: onFact, caption: 'x' }], _provenance: PROV });
    expect(notMine.ok).toBe(false);
    expect(String(notMine.body.detail)).toMatch(/not in .*gallery/);
    const badRole = await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: onFact, role: 'transcript' }], _provenance: PROV });
    expect(badRole.ok).toBe(false);
    const noop = await h.call('update_person_attachments', { person_id: pid, edits: [{ attachment_id: onFact }], _provenance: PROV });
    expect(noop.ok).toBe(false);
    expect(String(noop.body.detail)).toMatch(/needs caption, role or remove/);
  });
});
