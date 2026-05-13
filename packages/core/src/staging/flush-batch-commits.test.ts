import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitInit } from '../git/commit.js';
import { git } from '../git/exec.js';
import { initializeDataRepo } from '../canonical-store/index.js';
import { BatchCommitBuffer } from './batch-commit-buffer.js';
import { buildChunkCommitMessage, flushBatchCommits } from './flush-batch-commits.js';

/**
 * Story 7.2 — flushBatchCommits tests.
 */

const TEST_IDENTITY = { name: 'Test', email: 'test@example.com' };
const BATCH = '01HX72BATCH000000000000001';

async function makeRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'ancestry-flush-test-'));
  await initializeDataRepo(root);
  await gitInit(root);
  // Need at least one commit for `git commit` to work; initializeDataRepo
  // creates structure but typically doesn't commit. Drop a sentinel.
  await writeFile(path.join(root, '.bootstrap'), 'bootstrap\n', 'utf8');
  await git(root, [
    '-c', `user.name=${TEST_IDENTITY.name}`,
    '-c', `user.email=${TEST_IDENTITY.email}`,
    'add', '.bootstrap',
  ]);
  await git(root, [
    '-c', `user.name=${TEST_IDENTITY.name}`,
    '-c', `user.email=${TEST_IDENTITY.email}`,
    'commit', '-m', 'bootstrap',
  ]);
  // Pre-create staging dir.
  await mkdir(path.join(root, 'staging', '2026-05-13'), { recursive: true });
  return root;
}

async function writeStagingFile(
  root: string,
  relPath: string,
  body = '---\nid: test\n---\n# test\n',
): Promise<void> {
  const absPath = path.join(root, relPath);
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, body, 'utf8');
}

async function countCommits(root: string): Promise<number> {
  const output = await git(root, ['rev-list', '--count', 'HEAD']);
  return Number.parseInt(output, 10);
}

async function lastCommitMessage(root: string): Promise<string> {
  return await git(root, ['log', '-1', '--pretty=%B']);
}

describe('buildChunkCommitMessage', () => {
  it('produces the AC3 structured-message shape', () => {
    const msg = buildChunkCommitMessage(BATCH, 1, [
      { relPath: 'staging/a.md', requestId: '01HXREQ000000000000000001A', operation: 'create_source' },
      { relPath: 'staging/b.md', requestId: '01HXREQ000000000000000002B', operation: 'create_source' },
      { relPath: 'staging/c.md', requestId: '01HXREQ000000000000000003C', operation: 'update_conclusion' },
    ]);
    expect(msg).toContain(`stage(chunk): batch ${BATCH} — 3 writes`);
    expect(msg).toContain(`batch_id: ${BATCH}`);
    expect(msg).toContain('chunk_index: 1');
    expect(msg).toContain('chunk_size: 3');
    // operations alphabetical with counts.
    expect(msg).toContain('operations: create_source × 2, update_conclusion × 1');
    // request_ids comma-joined.
    expect(msg).toContain('request_ids: 01HXREQ000000000000000001A,01HXREQ000000000000000002B,01HXREQ000000000000000003C');
  });

  it('a single-op chunk renders one entry without a comma', () => {
    const msg = buildChunkCommitMessage(BATCH, 5, [
      { relPath: 'staging/only.md', requestId: '01HXREQ00000000000000000N1', operation: 'create_source' },
    ]);
    expect(msg).toContain('operations: create_source × 1');
    expect(msg).toContain('chunk_index: 5');
  });
});

describe('flushBatchCommits', () => {
  let root: string;
  let buf: BatchCommitBuffer;

  beforeEach(async () => {
    root = await makeRepo();
    buf = new BatchCommitBuffer({ chunkSize: 3 });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('commits the pending entries and returns FlushSuccessInfo; buffer is drained', async () => {
    // Write 2 staging files then append them to the buffer.
    await writeStagingFile(root, 'staging/2026-05-13/req-1.md');
    await writeStagingFile(root, 'staging/2026-05-13/req-2.md');
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/req-1.md', requestId: '01HXREQ000000000000000001A', operation: 'create_source' });
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/req-2.md', requestId: '01HXREQ000000000000000002B', operation: 'create_source' });

    const before = await countCommits(root);
    const result = await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH);
    const after = await countCommits(root);

    expect(result).not.toBeNull();
    expect(result?.chunk_index).toBe(1);
    expect(result?.chunk_size).toBe(2);
    expect(result?.commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(result?.request_ids).toEqual(['01HXREQ000000000000000001A', '01HXREQ000000000000000002B']);
    expect(after - before).toBe(1);

    // Commit message contains the trailers.
    const msg = await lastCommitMessage(root);
    expect(msg).toContain(`batch_id: ${BATCH}`);
    expect(msg).toContain('chunk_index: 1');
    expect(msg).toContain('operations: create_source × 2');

    // Buffer drained.
    expect(buf.pendingFor(BATCH)).toEqual([]);
  });

  it('returns null when buffer is empty (idempotent no-op)', async () => {
    const result = await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH);
    expect(result).toBeNull();
    // Second call also no-op.
    const second = await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH);
    expect(second).toBeNull();
  });

  it('concurrent flushes for the SAME batch serialize; second sees empty buffer and returns null', async () => {
    await writeStagingFile(root, 'staging/2026-05-13/req-1.md');
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/req-1.md', requestId: '01HXREQ000000000000000001A', operation: 'create_source' });

    // Fire two flush calls concurrently — they should chain.
    const [a, b] = await Promise.all([
      flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH),
      flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH),
    ]);
    // One drained the buffer; the other was a no-op.
    const wins = [a, b].filter((x) => x !== null);
    const nulls = [a, b].filter((x) => x === null);
    expect(wins).toHaveLength(1);
    expect(nulls).toHaveLength(1);
    // Exactly one commit fired (not double-committed).
    const lastMsg = await lastCommitMessage(root);
    expect(lastMsg).toContain('chunk_index: 1');
  });

  it('chunk_index increments across successive flushes for the same batch', async () => {
    // Flush 1
    await writeStagingFile(root, 'staging/2026-05-13/r1.md');
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/r1.md', requestId: '01HXREQ0000000000000000001', operation: 'create_source' });
    const f1 = await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH);
    expect(f1?.chunk_index).toBe(1);
    // Flush 2
    await writeStagingFile(root, 'staging/2026-05-13/r2.md');
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/r2.md', requestId: '01HXREQ0000000000000000002', operation: 'create_source' });
    const f2 = await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY }, BATCH);
    expect(f2?.chunk_index).toBe(2);
  });

  it('onFlush observability callback fires with the chunk metadata', async () => {
    await writeStagingFile(root, 'staging/2026-05-13/req-x.md');
    buf.appendPending(BATCH, { relPath: 'staging/2026-05-13/req-x.md', requestId: '01HXREQ0000000000000000XYZ', operation: 'create_source' });
    const onFlush = vi.fn();
    await flushBatchCommits({ dataRepoRoot: root, buffer: buf, identity: TEST_IDENTITY, onFlush }, BATCH);
    expect(onFlush).toHaveBeenCalledOnce();
    const info = onFlush.mock.calls[0]![0];
    expect(info.batch_id).toBe(BATCH);
    expect(info.chunk_size).toBe(1);
  });
});
