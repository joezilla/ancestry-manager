import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase, initializeDataRepo, newPersonId, newRequestId, SchemaValidator, gitInit, git } from '../index.js';
import { stage } from './stage.js';
import { reject } from './reject.js';
import { updateStagedPayload } from './update-payload.js';
import { buildStagingBody, parseStagingFile, serializeStagingFile } from './serialize.js';
import { getStagedWriteRow, upsertStagedWriteRow } from '../index-db/staged-writes.js';

/** Story 35.7 — core `updateStagedPayload`: one committed write per edit. */

const NOW = '2026-05-11T10:00:00.000Z';
const LATER = '2026-05-11T11:00:00.000Z';
const IDENTITY = { name: 'Test User', email: 'test@example.com' };
const AGENT = { kind: 'agent' as const, model: 'claude-test', version: '2026-04-30', prompt_template_id: 'research-v1' };
const HUMAN = { kind: 'human' as const, user: 'olive' };

describe('staging.updateStagedPayload (Story 35.7)', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-update-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });
  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  async function seed(): Promise<string> {
    const requestId = newRequestId();
    const personId = newPersonId();
    const r = await stage({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: IDENTITY,
      now: () => NOW,
      args: { requestId, batchId: 'batch-edit', proposedBy: AGENT, targetEntity: personId, operation: 'create_person', payload: { id: personId, display_name: 'Reppot, Otto' } },
    });
    expect(r.ok).toBe(true);
    return requestId;
  }

  const run = (stagedRequestId: string, requestId = newRequestId(), operation = 'create_person', value = 'x') =>
    updateStagedPayload({
      dataRepoRoot: dataRoot,
      index: idx,
      validator,
      identity: IDENTITY,
      now: () => LATER,
      requestId,
      stagedRequestId,
      operation,
      provenance: HUMAN,
      summary: 'tags',
      patch: (p) => ({ ...p, tags: [value] }),
      ledgerData: { value },
    });
  const count = async () => Number((await git(dataRoot, ['rev-list', '--count', 'HEAD'])).trim());

  it('writes the file and row in one commit; clean tree; updated_by the editor; proposed_at kept', async () => {
    const id = await seed();
    const rel = getStagedWriteRow(idx, id)!.file_path;
    const before = await count();
    const r = await run(id);
    expect(r.ok).toBe(true);
    expect(await count()).toBe(before + 1);
    expect(await git(dataRoot, ['status', '--porcelain'])).toBe('');
    const fm = parseStagingFile(await readFile(path.join(dataRoot, rel), 'utf8')).frontmatter;
    expect((fm.payload as { tags: string[] }).tags).toEqual(['x']);
    expect(fm.updated).toBe(LATER);
    expect(fm.updated_by).toEqual(HUMAN);
    expect(fm.proposed_by).toEqual(AGENT);
    expect(getStagedWriteRow(idx, id)).toMatchObject({ status: 'proposed', proposed_at: NOW });
    expect(await git(dataRoot, ['log', '-1', '--format=%B'])).toContain(`staged_request_id: ${id}`);
  });

  it('a retry of the request id answers the stored data without a second commit', async () => {
    const id = await seed();
    const rid = newRequestId();
    expect((await run(id, rid, 'create_person', 'first')).ok).toBe(true);
    const c = await count();
    const again = await run(id, rid, 'create_person', 'second');
    expect(again).toMatchObject({ ok: true, replayed: true, data: { value: 'first' } });
    expect(await count()).toBe(c);
  });

  it('decided, unknown and other-operation proposals are refused and change nothing', async () => {
    const id = await seed();
    expect(await run(id, newRequestId(), 'create_source')).toMatchObject({ ok: false, code: 'operation_mismatch', actualOperation: 'create_person' });
    expect(await run(newRequestId())).toMatchObject({ ok: false, code: 'not_found' });
    const rj = await reject({ dataRepoRoot: dataRoot, index: idx, validator, identity: IDENTITY, args: { stagedRequestId: id, rejectionRequestId: newRequestId(), humanReasoning: 'no' } });
    expect(rj.ok).toBe(true);
    const c = await count();
    expect(await run(id)).toMatchObject({ ok: false, code: 'decided', status: 'rejected' });
    expect(await count()).toBe(c);
  });

  it('an untracked proposal is committed before the edit, so the edit commit holds only the edit', async () => {
    const id = newRequestId();
    const rel = `staging/batch-open/${id}.md`;
    const fm = {
      request_id: id,
      batch_id: 'batch-open',
      status: 'proposed' as const,
      proposed_by: AGENT,
      proposed_at: NOW,
      target_entity: null,
      operation: 'create_person',
      payload: { id: newPersonId(), display_name: 'Reppot, Ida' },
      updated: NOW,
      updated_by: AGENT,
    };
    await mkdir(path.join(dataRoot, 'staging', 'batch-open'), { recursive: true });
    await writeFile(path.join(dataRoot, rel), serializeStagingFile(fm as never, buildStagingBody('proposed in an open batch')), 'utf8');
    await git(dataRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
    upsertStagedWriteRow(idx, { request_id: id, batch_id: 'batch-open', status: 'proposed', proposed_by_agent: 'x', proposed_at: NOW, target_entity: null, operation: 'create_person', file_path: rel, surety: null });
    const before = await count();
    expect((await run(id)).ok).toBe(true);
    expect(await count()).toBe(before + 2);
    expect(await git(dataRoot, ['log', '-1', '--format=%s', 'HEAD~1'])).toMatch(/^stage\(pre-decision\)/);
    expect((await git(dataRoot, ['diff', '--name-only', 'HEAD~1', 'HEAD'])).trim()).toBe(rel);
    expect(await git(dataRoot, ['status', '--porcelain'])).toBe('');
  });
});
