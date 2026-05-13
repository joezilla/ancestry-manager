import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  initializeDataRepo,
  gitInit,
  git,
  SchemaValidator,
  StagedWritesEventHub,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';
import { recoverOrphanStagingFiles } from '../recovery.js';

/**
 * Story 7.2 — chunked-commit + idempotency tests.
 *
 * End-to-end through the HTTP path: start_batch → many create_source →
 * end_batch. Asserts on git log shape and `staged_writes` rebuild
 * correctness.
 */

const AGENT_HEADERS = {
  'x-ai-model': 'claude-sonnet-4-7',
  'x-ai-version': '2026-04-30',
  'x-ai-prompt-template-id': 'research-v1',
};

interface TestCtx {
  ctx: ServerContext;
  app: FastifyInstance;
  cleanup: () => Promise<void>;
  /** Server-authored commits since this baseline (snapshotted in beforeEach). */
  baselineCommitCount: number;
}

async function makeServer(chunkSize = 10): Promise<TestCtx> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-chunked-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  // Bootstrap commit so `git rev-list` has a HEAD to count from.
  await writeFile(path.join(dataRoot, '.bootstrap'), 'bootstrap\n', 'utf8');
  await git(dataRoot, [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    'add', '.bootstrap',
  ]);
  await git(dataRoot, [
    '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    'commit', '-m', 'bootstrap',
  ]);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
  const validator = new SchemaValidator();
  await validator.init();
  let counter = 0;
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer({ chunkSize }),
    identity: { name: 'Test', email: 'test@example.com' },
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => {
      counter += 1;
      return `2026-05-13T12:00:00.${String(counter).padStart(3, '0')}Z`;
    },
  };
  const registry = buildDefaultRegistry();
  const app = await buildApp({ ctx, registry });
  const baselineCommitCount = await countCommits(dataRoot);
  return {
    ctx,
    app,
    cleanup: async () => {
      await app.close();
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
    baselineCommitCount,
  };
}

async function countCommits(root: string): Promise<number> {
  const out = await git(root, ['rev-list', '--count', 'HEAD']);
  return Number.parseInt(out, 10);
}

async function startBatch(app: FastifyInstance, description: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/start_batch',
    headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
    payload: { description },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { batch_id: string }).batch_id;
}

async function endBatch(app: FastifyInstance, batchId: string): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/end_batch',
    headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
    payload: { batch_id: batchId },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { total_writes: number }).total_writes;
}

async function stageCreateSource(
  app: FastifyInstance,
  title: string,
  batchId?: string,
): Promise<{ request_id: string; statusCode: number; replayedHeader?: string }> {
  const payload: Record<string, unknown> = { title };
  if (batchId !== undefined) payload._batch_id = batchId;
  const res = await app.inject({
    method: 'POST',
    url: '/api/create_source',
    headers: { 'content-type': 'application/json', ...AGENT_HEADERS },
    payload,
  });
  return {
    statusCode: res.statusCode,
    request_id: (res.json() as { request_id: string }).request_id,
    replayedHeader: (res.headers['x-replayed'] as string | undefined) ?? undefined,
  };
}

describe('Story 7.2 — chunked commits + idempotency', () => {
  let tctx: TestCtx;

  afterEach(async () => {
    await tctx.cleanup();
  });

  it('12 stages against an open lifecycle batch produce ≤2 server-authored commits (chunk_size=10)', async () => {
    tctx = await makeServer(10);
    const batchId = await startBatch(tctx.app, 'twelve-stage test');

    for (let i = 0; i < 12; i += 1) {
      const r = await stageCreateSource(tctx.app, `Source ${i}`, batchId);
      expect(r.statusCode).toBe(200);
    }
    await endBatch(tctx.app, batchId);

    const total = await countCommits(tctx.ctx.dataRepoRoot);
    // Server-authored commits = total - baseline. Should be exactly 2:
    // chunk 1 (10 writes) + chunk 2 (2 writes flushed by end_batch).
    expect(total - tctx.baselineCommitCount).toBe(2);
  });

  it('100 stages against an open lifecycle batch produce ≤10 server-authored commits', async () => {
    tctx = await makeServer(10);
    const batchId = await startBatch(tctx.app, 'hundred-stage test');
    for (let i = 0; i < 100; i += 1) {
      await stageCreateSource(tctx.app, `S ${i}`, batchId);
    }
    await endBatch(tctx.app, batchId);
    const total = await countCommits(tctx.ctx.dataRepoRoot);
    const serverCommits = total - tctx.baselineCommitCount;
    expect(serverCommits).toBeLessThanOrEqual(10);
    // And exactly 10 for an even multiple of chunk_size.
    expect(serverCommits).toBe(10);
  });

  it('chunk commit messages contain the AC3 structured trailers', async () => {
    tctx = await makeServer(2);
    const batchId = await startBatch(tctx.app, 'message-shape test');
    await stageCreateSource(tctx.app, 'a', batchId);
    await stageCreateSource(tctx.app, 'b', batchId);
    // Two stages with chunk_size=2 → auto-flush after the second.
    // Inspect the most recent commit message.
    const msg = await git(tctx.ctx.dataRepoRoot, ['log', '-1', '--pretty=%B']);
    expect(msg).toContain(`batch_id: ${batchId}`);
    expect(msg).toContain('chunk_index:');
    expect(msg).toContain('chunk_size: 2');
    expect(msg).toContain('operations: create_source × 2');
    expect(msg).toContain('request_ids:');
    await endBatch(tctx.app, batchId);
  });

  it('free-form _batch_id (no batches row) keeps commit-per-write behavior', async () => {
    tctx = await makeServer(10);
    // No start_batch — pass a free-form _batch_id directly.
    const freeformId = '01HX72FREEFORM00000000ZZ00';
    for (let i = 0; i < 5; i += 1) {
      await stageCreateSource(tctx.app, `freeform ${i}`, freeformId);
    }
    const total = await countCommits(tctx.ctx.dataRepoRoot);
    // 5 stages = 5 commits, one per write. Confirms Story 6.3-style
    // free-form ids opt OUT of chunking.
    expect(total - tctx.baselineCommitCount).toBe(5);
  });

  it('rebuild() from the staging/ directory reproduces all rows after chunked commits', async () => {
    tctx = await makeServer(10);
    const batchId = await startBatch(tctx.app, 'rebuild test');
    for (let i = 0; i < 15; i += 1) {
      await stageCreateSource(tctx.app, `R ${i}`, batchId);
    }
    await endBatch(tctx.app, batchId);

    // Drop the staged_writes table + rebuild from disk.
    tctx.ctx.index.db.exec('DELETE FROM staged_writes');
    const { rebuild, list } = await import('@ancestry-manager/core');
    const rebuildResult = await rebuild(tctx.ctx.index, tctx.ctx.dataRepoRoot);
    expect(rebuildResult.count).toBe(15);
    const rows = list(tctx.ctx.index, {}).rows;
    expect(rows).toHaveLength(15);
  });
});

