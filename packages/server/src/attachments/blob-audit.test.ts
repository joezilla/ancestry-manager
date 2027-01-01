import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BlobIntegrityError,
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
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%s'])).toMatch(/^maintenance: deleted 1 unreferenced blobs, reclaimed [0-9.]+ MB\n?$/);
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
    expect((await h.call('audit_blobs', { verify: true })).ok).toBe(false); // CLI only (reads the whole store)
  });

  const age = async (b: Buffer, days: number) => {
    const t = new Date(Date.now() - days * DAY);
    await utimes(path.join(blobDir, blobKey(sha(b))), t, t);
  };

  it('grace protects recent use: a blob whose record was deleted recently is kept, however old the blob', async () => {
    const b = PNG(20);
    const id = await record(b, 'recent.png');
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const now = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 1000 });
    expect(now.deletable).toEqual([]);
    expect(now.within_grace).toEqual([expect.objectContaining({ sha256: sha(b), recently_used: true })]);
    // Once the deletion is older than the grace period, the blob may go.
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).toEqual([sha(b)]);
  });

  it('Story 29.4 review: a blob used only in a discarded/ or merged/ tag tip is never unreferenced', async () => {
    const b = PNG(21);
    const id = await record(b, 'tagged.png');
    await git(h.ctx.dataRepoRoot, ['tag', 'discarded/test/2026-12-31T00-00-00-000Z']);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
    await git(h.ctx.dataRepoRoot, ['tag', '-d', 'discarded/test/2026-12-31T00-00-00-000Z']);
    const untagged = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(untagged.deletable.map((x) => x.sha256)).toContain(sha(b));
  });

  it('Story 29.2: a blob used only in a snapshot is never unreferenced', async () => {
    const b = PNG(22);
    const id = await record(b, 'snapshot.png');
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'tag', '-a', 'snap/vorher', '-m', 'Vorher']);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
    await git(h.ctx.dataRepoRoot, ['tag', '-d', 'snap/vorher']);
    const untagged = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(untagged.deletable.map((x) => x.sha256)).toContain(sha(b));
  });

  it('Story 29.10: a blob used only at a branch tip is never unreferenced', async () => {
    const b = PNG(24);
    const id = await record(b, 'branch.png');
    await git(h.ctx.dataRepoRoot, ['branch', 'anna-keller-letters']);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
    await git(h.ctx.dataRepoRoot, ['branch', '-D', 'anna-keller-letters']);
    const gone = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(gone.deletable.map((x) => x.sha256)).toContain(sha(b));
  });

  it('Story 29.8: a blob used only on a hypothesis, then only in its abandoned tag, is never unreferenced', async () => {
    const b = PNG(25);
    const id = await record(b, 'hypothesis.png');
    await git(h.ctx.dataRepoRoot, ['branch', 'hypo/bremen-hartmut']);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const onBranch = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(onBranch.deletable.map((x) => x.sha256)).not.toContain(sha(b));
    // abandoned: the tip lives on as discarded/hypo/… only
    await git(h.ctx.dataRepoRoot, ['tag', 'discarded/hypo/bremen-hartmut/2027-01-01T00-00-00-000Z', 'hypo/bremen-hartmut']);
    await git(h.ctx.dataRepoRoot, ['branch', '-D', 'hypo/bremen-hartmut']);
    const abandoned = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(abandoned.deletable.map((x) => x.sha256)).not.toContain(sha(b));
  });

  it('Story 29.9: a blob used only on a workspace (work/<user>/main) is never unreferenced', async () => {
    const b = PNG(26);
    const id = await record(b, 'workspace.png');
    await git(h.ctx.dataRepoRoot, ['branch', 'work/anna/main']);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const onWorkspace = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(onWorkspace.deletable.map((x) => x.sha256)).not.toContain(sha(b));
  });

  it('storage review: with the checkout on another branch, a blob used only on main is never unreferenced', async () => {
    const root = h.ctx.dataRepoRoot;
    const b = PNG(41);
    const id = await record(b, 'main-only.png');
    await git(root, ['checkout', '-q', '-b', 'side']);
    await unlink(path.join(root, 'attachment-records', `${id}.md`));
    await git(root, ['add', '-A', 'attachment-records']);
    await git(root, ['commit', '-q', '-m', 'test: delete on side']);
    await age(b, 30);
    const r = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(r.deletable.map((x) => x.sha256)).not.toContain(sha(b));
  });

  it('storage review: a branch tip that git cannot read fails the audit instead of being skipped', async () => {
    const root = h.ctx.dataRepoRoot;
    const b = PNG(42);
    await record(b, 'branch-only.png');
    await git(root, ['branch', 'broken-tip']);
    // Point the branch at a commit whose tree object is missing.
    const tree = (await git(root, ['rev-parse', 'broken-tip^{tree}'])).trim();
    const commit = (await git(root, ['commit-tree', tree, '-m', 'test: dangling'])).trim();
    await git(root, ['update-ref', 'refs/heads/broken-tip', commit]);
    const gitDir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trim();
    // Remove the loose commit object so the tip names a commit git can't read.
    await unlink(path.join(gitDir, 'objects', commit.slice(0, 2), commit.slice(2)));
    await expect(findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY })).rejects.toThrow();
  });

  it('Story 29.10: an uncommitted record in an open branch worktree keeps its blob', async () => {
    const root = h.ctx.dataRepoRoot;
    const wt = await mkdtemp(path.join(tmpdir(), 'ancestry-audit-wt-'));
    await rm(wt, { recursive: true, force: true });
    await record(PNG(27), 'first.png'); // a first commit (the harness starts with none)
    await git(root, ['worktree', 'add', '-q', '-b', 'lindqvist', wt]); // before the record exists
    try {
      const b = PNG(25);
      const id = await record(b, 'worktree.png');
      const file = path.join(root, 'attachment-records', `${id}.md`);
      const { mkdir } = await import('node:fs/promises');
      await mkdir(path.join(wt, 'attachment-records'), { recursive: true });
      await writeFile(path.join(wt, 'attachment-records', `${id}.md`), await readFile(file, 'utf8')); // not committed there
      await unlink(file);
      await git(root, ['add', '-A', 'attachment-records']);
      await git(root, ['commit', '-q', '-m', 'test: delete a record']);
      await age(b, 30);
      const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
      expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
      await git(root, ['worktree', 'remove', '--force', wt]);
      await git(root, ['branch', '-D', 'lindqvist']);
      const gone = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
      expect(gone.deletable.map((x) => x.sha256)).toContain(sha(b));
    } finally {
      await rm(wt, { recursive: true, force: true });
    }
  });

  it('Story 29.10: a proposal at a branch tip keeps its blob after main decided it', async () => {
    const b = PNG(26);
    const requestId = await stage(await upload(b, 'proposed.png'));
    await git(h.ctx.dataRepoRoot, ['branch', 'with-proposal']);
    const rej = await h.call('reject_staged_write', { staged_request_id: requestId, human_reasoning: 'not this one' });
    expect(rej.ok, JSON.stringify(rej.body)).toBe(true);
    await age(b, 30);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
    await git(h.ctx.dataRepoRoot, ['branch', '-D', 'with-proposal']);
    const gone = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(gone.deletable.map((x) => x.sha256)).toContain(sha(b));
  });

  it('review 29.2: a snap/ tag that names no commit is skipped; the audit still keeps the other snapshots’ files', async () => {
    const b = PNG(23);
    const id = await record(b, 'odd.png');
    await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'tag', '-a', 'snap/vorher', '-m', 'Vorher']);
    const blob = (await git(h.ctx.dataRepoRoot, ['hash-object', '-w', '--stdin'], { input: 'kein Commit\n' })).trim();
    await git(h.ctx.dataRepoRoot, ['tag', 'snap/odd', blob]);
    await unlink(path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`));
    await git(h.ctx.dataRepoRoot, ['add', '-A', 'attachment-records']);
    await git(h.ctx.dataRepoRoot, ['commit', '-q', '-m', 'test: delete a record']);
    await age(b, 30);
    const later = await findUnreferencedBlobs(ctx(), { now: () => Date.now() + 8 * DAY });
    expect(later.deletable.map((x) => x.sha256)).not.toContain(sha(b));
  });

  it('grace protects a deduplicated re-upload of an old blob (the window before create_attachment)', async () => {
    const b = PNG(21);
    await store.put({ sha256: sha(b), size: b.length }, Readable.from([b])); // an old orphan, stored long ago
    await age(b, 30);
    expect((await findUnreferencedBlobs(ctx())).deletable.map((x) => x.sha256)).toEqual([sha(b)]);
    await upload(b, 'again.png'); // put → 'existed'; the stored time stays old
    const found = await findUnreferencedBlobs(ctx());
    expect(found.deletable).toEqual([]);
    expect(found.within_grace).toEqual([expect.objectContaining({ sha256: sha(b), recently_used: true })]);
  });

  it('verify reports each unreadable blob and carries on; it reads past the read cache when the store offers that', async () => {
    const good = PNG(30);
    const bad = PNG(31);
    for (const b of [good, bad]) await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
    const uncached: string[] = [];
    const wrapped: BlobStore & { getUncached: (s: string) => Promise<Readable> } = {
      ...store,
      driver: store.driver,
      get: () => {
        throw new Error('get must not be used when getUncached exists');
      },
      getUncached: async (s: string) => {
        uncached.push(s);
        if (s === sha(bad)) throw new BlobIntegrityError(`blob ${s}: read back wrong`);
        return store.get(s);
      },
    };
    const report = await auditBlobs({ dataRepoRoot: h.ctx.dataRepoRoot, blobStore: wrapped }, { verify: true });
    expect(report.corrupt_blobs).toEqual([expect.objectContaining({ sha256: sha(bad), problem: 'unreadable' })]);
    expect(uncached.sort()).toEqual([sha(good), sha(bad)].sort());
  });

  it('an unreadable staging folder fails the audit (naming it) instead of hiding its proposals', async () => {
    await seed();
    const staging = path.join(h.ctx.dataRepoRoot, 'staging');
    await chmod(staging, 0o000);
    try {
      await expect(auditBlobs(ctx())).rejects.toThrow(/cannot list staging/);
      await expect(deleteUnreferencedBlobs({ ...ctx(), validator: h.ctx.validator }, { sha256s: [], confirmed: true })).rejects.toThrow(/cannot list staging/);
    } finally {
      await chmod(staging, 0o755);
    }
  });

  it('a record with a valid sha256 but an unusable size still protects its blob, and is reported', async () => {
    const b = PNG(40);
    const id = await record(b, 'badsize.png');
    const file = path.join(h.ctx.dataRepoRoot, 'attachment-records', `${id}.md`);
    await writeFile(file, (await readFile(file, 'utf8')).replace(/^size_bytes: (\d+)$/m, 'size_bytes: "$1"'));
    const report = await auditBlobs(ctx());
    expect(report.unreferenced_blobs.map((x) => x.sha256)).not.toContain(sha(b));
    expect(report.invalid_records).toEqual([{ attachment_id: id, problem: 'blob record without a valid size_bytes' }]);
  });

  it('a malformed record fails the audit and names the file', async () => {
    const name = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Q.md';
    await writeFile(path.join(h.ctx.dataRepoRoot, 'attachment-records', name), '---\n: not yaml: [\n---\n');
    await expect(auditBlobs(ctx())).rejects.toThrow(new RegExp(`cannot read attachment-records/${name}`));
  });

  it('deletion validates graceDays', async () => {
    await expect(deleteUnreferencedBlobs({ ...ctx(), validator: h.ctx.validator }, { sha256s: [], confirmed: true, graceDays: -1 })).rejects.toThrow(RangeError);
    await expect(deleteUnreferencedBlobs({ ...ctx(), validator: h.ctx.validator }, { sha256s: [], confirmed: true, graceDays: Number.NaN })).rejects.toThrow(RangeError);
  });

  it('a delete that fails part-way stops there and still commits a report of what was deleted', async () => {
    const o1 = PNG(50);
    const o2 = PNG(51);
    for (const b of [o1, o2]) {
      await store.put({ sha256: sha(b), size: b.length }, Readable.from([b]));
      await age(b, 30);
    }
    const flaky: BlobStore = {
      ...store,
      driver: store.driver,
      delete: async (s) => {
        if (s === sha(o2)) throw new BlobUnavailableError('delete failed (test)');
        return store.delete(s);
      },
    };
    await expect(
      deleteUnreferencedBlobs({ dataRepoRoot: h.ctx.dataRepoRoot, index: h.ctx.index, blobStore: flaky, validator: h.ctx.validator }, { sha256s: [sha(o1), sha(o2)], confirmed: true }),
    ).rejects.toThrow(/stopped at a failed delete after deleting 1 blobs \(report: reports\/maintenance\//);
    expect(await store.has(sha(o1))).toBe(false);
    expect(await store.has(sha(o2))).toBe(true);
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%s'])).toContain('maintenance: deleted 1 unreferenced blobs');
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
