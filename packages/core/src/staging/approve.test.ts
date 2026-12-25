import { existsSync } from 'node:fs';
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
import { stage } from './stage.js';
import { approve } from './approve.js';
import { parseStagingFile } from './serialize.js';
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

describe('staging.approve', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-approve-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function seedStaged(): Promise<{
    stagedRequestId: string;
    targetEntity: string;
    personId: string;
  }> {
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
        batchId: 'batch-approve',
        proposedBy: AGENT,
        targetEntity: personId,
        operation: 'create_person',
        payload: {
          id: personId,
          display_name: 'Otto Reppot',
        },
      },
    });
    expect(result.ok).toBe(true);
    return { stagedRequestId, targetEntity: personId, personId };
  }

  it('applies the proposed change AND flips the staging file to approved in ONE commit', async () => {
    const { stagedRequestId, personId } = await seedStaged();

    const approvalRequestId = newRequestId();
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId,
        humanReasoning: 'verified against the obituary',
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
            body: '# ' + p.display_name + '\n',
          });
        },
      },
    });

    expect(result.ok).toBe(true);

    // Story 26.9: the decision commit deletes the staging file; the decided
    // proposal is read back from git history.
    const stagedPath = path.join(dataRoot, 'staging', 'batch-approve', `${stagedRequestId}.md`);
    expect(existsSync(stagedPath)).toBe(false);
    const staged = (await readDecidedStagedWrite(dataRoot, `staging/batch-approve/${stagedRequestId}.md`))!;
    expect(staged.frontmatter.status).toBe('approved');
    expect(staged.frontmatter.human_decision).toBe('approve');
    expect(staged.frontmatter.human_reasoning).toBe('verified against the obituary');
    expect(staged.frontmatter.updated).toBe(LATER);
    expect(staged.frontmatter.updated_by.kind).toBe('human');

    // Canonical entity exists
    const entityRow = getEntityRow(idx, personId);
    expect(entityRow?.display_name).toBe('Otto Reppot');

    // staged_writes row updated
    const stagedRow = idx.db
      .prepare<[string], { status: string }>('SELECT status FROM staged_writes WHERE request_id = ?')
      .get(stagedRequestId);
    expect(stagedRow?.status).toBe('approved');

    // Two git commits total: the original `staged(...)` + a new `approved(...)`
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(2);
    expect(log[0].subject).toMatch(/^approved\(create_person\): apply create_person on /);
    expect(log[0].parsedMeta.requestId).toBe(approvalRequestId);
    expect(log[0].parsedMeta.provenance).toBe('human');
    expect(log[0].parsedMeta.reasoning).toContain(`staged_request_id: ${stagedRequestId}`);
    expect(log[0].parsedMeta.reasoning).toContain('verified against the obituary');
  });

  it('idempotent: replaying the same approvalRequestId returns the original result without re-applying', async () => {
    const { stagedRequestId, personId } = await seedStaged();
    const approvalRequestId = newRequestId();
    const callApprove = () =>
      approve({
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        identity: TEST_IDENTITY,
        now: () => LATER,
        args: {
          stagedRequestId,
          approvalRequestId,
          humanReasoning: 'ok',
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

    const first = await callApprove();
    expect(first.ok).toBe(true);
    const second = await callApprove();
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.commitSha).toBe(first.commitSha);

    // Original 1 commit + 1 approval commit = 2; replay did NOT add a third.
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(2);

    // Entity not duplicated
    const entityRow = getEntityRow(idx, personId);
    expect(entityRow).toBeDefined();
  });

  it('refuses to approve a staging file already in a terminal state', async () => {
    const { stagedRequestId } = await seedStaged();

    // First approval
    await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId: newRequestId(),
        humanReasoning: 'first approve',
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

    // Second approval (different approvalRequestId) — must fail terminal-state guard
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId: newRequestId(),
        humanReasoning: 'second attempt',
        applyFn: () => {
          /* should not run */
        },
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.path).toBe('/status');
    expect(result.errors?.[0]?.message).toContain('already approved');
  });

  it('rolls back the staging-file flip when applyFn throws (validation failure inside applyFn)', async () => {
    const { stagedRequestId, personId } = await seedStaged();
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId: newRequestId(),
        humanReasoning: 'broken applyFn',
        applyFn: (tx) => {
          // Write an entity missing display_name -> schema validation fails
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id: personId,
                type: 'person',
                schemaVersion: 1,
                now: LATER,
                by: { kind: 'human' },
              }),
            },
            body: '',
          });
        },
      },
    });
    expect(result.ok).toBe(false);

    // Staging file still in `proposed` state
    const stagingRaw = await readFile(
      path.join(dataRoot, 'staging', 'batch-approve', `${stagedRequestId}.md`),
      'utf8',
    );
    const staged = parseStagingFile(stagingRaw);
    expect(staged.frontmatter.status).toBe('proposed');

    // staged_writes row still proposed
    const row = idx.db
      .prepare<[string], { status: string }>('SELECT status FROM staged_writes WHERE request_id = ?')
      .get(stagedRequestId);
    expect(row?.status).toBe('proposed');

    // Only the original `staged(...)` commit landed
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(log[0].subject).toMatch(/^staged\(create_person\)/);
  });

  it('refuses to reuse an approvalRequestId for a DIFFERENT stagedRequestId (arg-mismatch guard)', async () => {
    // First, successfully approve staged A.
    const { stagedRequestId: stagedA, personId: personA } = await seedStaged();
    const approvalRequestId = newRequestId();
    const first = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedA,
        approvalRequestId,
        humanReasoning: 'approve A',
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
    expect(first.ok).toBe(true);
    expect(personA).toBeDefined();

    // Now seed a SECOND staged write (different stagedRequestId) and attempt
    // to "approve" it with the SAME approvalRequestId we just used.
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
        batchId: 'batch-approve',
        proposedBy: AGENT,
        targetEntity: personB,
        operation: 'create_person',
        payload: { id: personB, display_name: 'Bob' },
      },
    });

    const second = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId: stagedB, // <-- different from first call
        approvalRequestId, // <-- but same approvalRequestId
        humanReasoning: 'attempted reuse',
        applyFn: () => {
          /* should not run */
        },
      },
    });
    expect(second.ok).toBe(false);
    expect(second.errors?.[0]?.path).toBe('/approval_request_id');
    expect(second.errors?.[0]?.message).toContain('reused for a different staged_request_id');
    expect(second.errors?.[0]?.message).toContain(stagedA);
    expect(second.errors?.[0]?.message).toContain(stagedB);

    // Staged B remains in `proposed` state — second call's terminal-state
    // guard never ran because the arg-mismatch caught it first.
    const rowB = idx.db
      .prepare<[string], { status: string }>('SELECT status FROM staged_writes WHERE request_id = ?')
      .get(stagedB);
    expect(rowB?.status).toBe('proposed');
  });

  // ── Story 7.4: editPayload substitution ───────────────────────────────

  it('Story 7.4: substitutes editPayload in BOTH the canonical applyFn and the staged file frontmatter', async () => {
    const { stagedRequestId, personId } = await seedStaged();

    const approvalRequestId = newRequestId();
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId,
        humanReasoning: 'edited then approved',
        editPayload: {
          id: personId,
          display_name: 'Otto Reppot (edited)',
        },
        applyFn: (tx, payload) => {
          // Verify applyFn receives the EDITED payload, not the original.
          const p = payload as { id: string; display_name: string };
          expect(p.display_name).toBe('Otto Reppot (edited)');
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
        },
      },
    });
    expect(result.ok).toBe(true);

    // Canonical store reflects the EDITED display_name (not the original "Otto Reppot")
    const entityRow = getEntityRow(idx, personId);
    expect(entityRow?.display_name).toBe('Otto Reppot (edited)');

    // Staging file frontmatter.payload reflects the EDIT — the permanent
    // record matches what was actually applied.
    const stagedPath = path.join(dataRoot, 'staging', 'batch-approve', `${stagedRequestId}.md`);
    expect(existsSync(stagedPath)).toBe(false);
    const staged = (await readDecidedStagedWrite(dataRoot, `staging/batch-approve/${stagedRequestId}.md`))!;
    expect(staged.frontmatter.status).toBe('approved');
    expect(staged.frontmatter.human_decision).toBe('approve');
    expect(staged.frontmatter.updated_by.kind).toBe('human');
    expect(staged.frontmatter.human_reasoning).toBe('edited then approved');
    const editedPayload = staged.frontmatter.payload as { id: string; display_name: string };
    expect(editedPayload.display_name).toBe('Otto Reppot (edited)');
    expect(editedPayload.id).toBe(personId);

    // Single approve commit (not two) — the canonical write + staging-file
    // flip + edited payload all land atomically. Top-10 Rule 5.
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(2); // 1 stage + 1 approve
    expect(log[0].subject).toMatch(/^approved\(create_person\)/);
  });

  it('Story 7.4: editPayload omitted -> behavior identical to plain approve (no regression)', async () => {
    const { stagedRequestId, personId } = await seedStaged();
    const approvalRequestId = newRequestId();
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId,
        humanReasoning: 'plain approve',
        // editPayload intentionally absent
        applyFn: (tx, payload) => {
          const p = payload as { id: string; display_name: string };
          // applyFn receives the ORIGINAL staged payload
          expect(p.display_name).toBe('Otto Reppot');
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
    expect(result.ok).toBe(true);

    // Staged frontmatter.payload UNCHANGED from the original stage.
    const staged = (await readDecidedStagedWrite(dataRoot, `staging/batch-approve/${stagedRequestId}.md`))!;
    const payload = staged.frontmatter.payload as { id: string; display_name: string };
    expect(payload.display_name).toBe('Otto Reppot');
    expect(payload.id).toBe(personId);
  });

  it('rejects an invalid approvalRequestId before opening a transaction', async () => {
    const { stagedRequestId } = await seedStaged();
    const result = await approve({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => LATER,
      args: {
        stagedRequestId,
        approvalRequestId: 'not-a-ulid',
        humanReasoning: 'x',
        applyFn: () => {
          /* */
        },
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.path).toBe('/approval_request_id');
  });
});
