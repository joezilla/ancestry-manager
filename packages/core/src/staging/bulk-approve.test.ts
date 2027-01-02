import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getEntityRow,
  IndexDatabase,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  newRequestId,
  SchemaValidator,
  gitInit,
  gitLog,
} from '../index.js';
import { stage } from './stage.js';
import { approve } from './approve.js';
import { bulkApprove, resolveChunkSize, BULK_CHUNK_SIZE } from './bulk-approve.js';
import { parseStagingFile } from './serialize.js';
import { readDecidedStagedWrite } from './history.js';
import { getStagedWriteRow } from '../index-db/staged-writes.js';

async function installFailingPreCommitHook(dataRoot: string): Promise<void> {
  const hookPath = path.join(dataRoot, '.git', 'hooks', 'pre-commit');
  await mkdir(path.dirname(hookPath), { recursive: true });
  await writeFile(hookPath, '#!/bin/sh\necho "pre-commit refused" >&2\nexit 1\n', 'utf8');
  await chmod(hookPath, 0o755);
}

const NOW = '2026-05-13T10:00:00.000Z';
const LATER = '2026-05-13T11:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT = {
  kind: 'agent' as const,
  model: 'claude-sonnet-4-7',
  version: '2026-04-30',
  prompt_template_id: 'research-v1',
};

