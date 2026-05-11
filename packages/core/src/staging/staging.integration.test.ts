import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
import { approve } from './approve.js';
import { list } from './list.js';
import { rebuild } from './rebuild.js';
import { reject } from './reject.js';
import { stage } from './stage.js';

const NOW = '2026-05-11T10:00:00.000Z';
const T1 = '2026-05-11T11:00:00.000Z';
const T2 = '2026-05-11T12:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT = {
  kind: 'agent' as const,
  model: 'claude-sonnet-4-7',
  version: '2026-04-30',
  prompt_template_id: 'research-v1',
};

describe('staging integration: stage → list → approve/reject → rebuild → list', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-int-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('end-to-end flow: stage two, approve one, reject one, rebuild, verify', async () => {
    // Stage A (will be approved) — proposes creating a Person
    const stagedA = newRequestId();
    const personA = newPersonId();
    const rA = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedA,
        batchId: 'batch-int',
        proposedBy: AGENT,
        targetEntity: personA,
        operation: 'create_person',
        payload: { id: personA, display_name: 'Alice' },
      },
    });
    expect(rA.ok).toBe(true);

    // Stage B (will be rejected) — proposes creating another Person
    const stagedB = newRequestId();
    const personB = newPersonId();
    const rB = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedB,
        batchId: 'batch-int',
        proposedBy: AGENT,
        targetEntity: personB,
        operation: 'create_person',
        payload: { id: personB, display_name: 'Bob' },
      },
    });
    expect(rB.ok).toBe(true);

    // list() sees both as proposed
    const afterStage = list(idx);
    expect(afterStage.total).toBe(2);
    expect(afterStage.rows.every((r) => r.status === 'proposed')).toBe(true);

    // Approve A
    const approveA = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => T1,
      args: {
        stagedRequestId: stagedA,
        approvalRequestId: newRequestId(),
        humanReasoning: 'Alice matches the obituary photo caption',
        applyFn: (tx, payload) => {
          const p = payload as { id: string; display_name: string };
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id: p.id,
                type: 'person',
                schemaVersion: 1,
                now: T1,
                by: { kind: 'human' },
              }),
              display_name: p.display_name,
            },
            body: '',
          });
        },
      },
    });
    expect(approveA.ok).toBe(true);

    // Reject B
    const rejectB = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => T2,
      args: {
        stagedRequestId: stagedB,
        rejectionRequestId: newRequestId(),
        humanReasoning: "Can't corroborate Bob",
      },
    });
    expect(rejectB.ok).toBe(true);

    // Canonical store: A exists, B does not
    expect(getEntityRow(idx, personA)).toBeDefined();
    expect(getEntityRow(idx, personB)).toBeUndefined();

    // list by status
    expect(list(idx, { status: 'approved' }).total).toBe(1);
    expect(list(idx, { status: 'rejected' }).total).toBe(1);
    expect(list(idx, { status: 'proposed' }).total).toBe(0);

    // Git log: stageA, stageB, approveA, rejectB = 4 commits
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(4);
    const subjects = log.map((l) => l.subject);
    expect(subjects.some((s) => s.startsWith('rejected(create_person)'))).toBe(true);
    expect(subjects.some((s) => s.startsWith('approved(create_person)'))).toBe(true);
    expect(subjects.filter((s) => s.startsWith('staged(create_person)')).length).toBe(2);

    // staging files on disk reflect terminal states
    const fileA = await readFile(
      path.join(dataRoot, 'staging', 'batch-int', `${stagedA}.md`),
      'utf8',
    );
    expect(fileA).toContain('status: approved');
    const fileB = await readFile(
      path.join(dataRoot, 'staging', 'batch-int', `${stagedB}.md`),
      'utf8',
    );
    expect(fileB).toContain('status: rejected');

    // Rebuild rebuilds the table from files; counts and statuses match
    const rebuilt = await rebuild(idx, dataRoot);
    expect(rebuilt.count).toBe(2);
    expect(list(idx, { status: 'approved' }).total).toBe(1);
    expect(list(idx, { status: 'rejected' }).total).toBe(1);
  });

  it('rebuild after deleting and re-opening the in-memory db reproduces the staged_writes table', async () => {
    // Stage one proposed write
    const stagedId = newRequestId();
    const targetId = newPersonId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedId,
        batchId: 'batch-restore',
        proposedBy: AGENT,
        targetEntity: targetId,
        operation: 'create_evidence',
        payload: { surety: 'medium', text: 'b. 1850' },
      },
    });
    expect(list(idx, {}).total).toBe(1);

    // Simulate index loss: close and re-open a fresh in-memory index
    idx.close();
    idx = await IndexDatabase.openInMemory();
    expect(list(idx, {}).total).toBe(0); // fresh empty index

    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(1);
    const rows = list(idx, {}).rows;
    expect(rows[0].request_id).toBe(stagedId);
    expect(rows[0].target_entity).toBe(targetId);
    expect(rows[0].status).toBe('proposed');
  });
});
