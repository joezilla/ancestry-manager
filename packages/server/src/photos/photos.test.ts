import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readEntity } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { nextItems } from '../operations/photos.js';

/** Epic 24 — albums and photos: staged over MCP, direct from the web app. */
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
/** A second, different PNG for the back (trailing byte after IEND). */
const TINY_PNG_2 = Buffer.concat([TINY_PNG, Buffer.from([0])]);
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-photos-v1' };

describe('Epic 24 — albums and photos', () => {
  let h: Harness;
  let app: FastifyInstance;
  let front: string;
  let back: string;
  let pid: string;
  let marriage: string;

  const approve = async (r: { body: Record<string, unknown> }) => {
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
    return res;
  };
  const upload = async (name: string, bytes: Buffer) => {
    const up = await h.call('upload_attachment', { filename: name, content_base64: bytes.toString('base64') });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV }));
    return attachment_id as string;
  };
  const direct = async (op: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url: `/api/${op}`, headers: UI, payload: { ...payload, direct_execute: true } });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  const get = async (url: string) => (await app.inject({ method: 'GET', url })).json() as Record<string, unknown>;

  beforeEach(async () => {
    h = await makeHarness();
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    front = await upload('wedding-front.png', TINY_PNG);
    back = await upload('wedding-back.png', TINY_PNG_2);
    await approve(await h.call('create_person', { display_name: 'Walsh, Patrick', _provenance: PROV }));
    pid = ((await h.call('query', { type: 'person' })).body.rows as Array<{ id: string }>)[0]!.id;
    await approve(await h.call('create_conclusion', { target_entity: pid, fact: 'marriage', value: { date: '12 May 1921', spouse: 'Anna Kelly' }, surety: 'medium', _provenance: PROV }));
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'person', pid)).frontmatter as unknown as { conclusions: Array<{ id: string; fact: string }> };
    marriage = `${pid}#${fm.conclusions.find((c) => c.fact === 'marriage')!.id}`;
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('the web app creates nested albums and photos directly (no staging)', async () => {
    const family = await direct('create_album', { title: 'Family', kind: 'family-history' });
    expect(family.status, JSON.stringify(family.body)).toBe(200);
    expect(family.body).toMatchObject({ status: 'applied' });
    const albumId = family.body.album_id as string;
    const wedding = await direct('create_album', { title: 'Wedding 1921', parent_id: albumId });
    const weddingId = wedding.body.album_id as string;

    const photo = await direct('create_photo', {
      front_attachment_id: front,
      back_attachment_id: back,
      album_ids: [weddingId],
      date: '12 May 1921',
      place_text: 'Danzig',
      notes: 'The couple outside St. Marien.',
      people: [{ person_id: pid, region: { x: 0.1, y: 0.2, w: 0.2, h: 0.25 } }, { label: 'best man?' }],
      events: [marriage],
    });
    expect(photo.status, JSON.stringify(photo.body)).toBe(200);
    const photoId = photo.body.photo_id as string;
    expect(photo.body.face_ids).toHaveLength(2);
    expect(((await h.call('list_staged_writes', { status: 'proposed' })).body.rows as unknown[]).length).toBe(0);

    const album = await get(`/api/albums/${weddingId}`);
    expect(album).toMatchObject({ album: { title: 'Wedding 1921', parent_id: albumId, cover_photo_id: photoId }, breadcrumb: [{ id: albumId, title: 'Family' }] });
    expect((album.photos as Array<Record<string, unknown>>)[0]).toMatchObject({ id: photoId, has_back: true, has_back_text: false, people_count: 2, display_name: 'Photo, 12 May 1921' });
    expect(((await get('/api/albums')).albums as unknown[]).length).toBe(2);

    const p = await get(`/api/photos/${photoId}`);
    expect(p.photo).toMatchObject({ date: '12 May 1921', notes: 'The couple outside St. Marien.', events: [{ ref: marriage, label: 'Marriage with Anna Kelly · 12 May 1921' }] });
    expect((p.photo as { people: Array<Record<string, unknown>> }).people[0]).toMatchObject({ person_id: pid, person_name: 'Walsh, Patrick' });
    expect(p.event_options).toEqual(expect.arrayContaining([expect.objectContaining({ ref: marriage })]));
    expect(p.albums).toEqual([{ album_id: weddingId, title: 'Wedding 1921' }]);
  });

  it('the photo library: every photo with year, linked people and place, and each album in order', async () => {
    const wedding = (await direct('create_album', { title: 'Wedding 1921' })).body.album_id as string;
    const a = (await direct('create_photo', { front_attachment_id: front, album_ids: [wedding], date: 'abt 12 May 1921', people: [{ person_id: pid }, { label: 'best man?' }] })).body.photo_id as string;
    const b = (await direct('create_photo', { front_attachment_id: back, album_ids: [wedding] })).body.photo_id as string;
    const lib = (await get('/api/photos/library')) as { photos: Array<Record<string, unknown>>; album_items: Record<string, string[]> };
    expect(lib.album_items[wedding]).toEqual([a, b]);
    const pa = lib.photos.find((p) => p.id === a)!;
    expect(pa).toMatchObject({ year: 1921, people: [{ person_id: pid, name: 'Walsh, Patrick' }], people_count: 2, place: null });
    expect(lib.photos.find((p) => p.id === b)).toMatchObject({ year: null, people: [] });
  });

  it('an album cannot move into its own sub-album', async () => {
    const a = (await direct('create_album', { title: 'A' })).body.album_id as string;
    const b = (await direct('create_album', { title: 'B', parent_id: a })).body.album_id as string;
    const r = await direct('update_album', { album_id: a, parent_id: b });
    expect(r.status).toBe(400);
    expect(String(r.body.detail)).toMatch(/cannot move into itself/);
    expect((await direct('update_album', { album_id: b, parent_id: null })).status).toBe(200);
  });

  it('update_photo: tag, re-tag and remove faces; transcribe the back; refuse unknown facts', async () => {
    const photoId = (await direct('create_photo', { front_attachment_id: front, back_attachment_id: back })).body.photo_id as string;
    const add = await direct('update_photo', { photo_id: photoId, people_add: [{ label: 'woman in hat', region: { x: 0.5, y: 0.1, w: 0.2, h: 0.3 } }] });
    const faceId = (add.body.face_ids as string[])[0]!;
    await direct('update_photo', { photo_id: photoId, people_update: [{ id: faceId, person_id: pid, label: null }] });
    let p = (await get(`/api/photos/${photoId}`)).photo as { people: Array<Record<string, unknown>> };
    expect(p.people).toEqual([{ id: faceId, person_id: pid, person_name: 'Walsh, Patrick', region: { x: 0.5, y: 0.1, w: 0.2, h: 0.3 } }]);
    expect((await get(`/api/photos?person_id=${pid}`)).total).toBe(1);
    expect((await get('/api/photos?back_untranscribed=true')).total).toBe(1);

    await direct('update_photo', { photo_id: photoId, back_text: { text: 'Hochzeit, Mai 1921', language: 'de', translation: 'Wedding, May 1921' } });
    expect((await get('/api/photos?back_untranscribed=true')).total).toBe(0);

    await direct('update_photo', { photo_id: photoId, people_remove: [faceId] });
    p = (await get(`/api/photos/${photoId}`)).photo as { people: Array<Record<string, unknown>> };
    expect(p.people).toEqual([]);

    const bad = await direct('update_photo', { photo_id: photoId, events: [`${pid}#CO-01KS0000000000000000000000`] });
    expect(bad.status).toBe(400);
    const outside = await direct('update_photo', { photo_id: photoId, people_add: [{ label: 'x', region: { x: 0.9, y: 0, w: 0.2, h: 0.2 } }] });
    expect(String(outside.body.detail)).toMatch(/inside the picture/);
  });

  it('over MCP every write is a proposal until approved (an agent transcribing a back)', async () => {
    const photoId = (await direct('create_photo', { front_attachment_id: front, back_attachment_id: back })).body.photo_id as string;
    const r = await h.call('update_photo', {
      photo_id: photoId,
      back_text: { text: 'Otto u. Anna, Danzig 1921', language: 'de' },
      people_add: [{ person_id: pid }],
      _provenance: PROV,
    });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect((await get(`/api/photos/${photoId}`)).photo).toMatchObject({ back_text: null });
    await approve(r);
    expect((await get(`/api/photos/${photoId}`)).photo).toMatchObject({ back_text: { text: 'Otto u. Anna, Danzig 1921' } });

    const found = await h.call('find_photos', { person_id: pid });
    expect(found.body).toMatchObject({ total: 1 });
    expect((await h.call('get_photo', { photo_id: photoId })).body).toHaveProperty('photo.id', photoId);
    expect((await h.call('list_albums', {})).body).toHaveProperty('albums');
  });

  it('album items: add at a position, remove, reorder', () => {
    expect(nextItems(['a', 'b', 'c'], { album_id: 'x', add: ['d'], position: 1 })).toEqual(['a', 'd', 'b', 'c']);
    expect(nextItems(['a', 'b', 'c'], { album_id: 'x', remove: ['b'] })).toEqual(['a', 'c']);
    expect(nextItems(['a', 'b'], { album_id: 'x', order: ['b', 'a'] })).toEqual(['b', 'a']);
    expect(() => nextItems(['a', 'b'], { album_id: 'x', order: ['a'] })).toThrow();
  });
});
