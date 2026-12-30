import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalBlobStore, getEntityRow, git, scanEntityFiles, type BlobStore } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/**
 * Story 32.7 — the Storage maintenance screen names what it lists: the audit
 * names attachments and the records that use them; unused files carry their
 * last file name and last user from history; one file can be viewed and checked.
 */

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

describe('storage maintenance names (Story 32.7)', () => {
  let h: Harness;
  let app: FastifyInstance;
  let blobDir: string;
  let store: BlobStore;

  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-names-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
    await git(h.ctx.dataRepoRoot, ['config', 'user.name', 'Test User']);
    await git(h.ctx.dataRepoRoot, ['config', 'user.email', 'test@example.com']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
  });
  afterEach(async () => {
    await app.close();
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });

  async function approve(r: { ok: boolean; body: Record<string, unknown> }) {
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    const res = await h.call('approve_staged_write', { staged_request_id: r.body.request_id, human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
  }

  /** Upload a file, make its attachment record and attach it to a new source. */
  async function attachedFile(bytes: Buffer, filename: string, title: string): Promise<{ attachmentId: string; sourceId: string }> {
    const up = await h.call('upload_attachment', { filename, content_base64: bytes.toString('base64') });
    const { attachment_id, kind, mime, sha256, size_bytes, original_filename } = up.body;
    await approve(await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, original_filename, _provenance: PROV }));
    const before = new Set((await scanEntityFiles(h.ctx.dataRepoRoot, 'source')).files.map((f) => f.id));
    await approve(await h.call('create_source', { title, _provenance: PROV }));
    const sourceId = (await scanEntityFiles(h.ctx.dataRepoRoot, 'source')).files.map((f) => f.id).find((id) => !before.has(id))!;
    await approve(await h.call('attach_to_entity', { target_entity: sourceId, attachment_id, role: 'primary_scan', _provenance: PROV }));
    return { attachmentId: String(attachment_id), sourceId };
  }

  it('attachments are named by their file name in the index', async () => {
    const { attachmentId } = await attachedFile(PNG, 'letter-scan.png', 'Letter from Anna Vogel, 1902');
    expect(getEntityRow(h.ctx.index, attachmentId)?.display_name).toBe('letter-scan.png');
  });

  it('the audit names a missing file and the records that use it', async () => {
    const { attachmentId, sourceId } = await attachedFile(PNG, 'letter-scan.png', 'Letter from Anna Vogel, 1902');
    await store.delete(sha(PNG));
    const res = await app.inject({ method: 'GET', url: '/api/blobs/audit' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { missing_blobs: Array<{ attachment_id: string }>; attachments: Record<string, { name: string; used_by: Array<{ id: string; type: string; display_name: string; role: string }> }> };
    expect(body.missing_blobs.map((m) => m.attachment_id)).toEqual([attachmentId]);
    expect(body.attachments[attachmentId]).toEqual({
      name: 'letter-scan.png',
      used_by: [{ id: sourceId, type: 'source', display_name: 'Letter from Anna Vogel, 1902', role: 'primary_scan' }],
    });
  });

  it('an unused file carries its last name, when it stopped being used, and the record it was attached to', async () => {
    const { attachmentId, sourceId } = await attachedFile(PNG, 'letter-scan.png', 'Letter from Anna Vogel, 1902');
    // The attachment record goes away (the source still lists it).
    const rec = (await scanEntityFiles(h.ctx.dataRepoRoot, 'attachment')).files.find((f) => f.id === attachmentId)!;
    await git(h.ctx.dataRepoRoot, ['rm', '-q', rec.relPath]);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: remove the attachment record']);

    const res = await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { within_grace: Array<{ sha256: string; recently_used?: boolean }>; last_known: Record<string, Record<string, unknown>> };
    // Used until just now: kept through the grace period, but already described.
    expect(body.within_grace).toMatchObject([{ sha256: sha(PNG), recently_used: true }]);
    const k = body.last_known[sha(PNG)]!;
    expect(k).toMatchObject({ attachment_id: attachmentId, original_filename: 'letter-scan.png', mime: 'image/png', kind: 'img' });
    expect(typeof k['unused_since']).toBe('string');
    expect(k['last_used_by']).toEqual({ id: sourceId, type: 'source', display_name: 'Letter from Anna Vogel, 1902', deleted: false });
  });

  it('a file history knows nothing about has no last_known entry', async () => {
    const orphan = Buffer.from('an upload no record ever used');
    await store.put({ sha256: sha(orphan), size: orphan.length }, Readable.from([orphan]));
    const body = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { within_grace: Array<{ sha256: string }>; last_known: Record<string, unknown> };
    expect(body.within_grace.map((b) => b.sha256)).toEqual([sha(orphan)]);
    expect(body.last_known).toEqual({});
  });

  it('says when the data repo is off main (files used only on main look unused there)', async () => {
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    expect(((await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { off_main_branch: string | null }).off_main_branch).toBeNull();
    const main = (await git(h.ctx.dataRepoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (main !== 'main') await git(h.ctx.dataRepoRoot, ['branch', '-m', main, 'main']);
    await git(h.ctx.dataRepoRoot, ['checkout', '-q', '-b', 'trying-things']);
    expect(((await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { off_main_branch: string | null }).off_main_branch).toBe('trying-things');
  });

  it('views one stored file (sniffed type, inline only from the allow-list) and checks its contents', async () => {
    await store.put({ sha256: sha(PNG), size: PNG.length }, Readable.from([PNG]));
    const view = await app.inject({ method: 'GET', url: `/api/blobs/content/${sha(PNG)}` });
    expect(view.statusCode).toBe(200);
    expect(view.headers['content-type']).toBe('image/png');
    expect(view.headers['x-content-type-options']).toBe('nosniff');
    expect(view.rawPayload.equals(PNG)).toBe(true);

    const html = Buffer.from('<html><script>alert(1)</script></html>');
    await store.put({ sha256: sha(html), size: html.length }, Readable.from([html]));
    const risky = await app.inject({ method: 'GET', url: `/api/blobs/content/${sha(html)}` });
    expect(risky.headers['content-type']).toBe('application/octet-stream');
    expect(String(risky.headers['content-disposition'])).toMatch(/^attachment/);

    expect((await app.inject({ method: 'GET', url: '/api/blobs/content/NOTAHASH' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/blobs/content/${'0'.repeat(64)}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/blobs/content/${sha(PNG)}`, headers: { host: 'evil.example' } })).statusCode).toBe(403);

    expect((await app.inject({ method: 'GET', url: `/api/blobs/verify/${sha(PNG)}` })).json()).toEqual({ sha256: sha(PNG), ok: true, size: PNG.length });
    expect((await app.inject({ method: 'GET', url: `/api/blobs/verify/${'0'.repeat(64)}` })).json()).toMatchObject({ ok: false, problem: 'not_stored' });
  });
});
