import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  });

  it('regression (hung approval): a failed bulk-chunk commit recovers without rebuilding the whole staging index', async () => {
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
    await writeFile(hook, `#!/bin/sh\nchmod a-w "${chunkDir}"\nexit 1\n`);
    await chmod(hook, 0o755);

    const started = Date.now();
    let result;
    try {
      result = await approveAll(chunk.map((c) => c.stagedRequestId));
    } finally {
      await chmod(chunkDir, 0o755);
    }
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.failed).toBe(5);
    expect(JSON.stringify(result.per_item[0]?.problem)).toContain('gitRestorePaths');

    // The tampered unrelated row was not touched → no full rebuild ran.
    expect(getStagedWriteRow(idx, tampered.stagedRequestId)?.status).toBe('approved');
    // The rollback itself failed, so the chunk's rows were resynced from their
    // staging files: index and disk agree (no zombie row).
    for (const c of chunk) {
      const onDisk = /^status: (\w+)$/m.exec(await readFile(path.join(dataRoot, c.filePath), 'utf8'))?.[1];
      expect(getStagedWriteRow(idx, c.stagedRequestId)?.status).toBe(onDisk);
    }
  });
});
