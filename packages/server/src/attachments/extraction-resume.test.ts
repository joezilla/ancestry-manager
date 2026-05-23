import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  initializeDataRepo,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { resumePendingExtractions } from './extraction-resume.js';

/**
 * Story 14.3 — Startup resume scanner picks up Attachment entities still in
 * `extraction_status: 'pending'` and enqueues them on a stub queue.
 */

const PENDING_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5T';
const SUCCEEDED_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA5V';

describe('resumePendingExtractions (Story 14.3)', () => {
  let dataRoot: string;
  let ctx: ServerContext;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-14-3-resume-'));
    await initializeDataRepo(dataRoot);
    const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
    const index = await IndexDatabase.open(dbPath);
    const validator = new SchemaValidator();
    await validator.init();
    ctx = {
      dataRepoRoot: dataRoot,
      index,
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      port: 0,
      logger: pino({ level: 'silent' }, process.stderr),
      now: () => '2026-05-22T12:00:00.000Z',
    };
  });

  afterEach(async () => {
    ctx.index.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function seedRecord(id: string, status: string): Promise<void> {
    const recordsDir = path.join(dataRoot, 'attachment-records');
    await mkdir(recordsDir, { recursive: true });
    const fm = [
      '---',
      `id: ${id}`,
      'type: attachment',
      'schema_version: 1',
      `extraction_status: ${status}`,
      '---',
      '',
    ].join('\n');
    await writeFile(path.join(recordsDir, `${id}.md`), fm);
  }

  it('enqueues every entity with extraction_status: pending; skips other statuses', async () => {
    await seedRecord(PENDING_ID, 'pending');
    await seedRecord(SUCCEEDED_ID, 'succeeded');

    const enqueued: string[] = [];
    const fakeQueue = {
      enqueue: (id: string) => enqueued.push(id),
      drain: async () => {},
      status: () => ({ pending: 0, in_flight: false, succeeded: 0, failed: 0 }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await resumePendingExtractions(ctx, fakeQueue as any);

    expect(enqueued).toEqual([PENDING_ID]);
  });

  it('no-op when attachment-records/ does not exist', async () => {
    const enqueued: string[] = [];
    const fakeQueue = {
      enqueue: (id: string) => enqueued.push(id),
      drain: async () => {},
      status: () => ({ pending: 0, in_flight: false, succeeded: 0, failed: 0 }),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await resumePendingExtractions(ctx, fakeQueue as any);
    expect(enqueued).toEqual([]);
  });
});
