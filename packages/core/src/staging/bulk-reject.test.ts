import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
import { bulkReject } from './bulk-reject.js';
import { parseStagingFile } from './serialize.js';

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
      const parsed = parseStagingFile(await readFile(stagedPath, 'utf8'));
      expect(parsed.frontmatter.status).toBe('rejected');
      expect(parsed.frontmatter.human_decision).toBe('reject');
      expect(parsed.frontmatter.human_reasoning).toBe('duplicates of existing rows');
    }

    const log = await gitLog(dataRoot);
    expect(log[0].subject).toMatch(
      /^reject\(bulk-chunk\): 5 writes — bulk [0-9A-HJKMNP-TV-Z]{26} chunk 0$/,
    );
  });

  it('120 eligible items → 3 chunks', { timeout: 60_000 }, async () => {
    const seeded = await seedN(120);
    const bulkRequestId = newRequestId();
    const result = await bulkReject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestIds: seeded.map((s) => s.stagedRequestId),
        humanReasoning: 'wrong batch upload',
        bulkRequestId,
      },
    });
    expect(result.succeeded).toBe(120);
    expect(result.chunks).toBe(3);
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
});
