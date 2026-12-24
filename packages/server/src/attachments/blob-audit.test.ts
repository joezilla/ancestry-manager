import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BlobUnavailableError,
  auditBlobs,
  blobKey,
  createCachedBlobStore,
  createLocalBlobStore,
  deleteUnreferencedBlobs,
  findUnreferencedBlobs,
  git,
  type BlobStore,
} from '@ancestry-manager/core';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';

/**
 * Story 26.4 — blob audit and GC on a real repo and a real local store, with
 * records made through the real upload → create_attachment → approve flow.
 */

const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
      'hex',
    ),
    Buffer.from([n]),
  ]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

describe('blob audit and GC (Story 26.4)', () => {
  let h: Harness;
  let blobDir: string;
  let store: BlobStore;

  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-audit-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
  });
  afterEach(async () => {
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });

  const ctx = () => ({ dataRepoRoot: h.ctx.dataRepoRoot, index: h.ctx.index, blobStore: store });

  async function upload(b: Buffer, name: string) {
    const up = await h.call('upload_attachment', { filename: name, content_base64: b.toString('base64') });
    expect(up.ok, JSON.stringify(up.body)).toBe(true);
    return up.body;
  }
  async function stage(up: Record<string, unknown>) {
    const { attachment_id, kind, mime, sha256, size_bytes } = up;
    const r = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(r.ok, JSON.stringify(r.body)).toBe(true);
    return r.body.request_id as string;
  }
  async function record(b: Buffer, name: string): Promise<string> {
    const up = await upload(b, name);
    const res = await h.call('approve_staged_write', { staged_request_id: await stage(up), human_reasoning: 'ok' });
    expect(res.ok, JSON.stringify(res.body)).toBe(true);
    return up.attachment_id as string;
  }

  async function seed() {
    const a = PNG(1); // referenced by a record
    const orphan = PNG(2); // uploaded, record never committed (a crash between put and commit)
    const staged = PNG(3); // referenced by an open proposal only
    const shared = PNG(4); // two records, one blob
    const gone = PNG(5); // record whose blob vanished
    const idA = await record(a, 'a.png');
    await upload(orphan, 'orphan.png');
    await stage(await upload(staged, 'staged.png'));
    const s1 = await record(shared, 's1.png');
    const s2 = await record(shared, 's2.png');
    const idGone = await record(gone, 'gone.png');
    await store.delete(sha(gone));
    return { a, orphan, staged, shared, gone, idA, s1, s2, idGone };
  }

  it('reports missing, unreferenced (incl. a put-then-crash orphan), shared and size-mismatched blobs; never changes anything', async () => {
    const s = await seed();
    const report = await auditBlobs(ctx());
    expect(report.missing_blobs).toEqual([{ attachment_id: s.idGone, sha256: sha(s.gone) }]);
    expect(report.unreferenced_blobs.map((b) => b.sha256)).toEqual([sha(s.orphan)]);
    expect(report.shared_blobs).toEqual([{ sha256: sha(s.shared), attachment_ids: [s.s1, s.s2].sort() }]);
    expect(report.size_mismatches).toEqual([]);
    expect(report.totals).toMatchObject({ records: 4, blob_records: 4, staged_references: 1 });
    expect(await store.has(sha(s.orphan))).toBe(true);

    // A stored copy of the wrong size, and (with verify) damaged bytes.
    await writeFile(path.join(blobDir, blobKey(sha(s.a))), Buffer.concat([s.a, Buffer.from('!')]));
    const again = await auditBlobs(ctx(), { verify: true });
    expect(again.size_mismatches).toEqual([{ attachment_id: s.idA, sha256: sha(s.a), record_size: s.a.length, stored_size: s.a.length + 1 }]);
    expect(again.corrupt_blobs?.map((c) => c.sha256)).toEqual([sha(s.a)]);
  });

  it('unreferenced blobs are deletable only after the grace period', async () => {
    const s = await seed();
    const fresh = await findUnreferencedBlobs(ctx());
    expect(fresh.deletable).toEqual([]);
    expect(fresh.within_grace.map((b) => b.sha256)).toEqual([sha(s.orphan)]);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((b) => b.sha256)).toEqual([sha(s.orphan)]);
    expect(later.deletable[0]?.age_days).toBeGreaterThanOrEqual(7);
  });

  it('deletion needs confirmed: true, re-checks every blob now, skips referenced ones and commits a report', async () => {
    const s = await seed();
    await expect(deleteUnreferencedBlobs({ ...ctx(), validator: h.ctx.validator }, { sha256s: [sha(s.orphan)], confirmed: false })).rejects.toThrow(/confirmed/);
    const result = await deleteUnreferencedBlobs(
      { ...ctx(), validator: h.ctx.validator, identity: { name: 'Test User', email: 'test@example.com' } },
      { sha256s: [sha(s.orphan), sha(s.a), sha(s.staged), 'f'.repeat(64), 'nope'], confirmed: true, now: () => Date.now() + 8 * DAY },
    );
    expect(result.deleted).toEqual([{ sha256: sha(s.orphan), size: s.orphan.length }]);
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { sha256: sha(s.a), reason: 'referenced' },
        { sha256: sha(s.staged), reason: 'referenced' },
        { sha256: 'f'.repeat(64), reason: 'not_stored' },
        { sha256: 'nope', reason: 'invalid' },
      ]),
    );
    expect(await store.has(sha(s.orphan))).toBe(false);
    expect(await store.has(sha(s.a))).toBe(true);
    expect(await store.has(sha(s.staged))).toBe(true);
    const reportText = await readFile(path.join(h.ctx.dataRepoRoot, result.report_path!), 'utf8');
    expect(reportText).toContain(sha(s.orphan));
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%s'])).toContain('deleted 1 unreferenced blobs');
  });

  it('a blob deleted too early is refused (within the grace period)', async () => {
    const s = await seed();
    const result = await deleteUnreferencedBlobs({ ...ctx(), validator: h.ctx.validator }, { sha256s: [sha(s.orphan)], confirmed: true });
    expect(result.deleted).toEqual([]);
    expect(result.skipped).toEqual([{ sha256: sha(s.orphan), reason: 'within_grace' }]);
    expect(result.report_path).toBeUndefined();
  });

  it('blobs waiting in the outbox count as referenced (they exist only on this machine)', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-audit-outbox-'));
    try {
      const inner = await createLocalBlobStore({ dir: path.join(root, 'remote') });
      let offline = true;
      const remote: BlobStore = {
        ...inner,
        driver: inner.driver,
        put: async (r, d, o) => {
          if (offline) throw new BlobUnavailableError('offline (test)');
          return inner.put(r, d, o);
        },
      };
      const cached = await createCachedBlobStore(remote, { cacheDir: path.join(root, 'cache'), outboxDir: path.join(root, 'outbox'), maxBytes: 1 << 20 });
      const q = PNG(9);
      expect(await cached.put({ sha256: sha(q), size: q.length }, Readable.from([q]))).toBe('stored');
      offline = false;
      const report = await auditBlobs({ dataRepoRoot: h.ctx.dataRepoRoot, index: h.ctx.index, blobStore: cached });
      expect(report.unreferenced_blobs).toEqual([]);
      expect(report.totals.queued).toBe(1);
      await cached.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('MCP: audit_blobs and find_unreferenced_attachments are read-only tools; there is no delete tool', async () => {
    const s = await seed();
    const audit = await h.call('audit_blobs', {});
    expect(audit.ok, JSON.stringify(audit.body)).toBe(true);
    expect((audit.body.unreferenced_blobs as Array<{ sha256: string }>).map((b) => b.sha256)).toEqual([sha(s.orphan)]);
    const found = await h.call('find_unreferenced_attachments', { grace_days: 0 });
    expect((found.body.deletable as Array<{ sha256: string }>).map((b) => b.sha256)).toEqual([sha(s.orphan)]);
    const tools = (await h.client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(['audit_blobs', 'find_unreferenced_attachments']));
    expect(tools.some((t) => /delete.*(blob|unreferenced)/.test(t))).toBe(false);
    expect((await h.call('audit_blobs', { bogus: 1 })).ok).toBe(false);
  });
});

describe('blob MCP tools without a store (Story 26.4)', () => {
  it('say there is nothing to audit', async () => {
    const h = await makeHarness();
    try {
      const r = await h.call('audit_blobs', {});
      expect(r.ok).toBe(false);
      expect(String(r.body.detail)).toContain('no blob store is configured');
    } finally {
      await h.close();
    }
  });
});
