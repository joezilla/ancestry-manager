import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ENTITY_DIRECTORIES,
  auditBlobs,
  createLocalBlobStore,
  entityRelPath,
  findUnreferencedBlobs,
  git,
  newFrontmatterBase,
  rebuildIndex,
  scanEntityFiles,
  writeEntityFile,
  writeRepoLayout,
  type BlobStore,
  type EntityType,
} from '@ancestry-manager/core';
import { makeHarness, PROV, type Harness } from './mcp-tools/test-harness.js';
import { resumePendingExtractions } from './attachments/extraction-resume.js';
import { loadPerson } from './routes/tree-neighborhood.js';
import { disposeQuality, getQuality } from './quality/compute.js';

/**
 * Story 26.6 — server-side folder readers in both layouts: the blob audit
 * (which feeds GC), startup extraction resume, the tree and quality loaders,
 * and writes after the reshard.
 */

const NOW = '2026-12-19T12:00:00.000Z';
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082',
      'hex',
    ),
    Buffer.from([n]),
  ]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** Move every flat entity file into its bucket, write the marker and commit (what 26.7 stage C will do). */
async function reshard(root: string): Promise<void> {
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
    for (const f of (await scanEntityFiles(root, type)).files) {
      if (f.layout !== 'flat') continue;
      const to = path.join(root, ...entityRelPath(type, f.id, 'bucketed-v1').split('/'));
      await mkdir(path.dirname(to), { recursive: true });
      await rename(f.absPath, to);
    }
  }
  await writeRepoLayout(root, 'bucketed-v1');
  await git(root, ['add', '-A']);
  await git(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'reshard']);
}

describe('server readers across layouts (Story 26.6)', () => {
  let h: Harness;
  let blobDir: string;
  let store: BlobStore;
  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'layout-266-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
  });
  afterEach(async () => {
    disposeQuality(h.ctx);
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });
  const root = () => h.ctx.dataRepoRoot;
  const ctx = () => ({ dataRepoRoot: root(), index: h.ctx.index, blobStore: store });

  async function record(b: Buffer, name: string): Promise<string> {
    const up = (await h.call('upload_attachment', { filename: name, content_base64: b.toString('base64') })).body;
    const { attachment_id, kind, mime, sha256, size_bytes } = up;
    const st = await h.call('create_attachment', { attachment_id, kind, mime, sha256, size_bytes, _provenance: PROV });
    expect(st.ok, JSON.stringify(st.body)).toBe(true);
    const ap = await h.call('approve_staged_write', { staged_request_id: st.body.request_id, human_reasoning: 'ok' });
    expect(ap.ok, JSON.stringify(ap.body)).toBe(true);
    return attachment_id as string;
  }

  it('the blob audit sees bucketed records; records made after the reshard are written bucketed', async () => {
    const a = await record(PNG(1), 'a.png');
    await reshard(root());
    const b = await record(PNG(2), 'b.png');
    const tracked = await git(root(), ['ls-files', 'attachment-records']);
    for (const id of [a, b]) expect(tracked).toContain(entityRelPath('attachment', id, 'bucketed-v1'));
    expect(tracked).not.toMatch(/^attachment-records\/AT-/m);
    const report = await auditBlobs(ctx());
    expect(report.totals).toMatchObject({ records: 2, blob_records: 2 });
    expect(report.unreferenced_blobs).toEqual([]);
    expect(report.missing_blobs).toEqual([]);
  });

  it('a record in the wrong bucket is reported and its blob is never offered for deletion', async () => {
    const a = await record(PNG(3), 'a.png');
    await reshard(root());
    const right = entityRelPath('attachment', a, 'bucketed-v1');
    const wrongBucket = right.split('/')[1] === 'Z' ? 'Y' : 'Z';
    await mkdir(path.join(root(), 'attachment-records', wrongBucket), { recursive: true });
    await rename(path.join(root(), right), path.join(root(), 'attachment-records', wrongBucket, `${a}.md`));
    const report = await auditBlobs(ctx());
    expect(report.invalid_records).toEqual([{ attachment_id: a, problem: expect.stringMatching(/wrong bucket/) }]);
    expect(report.unreferenced_blobs).toEqual([]);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 365 * 86_400_000 });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(PNG(3)));
  });

  it('startup extraction resume finds pending records in buckets', async () => {
    await writeRepoLayout(root(), 'bucketed-v1');
    const id = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';
    const rel = entityRelPath('attachment', id, 'bucketed-v1');
    await mkdir(path.dirname(path.join(root(), rel)), { recursive: true });
    await writeFile(path.join(root(), rel), `---\nid: ${id}\ntype: attachment\nschema_version: 1\nextraction_status: pending\n---\n`);
    const enqueued: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await resumePendingExtractions(h.ctx, { enqueue: (x: string) => enqueued.push(x) } as any);
    expect(enqueued).toEqual([id]);
  });

  it('tree and quality loaders read people and sources in either layout', async () => {
    const pid = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const sid = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
    await writeEntityFile(root(), 'person', pid, {
      frontmatter: { ...newFrontmatterBase({ id: pid, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), display_name: 'Ada' },
      body: '',
    });
    await writeEntityFile(root(), 'source', sid, {
      frontmatter: { ...newFrontmatterBase({ id: sid, type: 'source', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), title: 'Census' },
      body: '',
    });
    await rebuildIndex(h.ctx.index, root());
    expect((await loadPerson(h.ctx, pid))?.display_name).toBe('Ada');
    expect((await getQuality(h.ctx, pid)).sourceStats.sources).toBe(1);
    await reshard(root());
    await rebuildIndex(h.ctx.index, root());
    disposeQuality(h.ctx);
    expect((await loadPerson(h.ctx, pid))?.display_name).toBe('Ada');
    expect((await getQuality(h.ctx, pid)).sourceStats.sources).toBe(1);
    expect(await loadPerson(h.ctx, 'P-01HX5K3J9P0E2VKQ8M2NWNZA01')).toBeNull();
  });
});
