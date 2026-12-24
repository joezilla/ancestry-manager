import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FormData from 'form-data';
import { BlobUnavailableError, auditBlobs, scanEntityFiles, blobKey, createLocalBlobStore, findUnreferencedBlobs, parseStagingFile, readEntity, type BlobStore } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { ERROR_TYPES } from '../problem-details.js';
import { buildMinimalPdf } from '../attachments/test-pdf-fixture.js';

/**
 * Story 26.4 — attachments in the blob store, end to end on a real temp repo
 * and a real local-driver store: upload (HTTP and MCP) → create_attachment →
 * approve → serve / thumbnail; reject never deletes a blob; text stays in git.
 */

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

describe('attachments in the blob store (Story 26.4)', () => {
  let h: Harness;
  let app: FastifyInstance;
  let blobDir: string;
  let store: BlobStore;

  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-blobatt-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });

  const files = async (rel: string): Promise<string[]> => readdir(path.join(h.ctx.dataRepoRoot, rel)).catch(() => []);

  async function approve(r: { ok: boolean; body: Record<string, unknown> }) {
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
  }

  it('HTTP upload goes to the store: no file under attachments/, no temp file left, storage blob in the response', async () => {
    const form = new FormData();
    form.append('file', PNG, { filename: 'scan.png', contentType: 'image/png' });
    const res = await app.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: form.getHeaders() });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body).toMatchObject({ storage: 'blob', sha256: sha(PNG), size_bytes: PNG.length, kind: 'img' });
    expect(body.local_path).toBeUndefined();
    expect(body.image_local_path).toBeUndefined();
    expect(await store.has(sha(PNG))).toBe(true);
    expect(await files('attachments/img')).toEqual([]);
    expect(await files('.ancestry-manager-state/upload-tmp')).toEqual([]);
  });

  it('text uploads stay in git even with a store (owner decision)', async () => {
    const text = Buffer.from('Transcript of a synthetic letter.\n');
    const up = await h.call('upload_attachment', { filename: 'letter.txt', content_base64: text.toString('base64'), mime: 'text/plain' });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    expect(up.body).toMatchObject({ storage: 'git', kind: 'text' });
    expect(typeof up.body.local_path).toBe('string');
    expect(await store.has(sha(text))).toBe(false);
    const { attachment_id, kind, mime, local_path, sha256, size_bytes } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, storage: 'git', local_path, sha256, size_bytes, _provenance: PROV }));
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).frontmatter;
    expect(fm).toMatchObject({ schema_version: 2, storage: 'git', local_path });
  });

  it('MCP upload → create_attachment → approve writes a v2 blob record that serve_attachment streams (ETag = sha256, 304 on match)', async () => {
    const up = await h.call('upload_attachment', { filename: 'portrait.png', content_base64: PNG.toString('base64') });
    expect(up.body.storage).toBe('blob');
    const { attachment_id, kind, mime, sha256, size_bytes, original_filename } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, original_filename, _provenance: PROV }));
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).frontmatter as Record<string, unknown>;
    expect(fm).toMatchObject({ schema_version: 2, storage: 'blob', sha256: sha(PNG), size_bytes: PNG.length });
    expect(fm.local_path).toBeUndefined();

    const served = await app.inject({ method: 'GET', url: `/api/serve_attachment/${String(attachment_id)}` });
    expect(served.statusCode).toBe(200);
    expect(served.rawPayload.equals(PNG)).toBe(true);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['etag']).toBe(`"${sha(PNG)}"`);
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    const again = await app.inject({ method: 'GET', url: `/api/serve_attachment/${String(attachment_id)}`, headers: { 'if-none-match': `"${sha(PNG)}"` } });
    expect(again.statusCode).toBe(304);
  });

  it('create_attachment refuses a blob that is not in the store, or a blob with a local_path', async () => {
    const missing = Buffer.from('never uploaded');
    const r = await h.call('create_attachment', { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X', kind: 'img', mime: 'image/png', sha256: sha(missing), size_bytes: missing.length, _provenance: PROV });
    expect(r.ok).toBe(false);
    expect(String(r.body.detail)).toContain('not found in the blob store');
    const r2 = await h.call('create_attachment', { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y', kind: 'img', mime: 'image/png', storage: 'blob', local_path: 'attachments/img/x.png', sha256: sha(PNG), size_bytes: PNG.length, _provenance: PROV });
    expect(r2.ok).toBe(false);
    expect(String(r2.body.detail)).toContain('no local_path');
  });

  it('a blob PDF gets its text extracted and a thumbnail rendered from the store', async () => {
    const pdf = buildMinimalPdf(['Synthetic parish register page']);
    const up = await h.call('upload_attachment', { filename: 'register.pdf', content_base64: pdf.toString('base64'), mime: 'application/pdf' });
    expect(up.body.storage).toBe('blob');
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV }));
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).frontmatter as Record<string, unknown>;
    expect(fm.extraction_status).toBe('succeeded');
    const thumb = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${String(attachment_id)}` });
    expect(thumb.statusCode, thumb.body).toBe(200);
    expect(thumb.headers['content-type']).toContain('image/png');
    expect(await files('.ancestry-manager-state/tmp')).toEqual([]);
  });

  it('bulk reject never deletes a blob (another record may share it)', async () => {
    const up = await h.call('upload_attachment', { filename: 'reject-me.png', content_base64: PNG.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    const staged = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const r = await app.inject({
      method: 'POST',
      url: '/api/bulk_reject_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [staged.body.request_id], human_reasoning: 'not needed' },
    });
    expect(r.statusCode, r.body).toBe(200);
    const item = (r.json() as { per_item: Array<{ status: string; binary_unlinked?: unknown }> }).per_item[0];
    expect(item).toMatchObject({ status: 'rejected', binary_unlinked: 'not_applicable' });
    expect(await store.has(sha(PNG))).toBe(true);
  });

  it('a record whose blob vanished answers blob_missing (500), pointing at blobs:audit', async () => {
    const up = await h.call('upload_attachment', { filename: 'gone.png', content_base64: PNG.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV }));
    await store.delete(sha(PNG));
    const served = await app.inject({ method: 'GET', url: `/api/serve_attachment/${String(attachment_id)}` });
    expect(served.statusCode).toBe(500);
    expect((served.json() as { type: string; detail: string }).type).toBe(ERROR_TYPES.blob_missing);
    expect((served.json() as { detail: string }).detail).toContain('blobs:audit');
  });

  it('an unreachable store during create_attachment validation is blob_unavailable (503), not a 500', async () => {
    const realStat = store.stat.bind(store);
    store.stat = async () => {
      throw new BlobUnavailableError('blob store head failed (TimeoutError)');
    };
    try {
      const r = await h.call('create_attachment', { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Z', kind: 'img', mime: 'image/png', sha256: sha(PNG), size_bytes: PNG.length, _provenance: PROV });
      expect(r.ok).toBe(false);
      expect(r.body).toMatchObject({ type: ERROR_TYPES.blob_unavailable, status: 503 });
    } finally {
      store.stat = realStat;
    }
  });

  it('a damaged blob read through a real reader (thumbnail) answers blob_integrity (500)', async () => {
    const pdf = buildMinimalPdf(['Synthetic page to damage']);
    const up = await h.call('upload_attachment', { filename: 'damaged.pdf', content_base64: pdf.toString('base64'), mime: 'application/pdf' });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV }));
    // Same size, one byte flipped: only the hash can tell.
    const damaged = Buffer.from(pdf);
    damaged[damaged.length - 2] = damaged[damaged.length - 2]! ^ 0xff;
    await writeFile(path.join(blobDir, blobKey(sha(pdf))), damaged);
    const res = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${String(attachment_id)}` });
    expect(res.statusCode).toBe(500);
    expect((res.json() as { type: string }).type).toBe(ERROR_TYPES.blob_integrity);
  });

  it('create_attachment refuses a kind or MIME that does not match the stored bytes (a stored PDF cannot become an image)', async () => {
    const pdf = buildMinimalPdf(['Synthetic document']);
    const up = await h.call('upload_attachment', { filename: 'doc.pdf', content_base64: pdf.toString('base64'), mime: 'application/pdf' });
    expect(up.body).toMatchObject({ storage: 'blob', kind: 'doc', mime: 'application/pdf' });
    const { attachment_id, sha256, size_bytes } = up.body;
    const r = await h.call('create_attachment', { attachment_id, kind: 'img', mime: 'image/png', sha256, size_bytes, _provenance: PROV });
    expect(r.ok).toBe(false);
    expect(String(r.body.detail)).toContain('the stored file is application/pdf');
    const r2 = await h.call('create_attachment', { attachment_id, kind: 'doc', mime: 'image/png', sha256, size_bytes, _provenance: PROV });
    expect(r2.ok).toBe(false);
    const ok = await h.call('create_attachment', { attachment_id, kind: 'doc', mime: 'application/pdf', sha256, size_bytes, _provenance: PROV });
    expect(ok.ok, JSON.stringify(ok.body)).toBe(true);
  });

  it('approve refuses to commit a blob record whose blob vanished after the proposal', async () => {
    const up = await h.call('upload_attachment', { filename: 'vanish.png', content_base64: PNG.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    const staged = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    await store.delete(sha(PNG));
    const res = await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
    expect(res.ok).toBe(false);
    await expect(readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).rejects.toThrow();
  });

  it('approve re-checks the blob even when a result was prepared (before the lock) while it was still there', async () => {
    const bytes = Buffer.concat([PNG, Buffer.from([9])]);
    const up = await h.call('upload_attachment', { filename: 'prepared.png', content_base64: bytes.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    const staged = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const def = buildDefaultRegistry().get('create_attachment')!;
    await def.prepareApply!({ attachment_id, kind, mime, storage: 'blob', sha256, size_bytes, created_by: 'agent' } as never, h.ctx);
    await store.delete(sha(bytes)); // gone after prepare; approve's own prepare now fails and the stale result remains
    const res = await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
    expect(res.ok).toBe(false);
    await expect(readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).rejects.toThrow();
  });

  it('crash between store.put and the record commit: no record points at a missing blob, and the orphan is protected by the grace period', async () => {
    const bytes = Buffer.concat([PNG, Buffer.from([7])]);
    const up = await h.call('upload_attachment', { filename: 'crash.png', content_base64: bytes.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    expect(await store.has(sha(bytes))).toBe(true); // put happened
    const staged = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
    const validate = h.ctx.validator.validate.bind(h.ctx.validator);
    h.ctx.validator.validate = (() => {
      throw new Error('injected crash after put, before commit');
    }) as typeof h.ctx.validator.validate;
    try {
      const res = await h.call('approve_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'ok' });
      expect(res.ok).toBe(false);
    } finally {
      h.ctx.validator.validate = validate;
    }
    await expect(readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).rejects.toThrow();
    const ctx = { dataRepoRoot: h.ctx.dataRepoRoot, blobStore: store };
    const report = await auditBlobs(ctx);
    expect(report.missing_blobs).toEqual([]);
    expect(report.unreferenced_blobs).toEqual([]); // the proposal is still open
    const rej = await h.call('reject_staged_write', { staged_request_id: staged.body.request_id, human_reasoning: 'gave up' });
    expect(rej.ok, JSON.stringify(rej.body)).toBe(true);
    const found = await findUnreferencedBlobs(ctx);
    expect(found.deletable).toEqual([]);
    expect(found.within_grace.map((b) => b.sha256)).toEqual([sha(bytes)]);
  });

  it('a blob record read on a server with no store configured answers a clear "No blob store configured" problem', async () => {
    const pdf = buildMinimalPdf(['Synthetic page, no store']);
    const up = await h.call('upload_attachment', { filename: 'nostore.pdf', content_base64: pdf.toString('base64'), mime: 'application/pdf' });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV }));
    delete (h.ctx as { blobStore?: BlobStore }).blobStore;
    const res = await app.inject({ method: 'GET', url: `/api/attachment_thumbnail/${String(attachment_id)}` });
    expect(res.statusCode).toBe(500);
    expect((res.json() as { title: string }).title).toBe('No blob store configured');
  });

  it('Story 26.4b inbox flow: create_attachment + create_source + attach_to_entity in one batch apply in order, even when approved out of order', async () => {
    const bytes = Buffer.concat([PNG, Buffer.from([42])]);
    const up = await h.call('upload_attachment', { filename: 'inbox.png', content_base64: bytes.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes, batch_id } = up.body;
    const sourceId = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0S';
    const att = await h.call('create_attachment', { attachment_id, kind, mime, storage: 'blob', sha256, size_bytes, _batch_id: batch_id, _provenance: PROV });
    expect(att.ok, JSON.stringify(att.body)).toBe(true);
    const link = await h.call('attach_to_entity', { target_entity: sourceId, attachment_id, role: 'primary_scan', _batch_id: batch_id, _provenance: PROV });
    expect(link.ok, JSON.stringify(link.body)).toBe(true);
    const src = await h.call('create_source', { source_id: sourceId, _batch_id: batch_id, _provenance: PROV });
    expect(src.ok, JSON.stringify(src.body)).toBe(true);
    const res = await app.inject({
      method: 'POST',
      url: '/api/bulk_approve_staged_writes',
      headers: { 'content-type': 'application/json' },
      payload: { staged_request_ids: [link.body.request_id, src.body.request_id, att.body.request_id], human_reasoning: 'inbox' },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as { per_item: Array<{ status: string }> }).per_item.map((i) => i.status)).toEqual(['approved', 'approved', 'approved']);
    const source = (await readEntity(h.ctx.dataRepoRoot, 'source', sourceId)).frontmatter as { attachments?: Array<{ attachment_id: string; role?: string }>; image_local_path?: string };
    expect(source.attachments).toEqual([expect.objectContaining({ attachment_id, role: 'primary_scan' })]);
    expect(source.image_local_path).toBeUndefined();
    expect((await readEntity(h.ctx.dataRepoRoot, 'attachment', String(attachment_id))).frontmatter).toMatchObject({ storage: 'blob', schema_version: 2 });
  });

  it('Story 26.4b: attach_to_entity accepts direct_execute from the web app (blob portrait upload)', async () => {
    const bytes = Buffer.concat([PNG, Buffer.from([43])]);
    const up = await h.call('upload_attachment', { filename: 'portrait.png', content_base64: bytes.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes } = up.body;
    const person = await h.call('create_person', { display_name: 'Synthetic Person', _provenance: PROV });
    expect(person.ok, JSON.stringify(person.body)).toBe(true);
    await approve(person);
    const personFile = ((await scanEntityFiles(h.ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).find((f) => f.startsWith('P-'))!;
    const personId = personFile.replace(/\.md$/, '');
    const json = { 'content-type': 'application/json', 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-reasoning-edit-v1' };
    const created = await app.inject({ method: 'POST', url: '/api/create_attachment', headers: json, payload: { attachment_id, kind, mime, storage: 'blob', sha256, size_bytes, direct_execute: true } });
    expect(created.statusCode, created.body).toBeLessThan(300);
    const attached = await app.inject({ method: 'POST', url: '/api/attach_to_entity', headers: json, payload: { target_entity: personId, attachment_id, role: 'portrait', direct_execute: true } });
    expect(attached.statusCode, attached.body).toBeLessThan(300);
    const fm = (await readEntity(h.ctx.dataRepoRoot, 'person', personId)).frontmatter as { attachments?: Array<{ attachment_id: string; role?: string }> };
    expect(fm.attachments).toEqual([expect.objectContaining({ attachment_id, role: 'portrait' })]);
  });

  it('an empty upload is refused instead of leaving an orphan that can never be referenced', async () => {
    const form = new FormData();
    form.append('file', Buffer.alloc(0), { filename: 'empty.ged', contentType: 'text/vnd.familysearch.gedcom' });
    const res = await app.inject({ method: 'POST', url: '/api/upload_attachment', payload: form.getBuffer(), headers: form.getHeaders() });
    expect(res.statusCode, res.body).toBe(400);
    expect((res.json() as { detail: string }).detail).toContain('empty');
    expect(await files('.ancestry-manager-state/upload-tmp')).toEqual([]);
  });
});

describe('no store configured (Story 26.4 review)', () => {
  it('a staged create_attachment payload has no storage key — byte-for-byte as before', async () => {
    const h = await makeHarness();
    try {
      const up = await h.call('upload_attachment', { filename: 'plain.png', content_base64: PNG.toString('base64') });
      expect(up.body.storage).toBe('git');
      const { attachment_id, kind, mime, local_path, sha256, size_bytes } = up.body;
      const staged = await h.call('create_attachment', { attachment_id, kind, mime, local_path, sha256, size_bytes, _provenance: PROV });
      expect(staged.ok, JSON.stringify(staged.body)).toBe(true);
      const files = (await readdir(path.join(h.ctx.dataRepoRoot, 'staging'), { recursive: true })).filter((f) => f.endsWith(`${String(staged.body.request_id)}.md`));
      expect(files).toHaveLength(1);
      const { frontmatter } = parseStagingFile(await readFile(path.join(h.ctx.dataRepoRoot, 'staging', files[0]!), 'utf8'));
      expect(frontmatter.payload as Record<string, unknown>).not.toHaveProperty('storage');
    } finally {
      await h.close();
    }
  });
});
