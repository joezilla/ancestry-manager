import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readEntity } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from './test-harness.js';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-transcription-v1' };

/** A document's transcription lives on its Attachment (markdown body). */
describe('update_attachment_transcription', () => {
  let h: Harness;
  let app: FastifyInstance;
  let at: string;
  beforeEach(async () => {
    h = await makeHarness();
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    const up = await h.call('upload_attachment', { filename: 'testament.png', content_base64: TINY_PNG.toString('base64') });
    const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
    const ca = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: ca.body.request_id, human_reasoning: 'ok' });
    at = attachment_id as string;
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  it('the web app saves it directly; it is the attachment body, with the language', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/update_attachment_transcription',
      headers: UI,
      payload: { attachment_id: at, transcription: '# Testament\n\nIn den name des heeren amen.', language: 'nl', direct_execute: true },
    });
    expect(r.statusCode, r.body).toBe(200);
    const e = await readEntity(h.ctx.dataRepoRoot, 'attachment', at);
    expect(e.body).toBe('# Testament\n\nIn den name des heeren amen.\n');
    expect((e.frontmatter as unknown as Record<string, unknown>).transcription_language).toBe('nl');
    // Searchable.
    const s = await h.call('search', { text: 'heeren' });
    expect(JSON.stringify(s.body)).toContain(at);
    // Clearing.
    await app.inject({ method: 'POST', url: '/api/update_attachment_transcription', headers: UI, payload: { attachment_id: at, transcription: '', language: null, direct_execute: true } });
    const cleared = await readEntity(h.ctx.dataRepoRoot, 'attachment', at);
    expect(cleared.body.trim()).toBe('');
    expect((cleared.frontmatter as unknown as Record<string, unknown>).transcription_language).toBeUndefined();
  });

  it('a transcribed document is a search result with a name and the record it belongs to', async () => {
    const src = await h.call('create_source', { title: 'Testament of Patrick Walsh', source_type: 'notarial_record', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: src.body.request_id, human_reasoning: 'ok' });
    const sid = ((await h.call('query', { type: 'source' })).body.rows as Array<{ id: string }>)[0]!.id;
    const link = await h.call('attach_to_entity', { target_entity: sid, attachment_id: at, role: 'other', _provenance: PROV });
    await h.call('approve_staged_write', { staged_request_id: link.body.request_id, human_reasoning: 'ok' });
    await app.inject({ method: 'POST', url: '/api/update_attachment_transcription', headers: UI, payload: { attachment_id: at, transcription: 'In den name des heeren amen.', language: 'nl', direct_execute: true } });

    const r = await app.inject({ method: 'GET', url: '/api/search?text=heeren' });
    expect(r.statusCode, r.body).toBe(200);
    const hit = (r.json() as { hits: Array<Record<string, unknown>> }).hits.find((x) => x.id === at);
    expect(hit).toMatchObject({ type: 'attachment', displayName: 'testament.png', parent: { id: sid, type: 'source', displayName: 'Testament of Patrick Walsh' } });
  });

  it('an agent proposes it (staged) and it applies on approval', async () => {
    const r = await h.call('update_attachment_transcription', { attachment_id: at, transcription: 'Hochzeit Otto u. Anna', _provenance: PROV });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    expect((await readEntity(h.ctx.dataRepoRoot, 'attachment', at)).body.trim()).toBe('');
    await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect((await readEntity(h.ctx.dataRepoRoot, 'attachment', at)).body).toBe('Hochzeit Otto u. Anna\n');
    expect((await h.call('update_attachment_transcription', { attachment_id: 'AT-01KS0000000000000000000000', transcription: 'x', _provenance: PROV })).ok).toBe(false);
  });
});

describe('update_evidence_attachments', () => {
  it('replaces an evidence item’s attachment list', async () => {
    const h = await makeHarness();
    try {
      const up = await h.call('upload_attachment', { filename: 'a.png', content_base64: TINY_PNG.toString('base64') });
      const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
      const ca = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: ca.body.request_id, human_reasoning: 'ok' });
      const src = await h.call('create_source', { title: 'Testament', source_type: 'notarial_record', _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: src.body.request_id, human_reasoning: 'ok' });
      const sid = ((await h.call('query', { type: 'source' })).body.rows as Array<{ id: string }>)[0]!.id;
      const ev = await h.call('create_evidence', { target_source_id: sid, statement: 'Names his nieces.', surety: 'high', _provenance: PROV });
      expect(ev.ok, JSON.stringify(ev.body)).toBe(true);
      await h.call('approve_staged_write', { staged_request_id: ev.body.request_id, human_reasoning: 'ok' });
      const fm = (await readEntity(h.ctx.dataRepoRoot, 'source', sid)).frontmatter as unknown as { evidence: Array<{ id: string; attachment_ids?: string[] }> };
      const evId = fm.evidence[0]!.id;
      const r = await h.call('update_evidence_attachments', { source_id: sid, evidence_id: evId, attachment_ids: [attachment_id], _provenance: PROV });
      expect(r.ok, JSON.stringify(r.body)).toBe(true);
      await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
      const after = (await readEntity(h.ctx.dataRepoRoot, 'source', sid)).frontmatter as unknown as { evidence: Array<{ attachment_ids?: string[] }> };
      expect(after.evidence[0]!.attachment_ids).toEqual([attachment_id]);
    } finally {
      await h.close();
    }
  });
});

