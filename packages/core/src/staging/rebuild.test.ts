import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase, gitInit, initializeDataRepo, newRequestId } from '../index.js';
import { rebuild } from './rebuild.js';
import { buildStagingBody, serializeStagingFile } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';

// Helper writes a syntactically and shape-valid staging file.

const NOW = '2026-05-11T10:00:00.000Z';
const AGENT = {
  kind: 'agent' as const,
  model: 'claude-sonnet-4-7',
  version: '2026-04-30',
  prompt_template_id: 'research-v1',
};

interface StagingFileSpec {
  batch: string;
  requestId: string;
  status: 'proposed' | 'approved' | 'rejected';
  operation: string;
  target?: string | null;
}

async function writeStagingFile(dataRoot: string, spec: StagingFileSpec): Promise<void> {
  const dir = path.join(dataRoot, 'staging', spec.batch);
  await mkdir(dir, { recursive: true });
  const fm: StagedWriteFrontmatter = {
    request_id: spec.requestId,
    batch_id: spec.batch,
    status: spec.status,
    proposed_by: AGENT,
    proposed_at: NOW,
    target_entity: spec.target ?? null,
    operation: spec.operation,
    payload: { hello: 'world' },
    human_decision: spec.status === 'proposed' ? null : spec.status === 'approved' ? 'approve' : 'reject',
    human_reasoning: spec.status === 'proposed' ? null : 'because',
    updated: NOW,
    updated_by: spec.status === 'proposed' ? AGENT : { kind: 'human' },
  };
  const body = buildStagingBody();
  await writeFile(path.join(dir, `${spec.requestId}.md`), serializeStagingFile(fm, body), 'utf8');
}

describe('staging.rebuild', () => {
  let dataRoot: string;
  let idx: IndexDatabase;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-rebuild-'));
    await initializeDataRepo(dataRoot);
    // Story 26.9: rebuild also reads git history, so the data repo is a git repo.
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('returns count=0 with no staging files', async () => {
    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(0);
    expect(result.skipped).toEqual([]);
    const count = idx.db
      .prepare<[], { c: number }>('SELECT COUNT(*) as c FROM staged_writes')
      .get();
    expect(count?.c).toBe(0);
  });

  it('reconstructs the table from N files across M batches with mixed statuses', async () => {
    const specs: StagingFileSpec[] = [
      { batch: 'batch-a', requestId: newRequestId(), status: 'proposed', operation: 'create_note' },
      { batch: 'batch-a', requestId: newRequestId(), status: 'approved', operation: 'create_evidence', target: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X' },
      { batch: 'batch-b', requestId: newRequestId(), status: 'rejected', operation: 'create_source' },
      { batch: 'batch-b', requestId: newRequestId(), status: 'proposed', operation: 'attach_to_entity' },
    ];
    for (const spec of specs) {
      await writeStagingFile(dataRoot, spec);
    }

    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(4);
    expect(result.skipped).toEqual([]);

    const rows = idx.db
      .prepare<[], { request_id: string; status: string; batch_id: string; operation: string; target_entity: string | null }>(
        'SELECT request_id, status, batch_id, operation, target_entity FROM staged_writes ORDER BY batch_id, request_id',
      )
      .all();
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.batch_id))).toEqual(new Set(['batch-a', 'batch-b']));
    expect(new Set(rows.map((r) => r.status))).toEqual(
      new Set(['proposed', 'approved', 'rejected']),
    );
    const targeted = rows.find((r) => r.target_entity !== null);
    expect(targeted?.target_entity).toBe('P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });

  it('is idempotent across re-runs', async () => {
    await writeStagingFile(dataRoot, {
      batch: 'batch-1',
      requestId: newRequestId(),
      status: 'proposed',
      operation: 'create_note',
    });
    await writeStagingFile(dataRoot, {
      batch: 'batch-1',
      requestId: newRequestId(),
      status: 'approved',
      operation: 'create_note',
    });

    expect((await rebuild(idx, dataRoot)).count).toBe(2);
    expect((await rebuild(idx, dataRoot)).count).toBe(2);
    expect((await rebuild(idx, dataRoot)).count).toBe(2);

    const count = idx.db
      .prepare<[], { c: number }>('SELECT COUNT(*) as c FROM staged_writes')
      .get();
    expect(count?.c).toBe(2);
  });

  it('skips a staging file whose frontmatter is missing required fields (e.g., status)', async () => {
    await writeStagingFile(dataRoot, {
      batch: 'batch-good',
      requestId: newRequestId(),
      status: 'proposed',
      operation: 'create_note',
    });
    // Author a file with valid YAML frontmatter but missing `status` — would
    // otherwise crash rebuild with a NOT NULL violation on the SQLite upsert.
    await mkdir(path.join(dataRoot, 'staging', 'batch-incomplete'), { recursive: true });
    await writeFile(
      path.join(dataRoot, 'staging', 'batch-incomplete', 'incomplete.md'),
      [
        '---',
        'request_id: 01JX0000000000000000000XYZ',
        'batch_id: batch-incomplete',
        '# status intentionally missing',
        '---',
        '',
      ].join('\n'),
      'utf8',
    );

    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].path).toContain('incomplete.md');
    expect(result.skipped[0].message).toMatch(/status/);
  });

  it('skips malformed staging files and proceeds with the rest', async () => {
    await writeStagingFile(dataRoot, {
      batch: 'batch-1',
      requestId: newRequestId(),
      status: 'proposed',
      operation: 'create_note',
    });
    await writeStagingFile(dataRoot, {
      batch: 'batch-2',
      requestId: newRequestId(),
      status: 'rejected',
      operation: 'create_source',
    });
    await mkdir(path.join(dataRoot, 'staging', 'batch-bad'), { recursive: true });
    await writeFile(
      path.join(dataRoot, 'staging', 'batch-bad', 'malformed.md'),
      'no frontmatter here\n',
      'utf8',
    );

    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(2);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].path).toContain('malformed.md');
  });

  it('truncates existing rows before re-inserting', async () => {
    idx.db
      .prepare(
        `INSERT INTO staged_writes
         (request_id, batch_id, status, proposed_by_agent, proposed_at, target_entity, operation, file_path)
         VALUES ('orphan', 'batch-old', 'proposed', 'm@v/t', '${NOW}', NULL, 'create_note', 'staging/batch-old/orphan.md')`,
      )
      .run();

    const result = await rebuild(idx, dataRoot);
    expect(result.count).toBe(0);

    const row = idx.db
      .prepare<[string], unknown>('SELECT * FROM staged_writes WHERE request_id = ?')
      .get('orphan');
    expect(row).toBeUndefined();
  });
});
