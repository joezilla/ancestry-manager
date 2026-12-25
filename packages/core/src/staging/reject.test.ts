import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getEntityRow,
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
import { approve } from './approve.js';
import { readDecidedStagedWrite } from './history.js';

const NOW = '2026-05-11T10:00:00.000Z';
const LATER = '2026-05-11T11:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT = {
  kind: 'agent' as const,
  model: 'claude-sonnet-4-7',
  version: '2026-04-30',
  prompt_template_id: 'research-v1',
};

describe('staging.reject', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-reject-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function seedStaged(): Promise<{ stagedRequestId: string; personId: string }> {
    const stagedRequestId = newRequestId();
    const personId = newPersonId();
    const result = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedRequestId,
        batchId: 'batch-reject',
        proposedBy: AGENT,
        targetEntity: personId,
        operation: 'create_person',
        payload: { id: personId, display_name: 'Otto' },
      },
    });
    expect(result.ok).toBe(true);
    return { stagedRequestId, personId };
  }

  it('flips the staging file to rejected in its own commit; no canonical entity touched', async () => {
    const { stagedRequestId, personId } = await seedStaged();
    const result = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        rejectionRequestId: newRequestId(),
        humanReasoning: 'not corroborated by another source',
      },
    });
    expect(result.ok).toBe(true);

    // Story 26.9: the decision commit deletes the staging file; read the
    // decided proposal back from history.
    expect(existsSync(path.join(dataRoot, 'staging', 'batch-reject', `${stagedRequestId}.md`))).toBe(false);
    const staged = (await readDecidedStagedWrite(dataRoot, `staging/batch-reject/${stagedRequestId}.md`))!;
    expect(staged.frontmatter.status).toBe('rejected');
    expect(staged.frontmatter.human_decision).toBe('reject');
    expect(staged.frontmatter.human_reasoning).toBe('not corroborated by another source');
    expect(staged.frontmatter.updated).toBe(LATER);
    expect(staged.frontmatter.updated_by.kind).toBe('human');

    // staged_writes row updated
    const row = idx.db
      .prepare<[string], { status: string }>('SELECT status FROM staged_writes WHERE request_id = ?')
      .get(stagedRequestId);
    expect(row?.status).toBe('rejected');

    // No canonical entity exists (reject does NOT touch canonical store)
    expect(getEntityRow(idx, personId)).toBeUndefined();

    // Two commits: original `staged(...)` + new `rejected(...)`
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(2);
    expect(log[0].subject).toMatch(/^rejected\(create_person\): reject create_person on /);
    expect(log[0].parsedMeta.provenance).toBe('human');
  });

  it('idempotent: replaying the same rejectionRequestId returns the original result with replayed=true', async () => {
    const { stagedRequestId } = await seedStaged();
    const rejectionRequestId = newRequestId();
    const args = {
      stagedRequestId,
      rejectionRequestId,
      humanReasoning: 'no',
    };
    const opts = {
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
    };
    const first = await reject({ ...opts, args });
    expect(first.ok).toBe(true);
    const second = await reject({ ...opts, args });
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.commitSha).toBe(first.commitSha);

    // Two commits total (staged + rejected), replay didn't add a third
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(2);
  });

  it('refuses to reject a staging file already in a terminal state (rejected)', async () => {
    const { stagedRequestId } = await seedStaged();
    await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        rejectionRequestId: newRequestId(),
        humanReasoning: 'first reject',
      },
    });
    const result = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        rejectionRequestId: newRequestId(),
        humanReasoning: 'second attempt',
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.message).toContain('already rejected');
  });

  it('refuses to reuse a rejectionRequestId for a DIFFERENT stagedRequestId (arg-mismatch guard)', async () => {
    const { stagedRequestId: stagedA } = await seedStaged();
    const rejectionRequestId = newRequestId();
    const first = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedA,
        rejectionRequestId,
        humanReasoning: 'first reject',
      },
    });
    expect(first.ok).toBe(true);

    // Seed a second staged write and attempt to reject it with the SAME rejectionRequestId.
    const stagedB = newRequestId();
    const personB = newPersonId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: stagedB,
        batchId: 'batch-reject',
        proposedBy: AGENT,
        targetEntity: personB,
        operation: 'create_person',
        payload: { id: personB, display_name: 'Bob' },
      },
    });

    const second = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedB,
        rejectionRequestId,
        humanReasoning: 'reuse attempt',
      },
    });
    expect(second.ok).toBe(false);
    expect(second.errors?.[0]?.path).toBe('/rejection_request_id');
    expect(second.errors?.[0]?.message).toContain('reused for a different staged_request_id');
  });

  it('refuses to reject a staging file already in a terminal state (approved)', async () => {
    const { stagedRequestId, personId } = await seedStaged();
    await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId: newRequestId(),
        humanReasoning: 'approve first',
        applyFn: (tx, payload) => {
          const p = payload as { id: string; display_name: string };
          tx.writeEntity('person', {
            frontmatter: {
              id: p.id,
              type: 'person',
              schema_version: 1,
              created: LATER,
              created_by: { kind: 'human' },
              updated: LATER,
              updated_by: { kind: 'human' },
              visibility: 'private',
              tags: [],
              display_name: p.display_name,
            },
            body: '',
          });
        },
      },
    });
    expect(getEntityRow(idx, personId)).toBeDefined();

    const result = await reject({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        rejectionRequestId: newRequestId(),
        humanReasoning: 'late reject',
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.message).toContain('already approved');
  });
});
