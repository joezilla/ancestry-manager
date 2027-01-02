import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blobKey, createLocalBlobStore, git, recordBlobUpload, repoWriteLockWaiters, withRepoWriteLock, type BlobStore } from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { ERROR_TYPES } from '../problem-details.js';
import { blobGcGate } from '../attachments/blob-gc-gate.js';

/**
 * Story 26.4b — the maintenance screen's human-only routes on a real repo and
 * a real local store: audit, unused files, and the guarded delete (write lock,
 * upload/GC gate, upstream check, report commit).
 */

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const DAY = 24 * 60 * 60 * 1000;
const JSON_HEADERS = { 'content-type': 'application/json' };
/**
 * Story 35.15 — wait for a state the code under test reaches on its own time
 * (git processes run first), never a fixed sleep: under load a sleep is too
 * short (a flake) and on an idle machine it proves nothing.
 */
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 10_000, interval: 5 });

describe('blob maintenance routes (Story 26.4b)', () => {
  let h: Harness;
  let app: FastifyInstance;
  let blobDir: string;
  let store: BlobStore;
  const orphan = Buffer.from('an old upload nothing references');

  beforeEach(async () => {
    blobDir = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-'));
    store = await createLocalBlobStore({ dir: blobDir });
    h = await makeHarness({ blobStore: store });
    await git(h.ctx.dataRepoRoot, ['config', 'user.name', 'Test User']);
    await git(h.ctx.dataRepoRoot, ['config', 'user.email', 'test@example.com']);
    app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    await store.put({ sha256: sha(orphan), size: orphan.length }, Readable.from([orphan]));
    const old = new Date(Date.now() - 30 * DAY);
    await utimes(path.join(blobDir, blobKey(sha(orphan))), old, old);
  });
  afterEach(async () => {
    await app.close();
    await h.close();
    await rm(blobDir, { recursive: true, force: true });
  });

  const del = (payload: unknown, headers: Record<string, string> = JSON_HEADERS) =>
    app.inject({ method: 'POST', url: '/api/blobs/delete_unreferenced', headers, payload: typeof payload === 'string' ? payload : JSON.stringify(payload) });

  it('audit and unused-file lists', async () => {
    const audit = await app.inject({ method: 'GET', url: '/api/blobs/audit' });
    expect(audit.statusCode, audit.body).toBe(200);
    expect((audit.json() as { unreferenced_blobs: Array<{ sha256: string }> }).unreferenced_blobs.map((b) => b.sha256)).toEqual([sha(orphan)]);
    const unref = await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' });
    expect((unref.json() as { deletable: Array<{ sha256: string }>; grace_days: number }).deletable.map((b) => b.sha256)).toEqual([sha(orphan)]);
    expect((await app.inject({ method: 'GET', url: '/api/blobs/unreferenced?grace_days=99999' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/blobs/unreferenced?grace_days=40' })).json()).toMatchObject({ deletable: [], grace_days: 40 });
  });

  it('delete refuses without confirmed: true, without JSON, from another Host, with bad hashes or extra keys — and deletes nothing', async () => {
    expect((await del({ sha256s: [sha(orphan)] })).statusCode).toBe(400);
    expect((await del({ sha256s: [sha(orphan)], confirmed: 'yes' })).statusCode).toBe(400);
    expect((await del(`sha256s=${sha(orphan)}&confirmed=true`, { 'content-type': 'application/x-www-form-urlencoded' })).statusCode).toBe(415);
    expect((await del({ sha256s: [sha(orphan)], confirmed: true }, { ...JSON_HEADERS, host: 'evil.example' })).statusCode).toBe(403);
    expect((await del({ sha256s: ['NOTAHASH'], confirmed: true })).statusCode).toBe(400);
    expect((await del({ sha256s: [], confirmed: true })).statusCode).toBe(400);
    expect((await del({ sha256s: [sha(orphan)], confirmed: true, grace_days: 0 })).statusCode).toBe(400);
    expect(await store.has(sha(orphan))).toBe(true);
  });

  it('deletes after confirmation, commits the report, and says there is no upstream', async () => {
    const res = await del({ sha256s: [sha(orphan)], confirmed: true });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { deleted: Array<{ sha256: string }>; report_path: string; upstream: string | null };
    expect(body.deleted.map((d) => d.sha256)).toEqual([sha(orphan)]);
    expect(body.upstream).toBeNull();
    expect(body.report_path).toMatch(/^reports\/maintenance\//);
    expect(await store.has(sha(orphan))).toBe(false);
    expect(await git(h.ctx.dataRepoRoot, ['log', '-1', '--format=%s'])).toContain('maintenance: deleted 1 unreferenced blobs');
  });

  it('Story 29.10: deletes while other branches exist (their files count as used), and no longer reports other_branches', async () => {
    const repo = h.ctx.dataRepoRoot;
    if (!(await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false))) await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    await git(repo, ['branch', 'keller-letters']);
    const unref = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as Record<string, unknown>;
    expect(unref).not.toHaveProperty('other_branches');
    const res = await del({ sha256s: [sha(orphan)], confirmed: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(await store.has(sha(orphan))).toBe(false);
  });

  /** A level clone with a bare remote, and a second clone ("the Mac") that can push branches and tags to it. */
  const withRemote = async (root: string): Promise<{ other: string; branch: string }> => {
    const repo = h.ctx.dataRepoRoot;
    if (!(await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false))) await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const remote = path.join(root, 'remote.git');
    await git(root, ['init', '-q', '--bare', remote]);
    await git(repo, ['remote', 'add', 'origin', remote]);
    await git(repo, ['push', '-q', '-u', 'origin', branch]);
    const other = path.join(root, 'other');
    await git(root, ['clone', '-q', '-b', branch, remote, other]);
    return { other, branch };
  };
  /** On the Mac: a branch (or only a tag, when `tagOnly`) whose attachment record uses the orphan blob. */
  const macRecordOn = async (other: string, name: string, tagOnly = false): Promise<void> => {
    await git(other, ['checkout', '-q', '-b', name]);
    await mkdir(path.join(other, 'attachment-records'), { recursive: true });
    await writeFile(path.join(other, 'attachment-records', 'AT-01JZ0000000000000000000000.md'), `---\nid: AT-01JZ0000000000000000000000\ntype: attachment\nstorage: blob\nsha256: ${sha(orphan)}\nsize_bytes: ${orphan.length}\n---\n`);
    await git(other, ['add', '-A']);
    await git(other, ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', 'commit', '-q', '-m', 'test: a record on the Mac']);
    if (tagOnly) {
      await git(other, ['tag', `discarded/${name}/2027-01-01T00-00-00-000Z`]);
      await git(other, ['push', '-q', 'origin', `refs/tags/discarded/${name}/2027-01-01T00-00-00-000Z`]);
    } else {
      await git(other, ['push', '-q', 'origin', name]);
    }
  };

  it('review 29.10: a file used only on a branch another copy pushed is kept', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-remote-'));
    try {
      const { other } = await withRemote(root);
      await macRecordOn(other, 'mac-letters');
      const res = await del({ sha256s: [sha(orphan)], confirmed: true });
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as { deleted: unknown[]; skipped: Array<{ reason: string }> }).skipped).toEqual([{ sha256: sha(orphan), reason: 'referenced' }]);
      expect(await store.has(sha(orphan))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('review 29.10: a file used only in a tag another copy pushed (never fetched here) is kept; no private refs are left', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-remote-'));
    try {
      const { other } = await withRemote(root);
      await macRecordOn(other, 'mac-discarded', true); // only the tag is on the remote
      await git(h.ctx.dataRepoRoot, ['config', 'remote.origin.tagOpt', '--no-tags']); // as the server's clone
      const res = await del({ sha256s: [sha(orphan)], confirmed: true });
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as { deleted: unknown[] }).deleted).toEqual([]);
      expect(await store.has(sha(orphan))).toBe(true);
      expect(await git(h.ctx.dataRepoRoot, ['for-each-ref', 'refs/rootline-gc/'])).toBe('');
      // Once the tag is gone on the remote, the file may go.
      await git(path.join(root, 'remote.git'), ['tag', '-d', 'discarded/mac-discarded/2027-01-01T00-00-00-000Z']);
      const again = await del({ sha256s: [sha(orphan)], confirmed: true });
      expect((again.json() as { deleted: unknown[] }).deleted).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('review 29.10: the delete waits for a write in an open branch worktree', async () => {
    const repo = h.ctx.dataRepoRoot;
    if (!(await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false))) await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    const wtRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-wt-'));
    const wt = path.join(wtRoot, 'tree');
    try {
      await git(repo, ['worktree', 'add', '-q', '-b', 'falk-letters', wt]);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const holder = withRepoWriteLock(wt, 'branch-write', () => held);
      let done = false;
      const deleting = del({ sha256s: [sha(orphan)], confirmed: true }).then((r) => {
        done = true;
        return r;
      });
      // The delete is queued for the worktree's write lock: it cannot finish before the write does.
      await until(() => expect(repoWriteLockWaiters(wt)).toBe(1));
      expect(done).toBe(false);
      release();
      await holder;
      expect((await deleting).statusCode).toBe(200);
    } finally {
      await git(repo, ['worktree', 'remove', '--force', wt]).catch(() => '');
      await rm(wtRoot, { recursive: true, force: true });
    }
  });

  it('refuses (409) when the clone is behind its upstream', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-remote-'));
    try {
      const repo = h.ctx.dataRepoRoot;
      await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
      const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      const remote = path.join(root, 'remote.git');
      await git(root, ['init', '-q', '--bare', remote]);
      await git(repo, ['remote', 'add', 'origin', remote]);
      await git(repo, ['push', '-q', '-u', 'origin', branch]);
      const other = path.join(root, 'other');
      await git(root, ['clone', '-q', '-b', branch, remote, other]);
      await git(other, ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', 'commit', '-q', '--allow-empty', '-m', 'test: elsewhere']);
      await git(other, ['push', '-q']);
      const res = await del({ sha256s: [sha(orphan)], confirmed: true });
      expect(res.statusCode, res.body).toBe(409);
      expect((res.json() as { type: string; detail: string }).type).toBe(ERROR_TYPES.conflict);
      expect((res.json() as { detail: string }).detail).toContain('behind');
      expect(await store.has(sha(orphan))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('the delete waits for an upload holding the gate (put + ledger), then re-checks and keeps the re-uploaded blob', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    // Exactly what upload_attachment's blob branch does inside the gate:
    // put (dedupes: 'existed', the stored time stays old) and the ledger entry.
    const upload = blobGcGate(h.ctx).shared(async () => {
      await held;
      expect(await store.put({ sha256: sha(orphan), size: orphan.length }, Readable.from([orphan]))).toBe('existed');
      await recordBlobUpload(h.ctx.dataRepoRoot, sha(orphan));
    });
    let done = false;
    const deleting = del({ sha256s: [sha(orphan)], confirmed: true }).then((r) => {
      done = true;
      return r;
    });
    // The route runs git (main check, upstream, remote tips) before it reaches the gate.
    await until(() => expect(blobGcGate(h.ctx).state.writersWaiting).toBe(1));
    expect(done).toBe(false);
    release();
    await upload;
    const res = await deleting;
    expect(res.statusCode, res.body).toBe(200);
    // The re-check saw the fresh upload in the ledger: recently used, so kept.
    expect((res.json() as { deleted: unknown[]; skipped: Array<{ reason: string }> }).deleted).toEqual([]);
    expect(await store.has(sha(orphan))).toBe(true);
  });

  it('the delete holds the repo write lock (waits for a running write, blocks the next one)', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const holder = withRepoWriteLock(h.ctx.dataRepoRoot, 'test-holder', () => held);
    let done = false;
    const deleting = del({ sha256s: [sha(orphan)], confirmed: true }).then((r) => {
      done = true;
      return r;
    });
    await until(() => expect(repoWriteLockWaiters(h.ctx.dataRepoRoot)).toBe(1));
    expect(done).toBe(false);
    release();
    await holder;
    expect((await deleting).statusCode).toBe(200);
  });

  it('refuses requests forwarded by a proxy, from another site or origin, or from another machine', async () => {
    const ok = { sha256s: [sha(orphan)], confirmed: true };
    expect((await del(ok, { ...JSON_HEADERS, 'x-forwarded-for': '203.0.113.9' })).statusCode).toBe(403);
    expect((await del(ok, { ...JSON_HEADERS, forwarded: 'for=203.0.113.9' })).statusCode).toBe(403);
    expect((await del(ok, { ...JSON_HEADERS, 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await del(ok, { ...JSON_HEADERS, origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await del(ok, { ...JSON_HEADERS, origin: 'null' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/blobs/audit', remoteAddress: '10.0.0.5' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/blobs/audit', headers: { 'x-real-ip': '203.0.113.9' } })).statusCode).toBe(403);
    expect(await store.has(sha(orphan))).toBe(true);
    // The web app's own request (same origin, localhost) is fine.
    expect((await del(ok, { ...JSON_HEADERS, host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
  });

  it('storage review: the list does not show a file used only on a branch that exists only on the remote', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ancestry-maint-remote-'));
    try {
      const { other } = await withRemote(root);
      await macRecordOn(other, 'mac-only-letters'); // never fetched here
      await git(h.ctx.dataRepoRoot, ['config', 'remote.origin.tagOpt', '--no-tags']);
      const unref = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { deletable: Array<{ sha256: string }>; remote_unchecked: string | null };
      expect(unref.deletable.map((b) => b.sha256)).not.toContain(sha(orphan));
      expect(unref.remote_unchecked).toBeNull();
      expect(await git(h.ctx.dataRepoRoot, ['for-each-ref', 'refs/rootline-gc/'])).toBe('');
      expect(await git(h.ctx.dataRepoRoot, ['for-each-ref', 'refs/heads/mac-only-letters'])).toBe('');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('storage review: the list says so when the remote cannot be read', async () => {
    const repo = h.ctx.dataRepoRoot;
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    await git(repo, ['remote', 'add', 'origin', path.join(blobDir, 'no-such-remote.git')]);
    const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    await git(repo, ['config', `branch.${branch}.remote`, 'origin']);
    await git(repo, ['config', `branch.${branch}.merge`, `refs/heads/${branch}`]);
    const unref = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { remote_unchecked: string | null };
    expect(unref.remote_unchecked).toEqual(expect.stringContaining('could not be read'));
  });

  it('refuses when the clone has remotes but no upstream (detached or untracked), and when the fetch fails', async () => {
    const repo = h.ctx.dataRepoRoot;
    await git(repo, ['commit', '-q', '--allow-empty', '-m', 'test: base']);
    await git(repo, ['remote', 'add', 'origin', path.join(blobDir, 'no-such-remote.git')]);
    const untracked = await del({ sha256s: [sha(orphan)], confirmed: true });
    expect(untracked.statusCode, untracked.body).toBe(409);
    expect((untracked.json() as { detail: string }).detail).toContain('does not track a remote branch');
    const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    await git(repo, ['config', `branch.${branch}.remote`, 'origin']);
    await git(repo, ['config', `branch.${branch}.merge`, `refs/heads/${branch}`]);
    const fetchFails = await del({ sha256s: [sha(orphan)], confirmed: true });
    expect(fetchFails.statusCode, fetchFails.body).toBe(409);
    expect((fetchFails.json() as { detail: string }).detail).toContain('could not');
    expect(await store.has(sha(orphan))).toBe(true);
    // The screen is told beforehand.
    const unref = (await app.inject({ method: 'GET', url: '/api/blobs/unreferenced' })).json() as { upstream: { name: string | null; remotes: boolean } };
    expect(unref.upstream).toMatchObject({ remotes: true });
  });

  it('a real upload_attachment waits while a delete holds the gate', async () => {
    let release!: () => void;
    const holding = new Promise<void>((r) => (release = r));
    const gate = blobGcGate(h.ctx);
    const held = gate.exclusive(() => holding);
    // Note when the upload reaches the gate (a reader waiting has no counter of its own).
    let atGate = false;
    const shared = gate.shared.bind(gate);
    gate.shared = (fn) => {
      atGate = true;
      return shared(fn);
    };
    try {
      let uploaded = false;
      const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da636400010000000500010d0a2db40000000049454e44ae426082', 'hex');
      const up = h.call('upload_attachment', { filename: 'during-gc.png', content_base64: PNG.toString('base64') }).then((r) => {
        uploaded = true;
        return r;
      });
      await until(() => expect(atGate).toBe(true));
      await Promise.resolve();
      expect(uploaded).toBe(false);
      expect(gate.state.readers).toBe(0);
      release();
      await held;
      expect((await up).ok).toBe(true);
    } finally {
      Reflect.deleteProperty(gate, 'shared'); // review: back to the class method, never left patched
    }
  });

  it('a staged write waits behind a running delete (the delete holds the repo write lock)', async () => {
    let releaseDelete!: () => void;
    const slow = new Promise<void>((r) => (releaseDelete = r));
    let deleteStarted = false;
    const realDelete = store.delete.bind(store);
    store.delete = async (s) => {
      deleteStarted = true;
      await slow;
      return realDelete(s);
    };
    try {
      const deleting = del({ sha256s: [sha(orphan)], confirmed: true });
      // The delete is inside the write lock once it deletes from the store.
      await until(() => expect(deleteStarted).toBe(true));
      let staged = false;
      const write = h.call('create_source', { title: 'During the clean-up', _provenance: PROV }).then((r) => {
        staged = true;
        return r;
      });
      // The write is queued behind it.
      await until(() => expect(repoWriteLockWaiters(h.ctx.dataRepoRoot)).toBe(1));
      expect(staged).toBe(false);
      releaseDelete();
      expect((await deleting).statusCode).toBe(200);
      expect((await write).ok).toBe(true);
    } finally {
      store.delete = realDelete;
    }
  });

  it('MCP still has no delete tool and no verify (71 tools)', async () => {
    const tools = (await h.client.listTools()).tools.map((t) => t.name);
    expect(tools).toHaveLength(71); // 29.6: merge_branch, update_branch_from_main, undo_merge, list_merges; 29.5: open_branch, request_branch_review, discard_branch; 29.3: diff_entity, get_branch_changes; 29.2: list_snapshots, create_snapshot
    expect(tools.some((t) => /delete.*(blob|unreferenced)|blobs?_?maint/.test(t))).toBe(false);
  });
});

describe('blob maintenance routes without a store (Story 26.4b)', () => {
  it('answer 404 "no blob store is configured"', async () => {
    const h = await makeHarness();
    const app = await buildApp({ ctx: h.ctx, registry: buildDefaultRegistry() });
    try {
      for (const res of [
        await app.inject({ method: 'GET', url: '/api/blobs/audit' }),
        await app.inject({ method: 'POST', url: '/api/blobs/delete_unreferenced', headers: JSON_HEADERS, payload: JSON.stringify({ sha256s: ['a'.repeat(64)], confirmed: true }) }),
      ]) {
        expect(res.statusCode).toBe(404);
        expect((res.json() as { detail: string }).detail).toContain('no blob store is configured');
      }
    } finally {
      await app.close();
      await h.close();
    }
  });
});