describe('staging.bulkApprove', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-bulk-approve-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  /**
   * Seed `count` proposed staged writes (each is a `create_person`) and return
   * their staged_request_ids paired with the proposed person IDs.
   */
  async function seedN(
    count: number,
    batchId = 'batch-bulk',
  ): Promise<Array<{ stagedRequestId: string; personId: string }>> {
    const out: Array<{ stagedRequestId: string; personId: string }> = [];
    for (let i = 0; i < count; i++) {
      const stagedRequestId = newRequestId();
      const personId = newPersonId();
      const r = await stage({
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: TEST_IDENTITY,
        now: () => NOW,
        args: {
          requestId: stagedRequestId,
          batchId,
          proposedBy: AGENT,
          targetEntity: personId,
          operation: 'create_person',
          payload: { id: personId, display_name: `Person ${i}` },
        },
      });
      expect(r.ok).toBe(true);
      out.push({ stagedRequestId, personId });
    }
    return out;
  }

  /** applyFnFactory that knows `create_person`. Unknown ops return undefined. */
  function makeApplyFactory() {
    return (operation: string) => {
      if (operation !== 'create_person') return undefined;
      return (tx: import('../transaction/with-transaction.js').TransactionContext, payload: unknown) => {
        const p = payload as { id: string; display_name: string };
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id: p.id,
              type: 'person',
              schemaVersion: 1,
              now: LATER,
              by: { kind: 'human' },
            }),
            display_name: p.display_name,
          },
          body: '# ' + p.display_name + '\n',
        });
      };
    };
  }

  it('5 eligible items → 1 chunk → 1 bulk-chunk commit; staging flipped + canonical written', async () => {
    const seeded = await seedN(5);
    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'verified the batch in spot-check',
        bulkRequestId,
      },
    });

    expect(result.bulk_request_id).toBe(bulkRequestId);
    expect(result.total).toBe(5);
    expect(result.succeeded).toBe(5);
    expect(result.failed).toBe(0);
    expect(result.skipped_terminal).toBe(0);
    expect(result.chunks).toBe(1);
    expect(result.per_item).toHaveLength(5);
    for (const item of result.per_item) {
      expect(item.status).toBe('approved');
      expect(item.approval_request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(item.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    }

    // Approval request ids unique
    const approvalIds = new Set(result.per_item.map((p) => p.approval_request_id));
    expect(approvalIds.size).toBe(5);

    // Staging files flipped
    for (const s of seeded) {
      // Story 26.9: deleted by the chunk commit; read back from history.
      const stagedPath = path.join(dataRoot, 'staging', 'batch-bulk', `${s.stagedRequestId}.md`);
      expect(existsSync(stagedPath)).toBe(false);
      const parsed = (await readDecidedStagedWrite(dataRoot, `staging/batch-bulk/${s.stagedRequestId}.md`))!;
      expect(parsed.frontmatter.status).toBe('approved');
      expect(parsed.frontmatter.human_decision).toBe('approve');
      expect(parsed.frontmatter.human_reasoning).toBe('verified the batch in spot-check');
    }

    // Canonical entities exist
    for (const s of seeded) {
      const row = getEntityRow(idx, s.personId);
      expect(row).toBeDefined();
    }

    // Git history: 5 stage commits + 1 bulk-chunk commit = 6 total
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(6);
    expect(log[0].subject).toMatch(
      /^approve\(bulk-chunk\): 5 writes — bulk [0-9A-HJKMNP-TV-Z]{26} chunk 0$/,
    );
  });

  it('10 eligible items with chunkSize 4 → 3 chunks (4/4/2) → 3 bulk-chunk commits, every item approved', async () => {
    const seeded = await seedN(10);
    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      chunkSize: 4,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'approved in bulk',
        bulkRequestId,
      },
    });

    expect(result.succeeded).toBe(10);
    expect(result.failed).toBe(0);
    expect(result.chunks).toBe(3);

    const log = await gitLog(dataRoot, { limit: 50 });
    // 10 stage commits + 3 bulk-chunk commits = 13
    expect(log).toHaveLength(13);
    expect(log.slice(0, 3).map((c) => c.subject.replace(` — bulk ${bulkRequestId}`, ''))).toEqual([
      'approve(bulk-chunk): 2 writes chunk 2',
      'approve(bulk-chunk): 4 writes chunk 1',
      'approve(bulk-chunk): 4 writes chunk 0',
    ]);
    for (const s of seeded) expect(getEntityRow(idx, s.personId)).toBeDefined();
  });

  it('chunk size: the default is BULK_CHUNK_SIZE (50); larger values are capped there; invalid ones mean the default', () => {
    expect(BULK_CHUNK_SIZE).toBe(50);
    expect(resolveChunkSize(undefined)).toBe(50);
    expect(resolveChunkSize(4)).toBe(4);
    expect(resolveChunkSize(1)).toBe(1);
    expect(resolveChunkSize(50)).toBe(50);
    for (const big of [51, 500, 1_000_000]) expect(resolveChunkSize(big)).toBe(50);
    for (const bad of [0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) expect(resolveChunkSize(bad)).toBe(50);
  });

  it('an invalid chunkSize (0) falls back to the default: 6 items in one chunk', async () => {
    const seeded = await seedN(6);
    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      chunkSize: 0,
      applyFnFactory: makeApplyFactory(),
      args: { stagedRequestIds: seeded.map((s) => s.stagedRequestId), humanReasoning: 'approved in bulk', bulkRequestId },
    });
    expect(result).toMatchObject({ succeeded: 6, failed: 0, chunks: 1 });
    expect((await gitLog(dataRoot, { limit: 1 }))[0]!.subject.replace(` — bulk ${bulkRequestId}`, '')).toBe('approve(bulk-chunk): 6 writes chunk 0');
  });

  it('mixed: 3 eligible + 1 already-approved + 1 unregistered-operation → succeeded=3, skipped=1, failed=1', async () => {
    const seeded = await seedN(3);
    // 4th: seed + approve via single-item approve to put in terminal `approved` state
    const stagedAlreadyApproved = newRequestId();
    const personA = newPersonId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedAlreadyApproved,
        batchId: 'batch-bulk',
        proposedBy: AGENT,
        targetEntity: personA,
        operation: 'create_person',
        payload: { id: personA, display_name: 'Already' },
      },
    });
    await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedAlreadyApproved,
        approvalRequestId: newRequestId(),
        humanReasoning: 'single-approve',
        applyFn: (tx, payload) => {
          const p = payload as { id: string; display_name: string };
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id: p.id,
                type: 'person',
                schemaVersion: 1,
                now: LATER,
                by: { kind: 'human' },
              }),
              display_name: p.display_name,
            },
            body: '',
          });
        },
      },
    });

    // 5th: stage with unregistered operation. We stage with a known op
    // first, then mutate the index row to point to an unknown op.
    const stagedUnregistered = newRequestId();
    const personU = newPersonId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedUnregistered,
        batchId: 'batch-bulk',
        proposedBy: AGENT,
        targetEntity: personU,
        operation: 'create_person',
        payload: { id: personU, display_name: 'Unreg' },
      },
    });
    idx.db
      .prepare('UPDATE staged_writes SET operation = ? WHERE request_id = ?')
      .run('phantom_operation_v0', stagedUnregistered);

    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: [
          ...seeded.map((s) => s.stagedRequestId),
          stagedAlreadyApproved,
          stagedUnregistered,
        ],
        humanReasoning: 'mixed bulk',
        bulkRequestId,
      },
    });

    expect(result.total).toBe(5);
    expect(result.succeeded).toBe(3);
    expect(result.skipped_terminal).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.chunks).toBe(1);

    const approvedItems = result.per_item.filter((p) => p.status === 'approved');
    expect(approvedItems).toHaveLength(3);

    const skipped = result.per_item.find((p) => p.staged_request_id === stagedAlreadyApproved);
    expect(skipped?.status).toBe('skipped_terminal');

    const failed = result.per_item.find((p) => p.staged_request_id === stagedUnregistered);
    expect(failed?.status).toBe('failed');
    expect(failed?.problem).toBeDefined();
    expect(failed?.problem?.title).toBe('Unknown operation for approval');
  });

  it('idempotent: replaying the same bulkRequestId returns the stored aggregate without re-committing', async () => {
    const seeded = await seedN(5);
    const bulkRequestId = newRequestId();
    const args = {
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'replay-test',
        bulkRequestId,
      },
    };

    const first = await bulkApprove(args);
    expect(first.succeeded).toBe(5);

    const logBefore = await gitLog(dataRoot);
    const second = await bulkApprove(args);
    const logAfter = await gitLog(dataRoot);

    expect(second).toEqual(first);
    expect(logBefore.length).toBe(logAfter.length);
  });

  it('handles a single bad ULID id in the input array → that item failed, others proceed', async () => {
    const seeded = await seedN(2);
    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: [seeded[0]!.stagedRequestId, 'not-a-ulid', seeded[1]!.stagedRequestId],
        humanReasoning: 'validation defense',
        bulkRequestId,
      },
    });
    expect(result.total).toBe(3);
    expect(result.succeeded).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.skipped_terminal).toBe(0);
    const bad = result.per_item.find((p) => p.staged_request_id === 'not-a-ulid');
    expect(bad?.status).toBe('failed');
  });

  it('handles an unknown staged_request_id (no row) → that item failed with not-found', async () => {
    const seeded = await seedN(1);
    const ghostId = newRequestId();
    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: [seeded[0]!.stagedRequestId, ghostId],
        humanReasoning: 'ghost defense',
        bulkRequestId,
      },
    });
    expect(result.total).toBe(2);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(1);
    const ghost = result.per_item.find((p) => p.staged_request_id === ghostId);
    expect(ghost?.status).toBe('failed');
    expect(ghost?.problem?.status).toBe(404);
  });

  // Regression: a git-commit failure in the bulk-chunk seal step used to
  // swallow recovery-step errors via `catch { /* tolerate */ }`, leaving the
  // staging row's SQLite status='approved' while the file said 'proposed'.
  // Pre-flight then treated the row as terminal, locking it out of retries
  // forever. These tests pin down that recovery now leaves consistent state
  // and surfaces every step that failed.
  it('git commit fails → recovery flips SQLite + files back to proposed for staged_writes', async () => {
    const seeded = await seedN(3);
    await installFailingPreCommitHook(dataRoot);

    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'commit-fail recovery',
        bulkRequestId,
      },
    });

    expect(result.failed).toBe(3);
    expect(result.succeeded).toBe(0);
    for (const item of result.per_item) {
      expect(item.status).toBe('failed');
      expect(item.problem?.title).toBe('Bulk-chunk commit failed');
      expect(item.problem?.detail).toMatch(/git commit failed/);
      // No recovery-step failures expected on the happy recovery path.
      expect(item.problem?.detail).not.toMatch(/recovery errors:/);
    }

    // Staging file + SQLite staged_writes row must both be back to
    // 'proposed' so a retry isn't blocked by pre-flight's terminal check.
    // (Entity-index vs working-tree consistency is a separate concern;
    // this test pins the staging-row half that was previously zombieing.)
    for (const s of seeded) {
      const stagedPath = path.join(
        dataRoot,
        'staging',
        'batch-bulk',
        `${s.stagedRequestId}.md`,
      );
      const parsed = parseStagingFile(await readFile(stagedPath, 'utf8'));
      expect(parsed.frontmatter.status).toBe('proposed');

      const row = getStagedWriteRow(idx, s.stagedRequestId);
      expect(row?.status).toBe('proposed');
    }
  });

  it('git commit fails + sqlite revert throws → rebuild from disk resyncs SQLite; problem.detail surfaces the failure', async () => {
    const seeded = await seedN(2);
    await installFailingPreCommitHook(dataRoot);

    // Force the compensating UPDATE to throw. The wrap is scoped to that
    // exact statement so the rest of SQLite (including the rebuild's
    // clearStagedWrites + upsertStagedWriteRow path) still works.
    const originalPrepare = idx.db.prepare.bind(idx.db);
    (idx.db as unknown as { prepare: (sql: string) => unknown }).prepare = (
      sql: string,
    ) => {
      if (sql.includes("UPDATE staged_writes SET status = 'proposed'")) {
        return {
          run: () => {
            throw new Error('forced sqlite revert failure');
          },
        };
      }
      return originalPrepare(sql);
    };

    const bulkRequestId = newRequestId();
    const result = await bulkApprove({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      applyFnFactory: makeApplyFactory(),
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'revert-fail recovery',
        bulkRequestId,
      },
    });

    expect(result.failed).toBe(2);
    for (const item of result.per_item) {
      expect(item.problem?.detail).toMatch(/git commit failed/);
      expect(item.problem?.detail).toMatch(/recovery errors:/);
      expect(item.problem?.detail).toMatch(
        /sqliteRevert: forced sqlite revert failure/,
      );
    }

    // Restore prepare so the assertions below read real state.
    (idx.db as unknown as { prepare: (sql: string) => unknown }).prepare =
      originalPrepare;

    // Files are 'proposed' (the failed chunk was rolled back), and rebuild from
    // disk has resynced SQLite to match — no zombie row.
    for (const s of seeded) {
      const stagedPath = path.join(
        dataRoot,
        'staging',
        'batch-bulk',
        `${s.stagedRequestId}.md`,
      );
      const parsed = parseStagingFile(await readFile(stagedPath, 'utf8'));
      expect(parsed.frontmatter.status).toBe('proposed');

      const row = getStagedWriteRow(idx, s.stagedRequestId);
      expect(row?.status).toBe('proposed');
    }
  });
});
