import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IndexDatabase,
  SchemaValidator,
  gitInit,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  newRequestId,
} from '../index.js';
import { git } from '../git/exec.js';
import { withTransaction, type TransactionContext } from '../transaction/with-transaction.js';
import { stage } from './stage.js';
import { bulkApprove } from './bulk-approve.js';
import { bulkReject } from './bulk-reject.js';
import { repoWriteLockWaiters, whenRepoIdle, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { BatchCommitBuffer } from './batch-commit-buffer.js';
import { flushBatchCommits } from './flush-batch-commits.js';
import { getStagedWriteRow, upsertStagedWriteRow } from '../index-db/staged-writes.js';

/**
 * Story 25.2 — concurrent writers serialize, commit only their own paths, and
 * roll back only their own paths. Real temporary git repos; git is never mocked.
 */

const NOW = '2026-12-23T10:00:00.000Z';
const LATER = '2026-12-23T11:00:00.000Z';
const ID = { name: 'Test User', email: 'test@example.com' };
const AGENT = { kind: 'agent' as const, model: 'test-model', version: '1', prompt_template_id: 'concurrency-v1' };

describe('concurrent writers (Story 25.2)', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-concurrency-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  const personFile = (id: string, name: string) => ({
    frontmatter: {
      ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
      display_name: name,
    },
    body: `# ${name}\n`,
  });

  const writePerson = (id: string, name: string) =>
    withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        meta: { operation: 'create_person', scope: 'person', summary: name, requestId: newRequestId(), provenance: { kind: 'human' } },
      },
      (tx) => tx.writeEntity('person', personFile(id, name)),
    );

  async function stageN(count: number, batchId: string, flushStrategy: 'immediate' | 'batched') {
    const out: Array<{ stagedRequestId: string; personId: string; filePath: string }> = [];
    for (let i = 0; i < count; i++) {
      const stagedRequestId = newRequestId();
      const personId = newPersonId();
      const r = await stage({
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        flushStrategy,
        args: {
          requestId: stagedRequestId,
          batchId,
          proposedBy: AGENT,
          targetEntity: personId,
          operation: 'create_person',
          payload: { id: personId, display_name: `Person ${batchId} ${i}` },
        },
      });
      expect(r.ok).toBe(true);
      if (!r.ok || !r.data) throw new Error('stage failed');
      out.push({ stagedRequestId, personId, filePath: r.data.filePath });
    }
    return out;
  }

  const applyFactory = () => (operation: string) => {
    if (operation !== 'create_person') return undefined;
    return (tx: TransactionContext, payload: unknown) => {
      const p = payload as { id: string; display_name: string };
      tx.writeEntity('person', personFile(p.id, p.display_name));
    };
  };

  const approveAll = (ids: string[]) =>
    bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: ID,
      now: () => LATER,
      applyFnFactory: applyFactory(),
      args: { stagedRequestIds: ids, humanReasoning: 'concurrency test', bulkRequestId: newRequestId() },
    });

  const filesInCommit = async (rev: string): Promise<string[]> =>
    (await git(dataRoot, ['show', '--name-only', '--format=', rev])).split('\n').filter(Boolean);

  it('20 concurrent transactions → 20 commits, each with exactly its own file', async () => {
    const ids = Array.from({ length: 20 }, () => newPersonId());
    const results = await Promise.all(ids.map((id, i) => writePerson(id, `Concurrent ${i}`)));
    expect(results.every((r) => r.ok)).toBe(true);
    const shas = results.map((r) => r.commitSha as string);
    expect(new Set(shas).size).toBe(20);
    for (let i = 0; i < 20; i++) {
      const files = await filesInCommit(shas[i] as string);
      expect(files).toHaveLength(1);
      expect(files[0]).toContain(ids[i] as string);
    }
    expect((await git(dataRoot, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('a bulk approval never commits another batch’s deferred staging files; their flush still does', async () => {
    const approved = await stageN(3, 'batch-approve', 'immediate');
    const deferred = await stageN(4, 'batch-deferred', 'batched');
    const buffer = new BatchCommitBuffer({ chunkSize: 10 });
    for (const d of deferred) buffer.appendPending('batch-deferred', { relPath: d.filePath, requestId: d.stagedRequestId, operation: 'create_person' });

    const [result] = await Promise.all([
      approveAll(approved.map((a) => a.stagedRequestId)),
      writePerson(newPersonId(), 'Interleaved UI save'),
    ]);
    expect(result.succeeded).toBe(3);

    // No commit so far contains a deferred staging file.
    const log = await git(dataRoot, ['log', '--name-only', '--format=']);
    for (const d of deferred) expect(log).not.toContain(d.filePath);
    for (const d of deferred) expect(existsSync(path.join(dataRoot, d.filePath))).toBe(true);

    const info = await flushBatchCommits({ dataRepoRoot: dataRoot, buffer, identity: ID }, 'batch-deferred');
    expect(info).not.toBeNull();
    const flushed = await filesInCommit('HEAD');
    expect(flushed.sort()).toEqual(deferred.map((d) => d.filePath).sort());
    expect((await git(dataRoot, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('a failed transaction rolls back only its own files; another batch’s pending files survive', async () => {
    const deferred = await stageN(2, 'batch-pending', 'batched');
    const before = await Promise.all(deferred.map((d) => readFile(path.join(dataRoot, d.filePath), 'utf8')));
    // Make the next commit fail.
    const hook = path.join(dataRoot, '.git', 'hooks', 'pre-commit');
    await mkdir(path.dirname(hook), { recursive: true });
    await writeFile(hook, '#!/bin/sh\nexit 1\n');
    await chmod(hook, 0o755);

    const failingId = newPersonId();
    const r = await writePerson(failingId, 'Will fail');
    expect(r.ok).toBe(false);

    // Its own file is gone, the other batch's pending files are untouched.
    const status = await git(dataRoot, ['status', '--porcelain']);
    expect(status).not.toContain(failingId);
    const after = await Promise.all(deferred.map((d) => readFile(path.join(dataRoot, d.filePath), 'utf8')));
    expect(after).toEqual(before);

    // …and their later flush still commits them.
    await rm(hook);
    const buffer = new BatchCommitBuffer({ chunkSize: 10 });
    for (const d of deferred) buffer.appendPending('batch-pending', { relPath: d.filePath, requestId: d.stagedRequestId, operation: 'create_person' });
    expect(await flushBatchCommits({ dataRepoRoot: dataRoot, buffer, identity: ID }, 'batch-pending')).not.toBeNull();
    expect((await filesInCommit('HEAD')).sort()).toEqual(deferred.map((d) => d.filePath).sort());
  });

  it('a failed bulk-chunk commit restores another batch’s pending file at the same path instead of deleting it', async () => {
    // The chunk approves a staging file that is itself still uncommitted
    // (deferred batch): its rollback must put back the pending version.
    const deferred = await stageN(1, 'batch-deferred-own', 'batched');
    const d = deferred[0];
    if (!d) throw new Error('seed failed');
    const before = await readFile(path.join(dataRoot, d.filePath), 'utf8');
    const hook = path.join(dataRoot, '.git', 'hooks', 'pre-commit');
    await mkdir(path.dirname(hook), { recursive: true });
    await writeFile(hook, '#!/bin/sh\nexit 1\n');
    await chmod(hook, 0o755);
    const result = await approveAll([d.stagedRequestId]);
    expect(result.failed).toBe(1);
    expect(await readFile(path.join(dataRoot, d.filePath), 'utf8')).toBe(before);
  });

  it('concurrent file writes: the last queued write per path wins (Story 25.3)', async () => {
    const id = newPersonId();
    const r = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        meta: { operation: 'create_person', scope: 'person', summary: 'thrice', requestId: newRequestId(), provenance: { kind: 'human' } },
      },
      (tx) => {
        tx.writeEntity('person', personFile(id, 'First'));
        tx.writeEntity('person', personFile(id, 'Second'));
        // Many other files in the same transaction, written concurrently.
        for (let i = 0; i < 40; i++) tx.writeEntity('person', personFile(newPersonId(), `Other ${i}`));
        tx.writeEntity('person', personFile(id, 'Third'));
      },
    );
    expect(r.ok).toBe(true);
    const rel = r.writtenPaths?.find((p) => p.includes(id)) ?? '';
    const shown = await git(dataRoot, ['show', `HEAD:${rel}`]);
    expect(shown).toContain('Third');
    // …and on disk.
    expect(await readFile(path.join(dataRoot, rel), 'utf8')).toContain('Third');
    expect((await filesInCommit('HEAD')).length).toBe(41);
  });

  it('a write that fails mid-pool rolls back cleanly: no stray files, nothing staged (25.3 review)', async () => {
    // Block one target path with a directory so its write fails (EISDIR)
    // while dozens of other writes are in flight.
    await mkdir(path.join(dataRoot, 'reports', 'blocked.md'), { recursive: true });
    const ids = Array.from({ length: 40 }, () => newPersonId());
    const r = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        meta: { operation: 'create_person', scope: 'person', summary: 'fails', requestId: newRequestId(), provenance: { kind: 'human' } },
      },
      (tx) => {
        for (let i = 0; i < 20; i++) tx.writeEntity('person', personFile(ids[i] as string, `Before ${i}`));
        tx.writeFile('reports/blocked.md', 'cannot be written\n');
        for (let i = 20; i < 40; i++) tx.writeEntity('person', personFile(ids[i] as string, `After ${i}`));
      },
    );
    expect(r.ok).toBe(false);
    // Nothing may still be landing after the call returned: no writer holds or waits for the lock,
    // and a stray write still on its way (an fs callback, not a lock waiter) gets a short window to
    // land. Story 35.15 review: justified delay (a negative check; it can only pass vacuously).
    await whenRepoIdle(dataRoot);
    await new Promise((r) => setTimeout(r, 50));
    const status = await git(dataRoot, ['status', '--porcelain', '--untracked-files=all']);
    for (const id of ids) expect(status).not.toContain(id);
    expect(status.trim()).toBe('');
  });

  it('concurrent file writes: a write followed by a delete of the same entity ends deleted (Story 25.3)', async () => {
    const id = newPersonId();
    expect((await writePerson(id, 'Exists')).ok).toBe(true);
    const r = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        meta: { operation: 'delete_person', scope: 'person', summary: 'write+delete', requestId: newRequestId(), provenance: { kind: 'human' } },
      },
      (tx) => {
        tx.writeEntity('person', personFile(id, 'Edited'));
        tx.deleteEntity('person', id);
      },
    );
    expect(r.ok).toBe(true);
    expect(await git(dataRoot, ['ls-files'])).not.toContain(id);
  });

  it('a transaction that deletes an entity commits the deletion (path-scoped)', async () => {
    const id = newPersonId();
    expect((await writePerson(id, 'To delete')).ok).toBe(true);
    const del = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: ID,
        now: () => NOW,
        meta: { operation: 'delete_person', scope: 'person', summary: 'delete', requestId: newRequestId(), provenance: { kind: 'human' } },
      },
      (tx) => tx.deleteEntity('person', id),
    );
    expect(del.ok).toBe(true);
    const files = await filesInCommit('HEAD');
    expect(files).toHaveLength(1);
    expect(files[0]).toContain(id);
    expect(await git(dataRoot, ['ls-files'])).not.toContain(id);
  });

  it('a flush waits for the write lock', async () => {
    const deferred = await stageN(2, 'batch-wait', 'batched');
    const buffer = new BatchCommitBuffer({ chunkSize: 10 });
    for (const x of deferred) buffer.appendPending('batch-wait', { relPath: x.filePath, requestId: x.stagedRequestId, operation: 'create_person' });
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const holder = withRepoWriteLock(dataRoot, 'test_holder', async () => {
      await held;
      order.push('holder');
    });
    const flush = flushBatchCommits({ dataRepoRoot: dataRoot, buffer, identity: ID }, 'batch-wait').then(() => order.push('flush'));
    // Story 35.15 — the flush is queued behind the holder before the holder lets go (no timing guess).
    await vi.waitFor(() => expect(repoWriteLockWaiters(dataRoot)).toBe(1), { timeout: 10_000, interval: 5 });
    expect(order).toEqual([]);
    release();
    await Promise.all([holder, flush]);
    expect(order).toEqual(['holder', 'flush']);
  });

  it('a bulk reject commits only its own paths', async () => {
    const rejected = await stageN(3, 'batch-reject', 'immediate');
    const deferred = await stageN(2, 'batch-deferred-r', 'batched');
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: ID,
      now: () => LATER,
      args: { stagedRequestIds: rejected.map((r) => r.stagedRequestId), humanReasoning: 'test', bulkRequestId: newRequestId() },
    });
    expect(result.succeeded).toBe(3);
    const files = await filesInCommit('HEAD');
    expect(files.sort()).toEqual(rejected.map((r) => r.filePath).sort());
    for (const x of deferred) expect(files).not.toContain(x.filePath);
  });

  it('a busy error part-way through a bulk approval returns a partial result', async () => {
    const prev = process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS;
    const items = await stageN(55, 'batch-busy', 'immediate'); // 2 chunks (50 + 5)
    try {
      // Story 35.15 review — ordered by the lock queue, not by polling: a first holder
      // keeps the lock while chunk 0 queues (with a long limit), a second holder queues
      // behind chunk 0, and only then does the limit drop to 100 ms. Chunk 0 runs, then
      // chunk 1 queues behind the second holder and times out. (Polling "the lock is held"
      // could see chunk 1 instead of chunk 0 on a loaded machine.)
      process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '60000';
      let releaseFirst!: () => void;
      const first = withRepoWriteLock(dataRoot, 'test_first', () => new Promise<void>((r) => (releaseFirst = r)));
      const approval = approveAll(items.map((i) => i.stagedRequestId));
      await vi.waitFor(() => expect(repoWriteLockWaiters(dataRoot)).toBe(1), { timeout: 10_000, interval: 5 });
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const holder = withRepoWriteLock(dataRoot, 'test_holder', () => held, { timeoutMs: 60_000 });
      expect(repoWriteLockWaiters(dataRoot)).toBe(2);
      process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = '100';
      releaseFirst();
      await first;
      const result = await approval;
      release();
      await holder;
      expect(result.succeeded).toBe(50);
      expect(result.failed).toBe(5);
      const busy = result.per_item.filter((p) => p.status === 'failed');
      expect(busy.every((p) => (p.problem as { type?: string } | undefined)?.type === 'https://ancestry-manager.dev/errors/busy')).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS;
      else process.env.ANCESTRY_WRITE_LOCK_TIMEOUT_MS = prev;
    }
  });

  // chmod has no effect for root (e.g. Docker CI), so the forced rollback
  // failure can't be set up there.
  it.skipIf(process.getuid?.() === 0)('regression (hung approval): a failed bulk-chunk commit recovers without rebuilding the whole staging index', async () => {
    // Unrelated staged writes, committed, plus a tampered index row for one
    // of them: a full rebuild would reset it; a targeted resync must not.
    const unrelated = await stageN(30, 'batch-unrelated', 'immediate');
    const tampered = unrelated[0];
    if (!tampered) throw new Error('seed failed');
    const row = getStagedWriteRow(idx, tampered.stagedRequestId);
    if (!row) throw new Error('row missing');
    upsertStagedWriteRow(idx, { ...row, status: 'approved' });

    const chunk = await stageN(5, 'batch-chunk', 'immediate');
    // Make the bulk-chunk commit fail AND its rollback fail (the hook makes
    // the chunk's staging folder read-only, so restoring its files errors):
    // the recovery path that used to rebuild the whole staging index.
    const chunkDir = path.join(dataRoot, path.dirname(chunk[0]?.filePath ?? 'staging/x/y.md'));
    const hook = path.join(dataRoot, '.git', 'hooks', 'pre-commit');
    await mkdir(path.dirname(hook), { recursive: true });
    await writeFile(hook, `#!/bin/sh\nchmod a-w "${chunkDir}"/* "${chunkDir}"\nexit 1\n`);
    await chmod(hook, 0o755);

    const started = Date.now();
    let result;
    try {
      result = await approveAll(chunk.map((c) => c.stagedRequestId));
    } finally {
      await chmod(chunkDir, 0o755);
      for (const c of chunk) await chmod(path.join(dataRoot, c.filePath), 0o644).catch(() => undefined);
    }
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.failed).toBe(5);
    expect(JSON.stringify(result.per_item[0]?.problem)).toContain('restoreSnapshot');

    // The tampered unrelated row was not touched → no full rebuild ran.
    expect(getStagedWriteRow(idx, tampered.stagedRequestId)?.status).toBe('approved');
    // The rollback itself failed, so the chunk's rows were resynced from their
    // staging files: no zombie "approved" row. Story 26.9 review: a file the
    // rollback could not restore is still committed at HEAD, so its proposal
    // stays open in the index (startup recovery restores the file).
    for (const c of chunk) {
      const raw = await readFile(path.join(dataRoot, c.filePath), 'utf8').catch(() => null);
      const onDisk = raw === null ? 'proposed' : /^status: (\w+)$/m.exec(raw)?.[1];
      expect(getStagedWriteRow(idx, c.stagedRequestId)?.status).toBe(onDisk);
    }
  });
});
