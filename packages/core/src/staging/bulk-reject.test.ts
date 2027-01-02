import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  initializeDataRepo,
  newPersonId,
  newRequestId,
  SchemaValidator,
  gitInit,
  gitLog,
} from '../index.js';
import { stage } from './stage.js';
import { reject } from './reject.js';
import { bulkReject, BULK_CHUNK_SIZE } from './bulk-reject.js';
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

describe('staging.bulkReject', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-bulk-reject-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function seedN(count: number) {
    const out: Array<{ stagedRequestId: string; personId: string }> = [];
    for (let i = 0; i < count; i++) {
      const stagedRequestId = newRequestId();
      const personId = newPersonId();
      await stage({
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: TEST_IDENTITY,
        now: () => NOW,
        args: {
          requestId: stagedRequestId,
          batchId: 'batch-bulk-rej',
          proposedBy: AGENT,
          targetEntity: personId,
          operation: 'create_person',
          payload: { id: personId, display_name: `Person ${i}` },
        },
      });
      out.push({ stagedRequestId, personId });
    }
    return out;
  }

  it('5 eligible items → 1 chunk → staging flipped to rejected; canonical untouched', async () => {
    const seeded = await seedN(5);
    const bulkRequestId = newRequestId();
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'duplicates of existing rows',
        bulkRequestId,
      },
    });
    expect(result.succeeded).toBe(5);
    expect(result.chunks).toBe(1);

    for (const s of seeded) {
      const stagedPath = path.join(dataRoot, 'staging', 'batch-bulk-rej', `${s.stagedRequestId}.md`);
      expect(existsSync(stagedPath)).toBe(false);
      const parsed = (await readDecidedStagedWrite(dataRoot, `staging/batch-bulk-rej/${s.stagedRequestId}.md`))!;
      expect(parsed.frontmatter.status).toBe('rejected');
      expect(parsed.frontmatter.human_decision).toBe('reject');
      expect(parsed.frontmatter.human_reasoning).toBe('duplicates of existing rows');
    }

    const log = await gitLog(dataRoot);
    expect(log[0].subject).toMatch(
      /^reject\(bulk-chunk\): 5 writes — bulk [0-9A-HJKMNP-TV-Z]{26} chunk 0$/,
    );
  });

  it('10 eligible items with chunkSize 4 → 3 chunks (4/4/2), one commit each, every item rejected', async () => {
    const seeded = await seedN(10);
    const bulkRequestId = newRequestId();
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      chunkSize: 4,
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'wrong batch upload',
        bulkRequestId,
      },
    });
    expect(result.succeeded).toBe(10);
    expect(result.chunks).toBe(3);
    const subjects = (await gitLog(dataRoot, { limit: 20 })).slice(0, 3).map((c) => c.subject);
    expect(subjects.map((s) => s.replace(/ — bulk \S+/, ''))).toEqual([
      'reject(bulk-chunk): 2 writes chunk 2',
      'reject(bulk-chunk): 4 writes chunk 1',
      'reject(bulk-chunk): 4 writes chunk 0',
    ]);
    for (const s of seeded) expect(getStagedWriteRow(idx, s.stagedRequestId)?.status).toBe('rejected');
  });

  it('the default chunk is BULK_CHUNK_SIZE (50)', () => {
    expect(BULK_CHUNK_SIZE).toBe(50);
  });

  it('an invalid (NaN) or oversized (500) chunkSize means the default: 3 items in one chunk', async () => {
    for (const chunkSize of [Number.NaN, 500]) {
      const seeded = await seedN(3);
      const bulkRequestId = newRequestId();
      const result = await bulkReject({
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: TEST_IDENTITY,
        now: () => LATER,
        chunkSize,
        args: { stagedRequestIds: seeded.map((s) => s.stagedRequestId), humanReasoning: 'wrong batch upload', bulkRequestId },
      });
      expect(result, `chunkSize ${chunkSize}`).toMatchObject({ succeeded: 3, chunks: 1 });
      expect((await gitLog(dataRoot, { limit: 1 }))[0]!.subject.replace(/ — bulk \S+/, '')).toBe('reject(bulk-chunk): 3 writes chunk 0');
    }
  });

  it('mixed: 3 eligible + 1 already-rejected → succeeded=3, skipped=1', async () => {
    const seeded = await seedN(3);

    const stagedAlreadyRejected = newRequestId();
    const personR = newPersonId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedAlreadyRejected,
        batchId: 'batch-bulk-rej',
        proposedBy: AGENT,
        targetEntity: personR,
        operation: 'create_person',
        payload: { id: personR, display_name: 'Rejectee' },
      },
    });
    await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedAlreadyRejected,
        rejectionRequestId: newRequestId(),
        humanReasoning: 'single-reject',
      },
    });

    const bulkRequestId = newRequestId();
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestIds: [
          ...seeded.map((s) => s.stagedRequestId),
          stagedAlreadyRejected,
        ],
        humanReasoning: 'mixed bulk reject',
        bulkRequestId,
      },
    });
    expect(result.total).toBe(4);
    expect(result.succeeded).toBe(3);
    expect(result.skipped_terminal).toBe(1);
    expect(result.failed).toBe(0);
  });

  it('idempotent: replaying same bulkRequestId returns cached aggregate without re-committing', async () => {
    const seeded = await seedN(3);
    const bulkRequestId = newRequestId();
    const args = {
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'replay test',
        bulkRequestId,
      },
    };
    const first = await bulkReject(args);
    const logBefore = await gitLog(dataRoot);
    const second = await bulkReject(args);
    const logAfter = await gitLog(dataRoot);

    expect(second).toEqual(first);
    expect(logAfter.length).toBe(logBefore.length);
  });

  // Regression: mirrors the bulk-approve recovery tests — the prior
  // `catch { /* tolerate */ }` blocks could leave SQLite='rejected' while
  // the file said 'proposed', locking the row out of any retry. See
  // bulk-approve.test.ts for the matching cases.
  it('git commit fails → recovery flips SQLite + files back to proposed', async () => {
    const seeded = await seedN(3);
    await installFailingPreCommitHook(dataRoot);

    const bulkRequestId = newRequestId();
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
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
      expect(item.problem?.detail).not.toMatch(/recovery errors:/);
    }

    for (const s of seeded) {
      const stagedPath = path.join(
        dataRoot,
        'staging',
        'batch-bulk-rej',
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
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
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

    (idx.db as unknown as { prepare: (sql: string) => unknown }).prepare =
      originalPrepare;

    for (const s of seeded) {
      const stagedPath = path.join(
        dataRoot,
        'staging',
        'batch-bulk-rej',
        `${s.stagedRequestId}.md`,
      );
      const parsed = parseStagingFile(await readFile(stagedPath, 'utf8'));
      expect(parsed.frontmatter.status).toBe('proposed');

      const row = getStagedWriteRow(idx, s.stagedRequestId);
      expect(row?.status).toBe('proposed');
    }
  });
});
