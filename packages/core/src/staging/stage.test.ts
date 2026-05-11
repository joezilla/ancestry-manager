import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  initializeDataRepo,
  newRequestId,
  SchemaValidator,
  gitInit,
  gitLog,
} from '../index.js';
import { stage } from './stage.js';
import { parseStagingFile } from './serialize.js';
import { stagingFilePath } from './types.js';

const NOW = '2026-05-11T10:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT = {
  kind: 'agent' as const,
  model: 'claude-sonnet-4-7',
  version: '2026-04-30',
  prompt_template_id: 'research-v1',
};

describe('staging.stage', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-stage-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('writes the staging file, upserts the index row, and commits all in one git commit', async () => {
    const requestId = newRequestId();
    const result = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId,
        batchId: 'batch-2026-09-15-reppots',
        proposedBy: AGENT,
        targetEntity: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
        operation: 'create_evidence',
        payload: { surety: 'medium', source_ref: 'S-01HX...', text: 'b. 1850' },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('staged');
    expect(result.data?.requestId).toBe(requestId);
    expect(result.data?.filePath).toBe(
      stagingFilePath('batch-2026-09-15-reppots', requestId),
    );

    // File exists with expected frontmatter
    const filePath = path.join(dataRoot, result.data!.filePath);
    const raw = await readFile(filePath, 'utf8');
    const parsed = parseStagingFile(raw);
    expect(parsed.frontmatter.request_id).toBe(requestId);
    expect(parsed.frontmatter.batch_id).toBe('batch-2026-09-15-reppots');
    expect(parsed.frontmatter.status).toBe('proposed');
    expect(parsed.frontmatter.target_entity).toBe('P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(parsed.frontmatter.operation).toBe('create_evidence');
    expect(parsed.frontmatter.human_decision).toBe(null);
    expect(parsed.frontmatter.human_reasoning).toBe(null);
    expect(parsed.frontmatter.proposed_by.kind).toBe('agent');

    // Payload now lives in frontmatter (was a body-fenced block previously)
    const payload = parsed.frontmatter.payload as { surety: string; text: string };
    expect(payload.surety).toBe('medium');
    expect(payload.text).toBe('b. 1850');

    // staged_writes row
    const row = idx.db
      .prepare<[string], { request_id: string; status: string; batch_id: string; operation: string; target_entity: string | null; proposed_by_agent: string; file_path: string }>(
        'SELECT * FROM staged_writes WHERE request_id = ?',
      )
      .get(requestId);
    expect(row?.status).toBe('proposed');
    expect(row?.operation).toBe('create_evidence');
    expect(row?.batch_id).toBe('batch-2026-09-15-reppots');
    expect(row?.target_entity).toBe('P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(row?.proposed_by_agent).toBe('claude-sonnet-4-7@2026-04-30/research-v1');
    expect(row?.file_path).toBe(result.data!.filePath);

    // Single git commit, agent provenance
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
    expect(log[0].subject).toBe(
      'staged(create_evidence): propose create_evidence on P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    );
    expect(log[0].parsedMeta.provenance).toBe(
      'agent:claude-sonnet-4-7@2026-04-30/research-v1',
    );
    expect(log[0].parsedMeta.batchId).toBe('batch-2026-09-15-reppots');
  });

  it('rejects an invalid request_id before any I/O', async () => {
    const result = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: 'not-a-ulid',
        batchId: 'batch-1',
        proposedBy: AGENT,
        targetEntity: null,
        operation: 'create_note',
        payload: { text: 'hi' },
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.path).toBe('/request_id');
    expect(result.errors?.[0]?.message).toMatch(/26-character Crockford-base32 ULID/);

    // No commits, no staged_writes rows.
    const log = await gitLog(dataRoot).catch(() => []);
    expect(log).toHaveLength(0);
    const count = idx.db
      .prepare<[], { c: number }>('SELECT COUNT(*) as c FROM staged_writes')
      .get();
    expect(count?.c).toBe(0);
  });

  it.each([
    ['batch/with/slashes'],
    ['../escape'],
    ['has spaces'],
    [''],
    ['x'.repeat(101)],
  ])('rejects invalid batch_id: %s', async (badBatch) => {
    const result = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId: newRequestId(),
        batchId: badBatch,
        proposedBy: AGENT,
        targetEntity: null,
        operation: 'create_note',
        payload: {},
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errors?.[0]?.path).toBe('/batch_id');
  });

  it('idempotent: replaying the same request_id returns the original result with replayed=true', async () => {
    const requestId = newRequestId();
    const args = {
      requestId,
      batchId: 'batch-replay',
      proposedBy: AGENT,
      targetEntity: null,
      operation: 'create_note',
      payload: { text: 'hello' },
    };
    const first = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args,
    });
    expect(first.ok).toBe(true);
    expect(first.replayed).toBeFalsy();

    const second = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args,
    });
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.commitSha).toBe(first.commitSha);

    // Only one commit in the log.
    const log = await gitLog(dataRoot);
    expect(log).toHaveLength(1);
  });

  it('files live at staging/<batch-id>/<request-id>.md', async () => {
    const requestId = newRequestId();
    await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: TEST_IDENTITY,
      now: () => NOW,
      args: {
        requestId,
        batchId: 'batch_path_check-01',
        proposedBy: AGENT,
        targetEntity: null,
        operation: 'create_note',
        payload: {},
      },
    });
    const expected = path.join(dataRoot, 'staging', 'batch_path_check-01', `${requestId}.md`);
    const raw = await readFile(expected, 'utf8');
    expect(raw.startsWith('---\n')).toBe(true);
  });
});
