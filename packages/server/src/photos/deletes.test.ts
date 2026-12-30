import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getEntityRow, readEntity } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/** Deleting photos, albums and collections from the web app (one commit each; never over MCP). */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-delete-v1' };
type Body = Record<string, unknown>;

describe('deleting photos, albums and collections', () => {
  let h: Harness;
  let app: FastifyInstance;
  let n = 0;

  const direct = async (op: string, payload: Body) => {
    const r = await app.inject({ method: 'POST', url: `/api/${op}`, headers: UI, payload: { ...payload, direct_execute: true } });
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as Body;
  };
  const del = async (url: string) => {
    const r = await app.inject({ method: 'DELETE', url });
    return { status: r.statusCode, body: r.json() as Body };
  };
  const photo = async (albumIds: string[]) => {
    n += 1;
    const up = await h.call('upload_attachment', { filename: `p${n}.png`, content_base64: Buffer.concat([PNG, Buffer.from([n])]).toString('base64') });
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    const att = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: att.body.request_id, human_reasoning: 'ok' });
    return { photo: (await direct('create_photo', { front_attachment_id: attachment_id, album_ids: albumIds })).photo_id as string, attachment: attachment_id as string };
  };
  const items = async (albumId: string) => ((await readEntity(h.ctx.dataRepoRoot, 'album', albumId)).frontmatter as Body).items;
  const exists = (id: string) => getEntityRow(h.ctx.index, id) !== undefined;

  beforeEach(async () => {
    h = await makeHarness();
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('a deleted photo leaves every album and stops being a cover; its image record stays', async () => {
    const a = (await direct('create_album', { title: 'A' })).album_id as string;
    const b = (await direct('create_album', { title: 'B' })).album_id as string;
    const p = await photo([a, b]);
    const keep = await photo([a]);
    await direct('update_album', { album_id: a, cover_photo_id: p.photo });
    const r = await del(`/api/photos/${p.photo}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ deleted: p.photo });
    expect(exists(p.photo)).toBe(false);
    expect(await items(a)).toEqual([keep.photo]);
    expect(await items(b)).toEqual([]);
    expect(((await readEntity(h.ctx.dataRepoRoot, 'album', a)).frontmatter as Body).cover_photo_id).toBeUndefined();
    expect(exists(p.attachment)).toBe(true);
    expect((await del(`/api/photos/${p.photo}`)).status).toBe(404);
  });

  it('deleting an album moves its sub-albums and its photos up to the parent', async () => {
    const top = (await direct('create_album', { title: 'Family' })).album_id as string;
    const mid = (await direct('create_album', { title: '1920s', parent_id: top })).album_id as string;
    const kid = (await direct('create_album', { title: 'Wedding', parent_id: mid })).album_id as string;
    const other = (await direct('create_album', { title: 'Other' })).album_id as string;
    const only = await photo([mid]);
    const shared = await photo([mid, other]);
    const r = await del(`/api/albums/${mid}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(exists(mid)).toBe(false);
    expect(((await readEntity(h.ctx.dataRepoRoot, 'album', kid)).frontmatter as Body).parent_id).toBe(top);
    expect(await items(top)).toEqual([only.photo]);
    expect(await items(other)).toEqual([shared.photo]);
    expect(exists(only.photo) && exists(shared.photo)).toBe(true);
  });

  it('with photos=delete, only the photos in no other album are deleted', async () => {
    const a = (await direct('create_album', { title: 'A' })).album_id as string;
    const b = (await direct('create_album', { title: 'B' })).album_id as string;
    const only = await photo([a]);
    const shared = await photo([a, b]);
    const r = await del(`/api/albums/${a}?photos=delete`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.deleted_photos).toEqual([only.photo]);
    expect(exists(only.photo)).toBe(false);
    expect(exists(shared.photo)).toBe(true);
    expect(await items(b)).toEqual([shared.photo]);
    expect((await del(`/api/albums/${b}?photos=maybe`)).status).toBe(400);
  });

  it('deleting a collection keeps its sources and moves sub-collections up', async () => {
    const src = await h.call('create_source', { title: 'Brief', source_type: 'letter', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: src.body.request_id, human_reasoning: 'ok' });
    const sid = ((await h.call('query', { type: 'source' })).body.rows as Array<{ id: string }>)[0]!.id;
    const top = (await direct('create_collection', { title: 'Familie' })).collection_id as string;
    const mid = (await direct('create_collection', { title: 'Briefe', parent_id: top, sources: [sid] })).collection_id as string;
    const kid = (await direct('create_collection', { title: 'Feldpost', parent_id: mid })).collection_id as string;
    const r = await del(`/api/collections/${mid}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(exists(mid)).toBe(false);
    expect(exists(sid)).toBe(true);
    expect(((await readEntity(h.ctx.dataRepoRoot, 'collection', kid)).frontmatter as Body).parent_id).toBe(top);
    expect((await h.call('get_source_people', { source_id: sid })).body.collections).toEqual([]);
  });

  it('there is no delete tool over MCP', async () => {
    const tools = (await h.client.listTools()).tools.map((t) => t.name);
    expect(tools.filter((t) => /delete_(photo|album|collection)/.test(t))).toEqual([]);
  });
});