describe('Story 7.2 — idempotent replay', () => {
  let tctx: TestCtx;
  afterEach(async () => {
    await tctx.cleanup();
  });

  it('replay of the same x-request-id returns the same body + x-replayed: true header', async () => {
    tctx = await makeServer(10);
    // Crockford-base32 ULID — no I, L, O, U.
    const requestId = '01HX72REPYAA0000000000000A';
    const send = () =>
      tctx.app.inject({
        method: 'POST',
        url: '/api/create_source',
        headers: {
          'content-type': 'application/json',
          'x-request-id': requestId,
          ...AGENT_HEADERS,
        },
        payload: { title: 'replay test' },
      });
    const first = await send();
    expect(first.statusCode).toBe(200);
    expect(first.headers['x-replayed']).toBeUndefined();
    const firstBody = first.json() as { request_id: string };
    expect(firstBody.request_id).toBe(requestId);

    const second = await send();
    expect(second.statusCode).toBe(200);
    expect(second.headers['x-replayed']).toBe('true');
    expect((second.json() as { request_id: string }).request_id).toBe(requestId);
  });

  it('replay does NOT bump total_writes a second time (regression guard)', async () => {
    tctx = await makeServer(10);
    const batchId = await startBatch(tctx.app, 'replay-counter test');
    const requestId = '01HX72REPCNT00000000000XYZ';
    const stage = () =>
      tctx.app.inject({
        method: 'POST',
        url: '/api/create_source',
        headers: {
          'content-type': 'application/json',
          'x-request-id': requestId,
          ...AGENT_HEADERS,
        },
        payload: { title: 'counter test', _batch_id: batchId },
      });
    await stage();
    await stage(); // replay
    const total = await endBatch(tctx.app, batchId);
    // Only the first call counted.
    expect(total).toBe(1);
  });
});

describe('Story 7.2 — startup recovery', () => {
  it('commits orphan uncommitted staging files in one rollup commit', async () => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-recovery-'));
    try {
      await initializeDataRepo(dataRoot);
      await gitInit(dataRoot);
      // Bootstrap so HEAD exists.
      await writeFile(path.join(dataRoot, '.bootstrap'), 'b\n', 'utf8');
      await git(dataRoot, [
        '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'add', '.bootstrap',
      ]);
      await git(dataRoot, [
        '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '-m', 'bootstrap',
      ]);

      // Simulate a crashed mid-batch: write a staging file directly to disk
      // WITHOUT committing it.
      const orphanPath = path.join(dataRoot, 'staging', '2026-05-13');
      await mkdir(orphanPath, { recursive: true });
      await writeFile(
        path.join(orphanPath, '01HX72ORPHAN00000000000001.md'),
        '---\nrequest_id: 01HX72ORPHAN00000000000001\nstatus: proposed\n---\n',
        'utf8',
      );

      const before = await git(dataRoot, ['rev-list', '--count', 'HEAD']);
      const result = await recoverOrphanStagingFiles({
        dataRepoRoot: dataRoot,
        logger: pino({ level: 'silent' }, process.stderr),
        identity: { name: 'Test', email: 'test@example.com' },
      });
      const after = await git(dataRoot, ['rev-list', '--count', 'HEAD']);

      expect(result.uncommittedFiles).toBe(1);
      expect(result.recoveryCommit).toMatch(/^[0-9a-f]{40}$/);
      expect(Number.parseInt(after, 10) - Number.parseInt(before, 10)).toBe(1);

      // Commit message contains the recovery marker.
      const msg = await git(dataRoot, ['log', '-1', '--pretty=%B']);
      expect(msg).toContain('stage(recovery)');
      expect(msg).toContain('1 orphan file');
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });

  it('is a no-op when there are no orphans', async () => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-recovery-clean-'));
    try {
      await initializeDataRepo(dataRoot);
      await gitInit(dataRoot);
      await writeFile(path.join(dataRoot, '.bootstrap'), 'b\n', 'utf8');
      await git(dataRoot, [
        '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'add', '.bootstrap',
      ]);
      await git(dataRoot, [
        '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '-m', 'bootstrap',
      ]);
      const result = await recoverOrphanStagingFiles({
        dataRepoRoot: dataRoot,
        logger: pino({ level: 'silent' }, process.stderr),
      });
      expect(result.uncommittedFiles).toBe(0);
      expect(result.recoveryCommit).toBeNull();
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });
});
