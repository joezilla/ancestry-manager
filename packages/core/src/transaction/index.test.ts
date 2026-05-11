import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  getEntityRow,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  newRequestId,
  parseFrontmatter,
  SchemaValidator,
  gitInit,
  gitLog,
} from '../index.js';
import { git } from '../git/exec.js';
import { withTransaction, getProcessedRequest, recordProcessedRequest } from './index.js';

const NOW = '2026-05-10T14:30:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

describe('withTransaction', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    // Shared validator across tests (init is async-but-bounded).
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-txn-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('writes an entity, updates the index, and commits to git in one atomic boundary', async () => {
    const id = newPersonId();
    const requestId = newRequestId();
    const result = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'create_person',
          scope: 'person',
          summary: 'Add Otto Reppot',
          requestId,
          provenance: { kind: 'human' },
          reasoning: 'First test commit.',
        },
        identity: TEST_IDENTITY,
        now: () => NOW,
      },
      (tx) => {
        return tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id,
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
            display_name: 'Reppot, Otto',
          },
          body: '# Otto Reppot\n',
        });
      },
    );

    expect(result.ok).toBe(true);
    expect(result.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.replayed).toBeFalsy();

    // File on disk
    const raw = await readFile(path.join(dataRoot, 'people', `${id}.md`), 'utf8');
    const parsed = parseFrontmatter(raw);
    expect(parsed.frontmatter.id).toBe(id);

    // Index row
    const row = getEntityRow(idx, id);
    expect(row).toBeDefined();
    expect(row?.display_name).toBe('Reppot, Otto');

    // Git log
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(log[0].subject).toBe('create_person(person): Add Otto Reppot');
    expect(log[0].parsedMeta.requestId).toBe(requestId);
    expect(log[0].parsedMeta.reasoning).toBe('First test commit.');
  });

  it('idempotency: replaying the same request_id returns the original result without re-applying', async () => {
    const id = newPersonId();
    const requestId = newRequestId();
    const callTxn = () =>
      withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'create_person',
            summary: 'Add Person',
            requestId,
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) =>
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id,
                type: 'person',
                schemaVersion: 1,
                now: NOW,
                by: { kind: 'human' },
              }),
              display_name: 'X',
            },
            body: '',
          }),
      );

    const first = await callTxn();
    expect(first.ok).toBe(true);
    expect(first.replayed).toBeFalsy();

    const second = await callTxn();
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.commitSha).toBe(first.commitSha);

    // Git log shows only one commit
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
  });

  it('validates each write and aborts on schema-validation failure (no file/index/git mutation)', async () => {
    const result = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'create_person',
          summary: 'should fail',
          requestId: newRequestId(),
          provenance: { kind: 'human' },
        },
        identity: TEST_IDENTITY,
      },
      (tx) =>
        tx.writeEntity('person', {
          frontmatter: {
            // Missing display_name — Person schema requires it.
            ...newFrontmatterBase({
              id: newPersonId(),
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
          },
          body: '',
        }),
    );

    expect(result.ok).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors?.some((e) => e.message?.includes('display_name'))).toBe(true);

    // No commits yet (acceptable: failed transaction didn't commit anything,
    // and gitInit alone produced no HEAD commit, so gitLog should be empty
    // or error out).
    const log = await gitLog(dataRoot).catch(() => []);
    expect(log).toHaveLength(0);
  });

  it('multi-write transaction commits all entities in a single git commit', async () => {
    const p1 = newPersonId();
    const p2 = newPersonId();
    const result = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'bulk_import',
          summary: 'Import 2 people',
          requestId: newRequestId(),
          provenance: { kind: 'human' },
        },
        identity: TEST_IDENTITY,
        now: () => NOW,
      },
      (tx) => {
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id: p1,
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
            display_name: 'Person 1',
          },
          body: '',
        });
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id: p2,
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
            display_name: 'Person 2',
          },
          body: '',
        });
        return 'done';
      },
    );

    expect(result.ok).toBe(true);
    expect(result.data).toBe('done');
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(getEntityRow(idx, p1)).toBeDefined();
    expect(getEntityRow(idx, p2)).toBeDefined();
  });

  it('records full structured commit-message metadata (request_id, provenance, reasoning)', async () => {
    const requestId = newRequestId();
    await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'create_evidence',
          summary: 'AI propose evidence',
          requestId,
          batchId: 'batch-2026-09-15-reppots',
          provenance: {
            kind: 'agent',
            model: 'claude-sonnet-4-7',
            version: '2026-04-30',
            prompt_template_id: 'research-v1',
          },
          reasoning: 'Found newspaper obituary matching subject + date range.',
        },
        identity: TEST_IDENTITY,
        now: () => NOW,
      },
      (tx) =>
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id: newPersonId(),
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: {
                kind: 'agent',
                model: 'claude-sonnet-4-7',
                version: '2026-04-30',
                prompt_template_id: 'research-v1',
              },
            }),
            display_name: 'Otto',
          },
          body: '',
        }),
    );

    const log = await gitLog(dataRoot);
    expect(log[0].parsedMeta.requestId).toBe(requestId);
    expect(log[0].parsedMeta.batchId).toBe('batch-2026-09-15-reppots');
    expect(log[0].parsedMeta.provenance).toBe(
      'agent:claude-sonnet-4-7@2026-04-30/research-v1',
    );
    expect(log[0].parsedMeta.reasoning).toBe(
      'Found newspaper obituary matching subject + date range.',
    );
  });

  it('returns the user function value via TransactionResult.data', async () => {
    const result = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'op',
          summary: 's',
          requestId: newRequestId(),
          provenance: { kind: 'human' },
        },
        identity: TEST_IDENTITY,
      },
      (tx) => {
        const id = newPersonId();
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({
              id,
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
            display_name: 'X',
          },
          body: '',
        });
        return { id, status: 'created' };
      },
    );

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('created');
  });

  describe('tx.writeFile (non-entity artifacts)', () => {
    it('writes a fidelity report under reports/ and includes it in the same commit as the entities', async () => {
      const id = newPersonId();
      const requestId = newRequestId();
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'import_gedcom_551',
            summary: 'Import test fixture',
            requestId,
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id,
                type: 'person',
                schemaVersion: 1,
                now: NOW,
                by: { kind: 'human' },
              }),
              display_name: 'Person 1',
            },
            body: '',
          });
          tx.writeFile('reports/gedcom-import-test.md', '# Fidelity Report\n');
          return 'done';
        },
      );

      expect(result.ok).toBe(true);
      // File exists on disk with the expected contents.
      const reportPath = path.join(dataRoot, 'reports', 'gedcom-import-test.md');
      const reportContent = await readFile(reportPath, 'utf8');
      expect(reportContent).toBe('# Fidelity Report\n');
      // Both the entity file and the report appear in the SAME commit.
      const log = await gitLog(dataRoot);
      expect(log).toHaveLength(1);
      // git status is clean (everything committed).
      const status = await git(dataRoot, ['status', '--porcelain']);
      expect(status.trim()).toBe('');
    });

    it('rejects absolute paths', async () => {
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'op',
            summary: 's',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('/etc/passwd', 'malicious');
        },
      );
      expect(result.ok).toBe(false);
      expect(result.errors?.[0]?.message).toContain('absolute');
    });

    it("rejects path traversal ('..')", async () => {
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'op',
            summary: 's',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('reports/../people/escape.md', 'malicious');
        },
      );
      expect(result.ok).toBe(false);
      expect(result.errors?.[0]?.message).toContain('traversal');
    });

    it('rejects writes outside reports/attachments/staging/exports', async () => {
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'op',
            summary: 's',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('people/sneaky.md', 'malicious');
        },
      );
      expect(result.ok).toBe(false);
      expect(result.errors?.[0]?.message).toMatch(/restricted to/);
    });

    it('rejects an empty path', async () => {
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'op',
            summary: 's',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('', 'nope');
        },
      );
      expect(result.ok).toBe(false);
      expect(result.errors?.[0]?.message).toContain('empty');
    });

    it('accepts paths under attachments/, staging/, and exports/', async () => {
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'multi_artifact_write',
            summary: 'Three artifacts',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('attachments/img/test.txt', 'a');
          tx.writeFile('staging/batch-1/req-1.md', 's');
          tx.writeFile('exports/run-1.ged', 'e');
        },
      );
      expect(result.ok).toBe(true);
      // git status is clean (everything committed).
      const status = await git(dataRoot, ['status', '--porcelain']);
      expect(status.trim()).toBe('');
    });
  });

  describe('tx.upsertStagedWrite / tx.deleteStagedWrite (Story 1.8)', () => {
    it('upserts a staged_writes row inside the same atomic boundary as entity writes', async () => {
      const personId = newPersonId();
      const stagedReqId = '01JXSTAGED000000000000000A';
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'staged',
            scope: 'create_evidence',
            summary: 'propose create_evidence',
            requestId: newRequestId(),
            provenance: {
              kind: 'agent',
              model: 'claude-sonnet-4-7',
              version: '2026-04-30',
              prompt_template_id: 'research-v1',
            },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile('staging/batch-1/' + stagedReqId + '.md', '---\nx: 1\n---\nbody\n');
          tx.upsertStagedWrite({
            request_id: stagedReqId,
            batch_id: 'batch-1',
            status: 'proposed',
            proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
            proposed_at: NOW,
            target_entity: personId,
            operation: 'create_evidence',
            file_path: 'staging/batch-1/' + stagedReqId + '.md',
          });
          return 'ok';
        },
      );

      expect(result.ok).toBe(true);

      const row = idx.db
        .prepare<[string], { request_id: string; status: string; batch_id: string }>(
          'SELECT request_id, status, batch_id FROM staged_writes WHERE request_id = ?',
        )
        .get(stagedReqId);
      expect(row?.status).toBe('proposed');
      expect(row?.batch_id).toBe('batch-1');

      // Single commit holds the staging file
      const log = await gitLog(dataRoot);
      expect(log).toHaveLength(1);
      const status = await git(dataRoot, ['status', '--porcelain']);
      expect(status.trim()).toBe('');
    });

    it('rolls back the staged_writes upsert when an entity write fails schema validation', async () => {
      const stagedReqId = '01JXSTAGED000000000000000B';
      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'staged',
            summary: 'should fail',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          // Entity write that fails validation (missing display_name on Person)
          tx.writeEntity('person', {
            frontmatter: {
              ...newFrontmatterBase({
                id: newPersonId(),
                type: 'person',
                schemaVersion: 1,
                now: NOW,
                by: { kind: 'human' },
              }),
            },
            body: '',
          });
          tx.upsertStagedWrite({
            request_id: stagedReqId,
            batch_id: 'batch-rollback',
            status: 'proposed',
            proposed_by_agent: 'human',
            proposed_at: NOW,
            target_entity: null,
            operation: 'create_person',
            file_path: 'staging/batch-rollback/' + stagedReqId + '.md',
          });
        },
      );

      expect(result.ok).toBe(false);

      // Validation aborts BEFORE the SQLite transaction opens, so the
      // staged_writes table must remain empty (atomicity holds).
      const row = idx.db
        .prepare<[string], unknown>('SELECT * FROM staged_writes WHERE request_id = ?')
        .get(stagedReqId);
      expect(row).toBeUndefined();
    });

    it('deleteStagedWrite removes a row inside the transaction', async () => {
      const stagedReqId = '01JXSTAGED000000000000000C';
      // Seed a row directly so we have something to delete.
      idx.db
        .prepare(
          `INSERT INTO staged_writes (request_id, batch_id, status, proposed_by_agent,
             proposed_at, target_entity, operation, file_path)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          stagedReqId,
          'batch-del',
          'proposed',
          'human',
          NOW,
          null,
          'create_note',
          'staging/batch-del/' + stagedReqId + '.md',
        );

      const result = await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'merge_staging',
            summary: 'clean up old staged writes',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          // Need at least one entity or file write to make a real commit; use
          // a no-op writeFile to keep the transaction non-empty.
          tx.writeFile('reports/merge-' + stagedReqId + '.md', '# merged\n');
          tx.deleteStagedWrite(stagedReqId);
        },
      );

      expect(result.ok).toBe(true);
      const row = idx.db
        .prepare<[string], unknown>('SELECT * FROM staged_writes WHERE request_id = ?')
        .get(stagedReqId);
      expect(row).toBeUndefined();
    });

    it('upsert is idempotent: re-running with the same request_id updates the row in place', async () => {
      const stagedReqId = '01JXSTAGED000000000000000D';
      const baseRow = {
        request_id: stagedReqId,
        batch_id: 'batch-idempotent',
        status: 'proposed' as const,
        proposed_by_agent: 'claude@v1/t1',
        proposed_at: NOW,
        target_entity: null,
        operation: 'create_note',
        file_path: 'staging/batch-idempotent/' + stagedReqId + '.md',
      };

      await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'staged',
            summary: 'first stage',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile(baseRow.file_path, '---\nstatus: proposed\n---\n');
          tx.upsertStagedWrite(baseRow);
        },
      );

      // Second transaction updates the row to approved
      await withTransaction(
        {
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          meta: {
            operation: 'approved',
            summary: 'flip to approved',
            requestId: newRequestId(),
            provenance: { kind: 'human' },
          },
          identity: TEST_IDENTITY,
          now: () => NOW,
        },
        (tx) => {
          tx.writeFile(baseRow.file_path, '---\nstatus: approved\n---\n');
          tx.upsertStagedWrite({ ...baseRow, status: 'approved' });
        },
      );

      const row = idx.db
        .prepare<[string], { status: string }>(
          'SELECT status FROM staged_writes WHERE request_id = ?',
        )
        .get(stagedReqId);
      expect(row?.status).toBe('approved');

      // One row, not two
      const count = idx.db
        .prepare<[], { c: number }>('SELECT COUNT(*) as c FROM staged_writes')
        .get();
      expect(count?.c).toBe(1);
    });
  });
});

describe('idempotency table', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('records and retrieves a processed request', () => {
    recordProcessedRequest(idx, 'req-1', { ok: true, data: 'foo' });
    expect(getProcessedRequest(idx, 'req-1')).toEqual({ ok: true, data: 'foo' });
  });

  it('returns null for unknown request ids', () => {
    expect(getProcessedRequest(idx, 'unknown')).toBeNull();
  });

  it('trims oldest entries when maxKept is exceeded', () => {
    for (let i = 0; i < 15; i++) {
      recordProcessedRequest(
        idx,
        `req-${i}`,
        { i },
        { maxKept: 10, now: `2026-05-10T14:00:${String(i).padStart(2, '0')}.000Z` },
      );
    }
    const remaining = idx.db
      .prepare<[], { c: number }>('SELECT COUNT(*) as c FROM processed_requests')
      .get();
    expect(remaining?.c).toBe(10);
    // The 5 oldest (req-0..req-4) should have been pruned
    expect(getProcessedRequest(idx, 'req-0')).toBeNull();
    expect(getProcessedRequest(idx, 'req-14')).toEqual({ i: 14 });
  });
});