describe('update_source_attachments', () => {
  it('unlinks a file from a source (the attachment record stays)', async () => {
    const h = await makeHarness();
    try {
      const up = await h.call('upload_attachment', { filename: 'a.png', content_base64: TINY_PNG.toString('base64') });
      const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
      const ca = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: ca.body.request_id, human_reasoning: 'ok' });
      const src = await h.call('create_source', { title: 'Testament', source_type: 'notarial_record', _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: src.body.request_id, human_reasoning: 'ok' });
      const sid = ((await h.call('query', { type: 'source' })).body.rows as Array<{ id: string }>)[0]!.id;
      const at = await h.call('attach_to_entity', { target_entity: sid, attachment_id, role: 'other', _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: at.body.request_id, human_reasoning: 'ok' });
      const r = await h.call('update_source_attachments', { source_id: sid, edits: [{ attachment_id, remove: true }], _provenance: PROV });
      expect(r.ok, JSON.stringify(r.body)).toBe(true);
      await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
      const fm = (await readEntity(h.ctx.dataRepoRoot, 'source', sid)).frontmatter as unknown as { attachments?: unknown[] };
      expect(fm.attachments ?? []).toEqual([]);
      expect((await h.call('get_entity', { id: attachment_id })).ok).toBe(true);
    } finally {
      await h.close();
    }
  });
});

describe('update_attachment_translation', () => {
  it('each language is its own Markdown file, listed on the attachment; empty removes it', async () => {
    const h = await makeHarness();
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    try {
      const up = await h.call('upload_attachment', { filename: 't.png', content_base64: TINY_PNG.toString('base64') });
      const { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename } = up.body;
      const ca = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, original_filename, _provenance: PROV });
      await h.call('approve_staged_write', { staged_request_id: ca.body.request_id, human_reasoning: 'ok' });
      const at = attachment_id as string;
      const post = (payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: '/api/update_attachment_translation', headers: UI, payload: { ...payload, direct_execute: true } });

      expect((await post({ attachment_id: at, language: 'en', translation: '# Will\n\nIn the name of the Lord, amen.' })).statusCode).toBe(200);
      expect((await post({ attachment_id: at, language: 'de', translation: 'Im Namen des Herrn, amen.' })).statusCode).toBe(200);
      const fm = (await readEntity(h.ctx.dataRepoRoot, 'attachment', at)).frontmatter as unknown as { translations: Array<{ language: string; path: string }> };
      expect(fm.translations.map((t) => [t.language, t.path])).toEqual([
        ['de', `translations/${at}/de.md`],
        ['en', `translations/${at}/en.md`],
      ]);
      const { readFile, stat } = await import('node:fs/promises');
      expect(await readFile(`${h.ctx.dataRepoRoot}/translations/${at}/en.md`, 'utf8')).toBe('# Will\n\nIn the name of the Lord, amen.\n');

      const get = await app.inject({ method: 'GET', url: `/api/attachments/${at}/translations/en` });
      expect(get.json()).toMatchObject({ language: 'en', text: '# Will\n\nIn the name of the Lord, amen.\n' });
      expect((await h.call('get_attachment_translation', { attachment_id: at, language: 'de' })).body).toMatchObject({ text: 'Im Namen des Herrn, amen.\n' });

      // An agent's translation is a proposal.
      const prop = await h.call('update_attachment_translation', { attachment_id: at, language: 'en', translation: 'Changed', _provenance: PROV });
      expect(prop.ok).toBe(true);
      expect(await readFile(`${h.ctx.dataRepoRoot}/translations/${at}/en.md`, 'utf8')).toMatch(/^# Will/);

      // Remove German: the file goes, the list shrinks.
      expect((await post({ attachment_id: at, language: 'de', translation: '' })).statusCode).toBe(200);
      await expect(stat(`${h.ctx.dataRepoRoot}/translations/${at}/de.md`)).rejects.toThrow();
      const after = (await readEntity(h.ctx.dataRepoRoot, 'attachment', at)).frontmatter as unknown as { translations: Array<{ language: string }> };
      expect(after.translations.map((t) => t.language)).toEqual(['en']);
      expect((await post({ attachment_id: at, language: 'English', translation: 'x' })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: `/api/attachments/${at}/translations/de` })).statusCode).toBe(404);
    } finally {
      await app.close();
      await h.close();
    }
  });
});
