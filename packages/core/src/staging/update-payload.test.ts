import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chmod } from 'node:fs/promises';
import { IndexDatabase, initializeDataRepo, newPersonId, newRequestId, SchemaValidator, gitInit, git, withRepoWriteLock } from '../index.js';
import { stage } from './stage.js';
import { reject } from './reject.js';
import { approve } from './approve.js';
import { rebuild } from './rebuild.js';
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

  const run = (
    stagedRequestId: string,
    requestId = newRequestId(),
    operation = 'create_person',
    value = 'x',
    extra: Partial<Parameters<typeof updateStagedPayload<{ value: string }>>[0]> = {},
  ) =>
    updateStagedPayload<{ value: string }>({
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
      fields: ['tags'],
      replayMatches: () => true,
      ledgerData: { value },
      ...extra,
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
    const msg = await git(dataRoot, ['log', '-1', '--format=%B']);
    expect(msg).toContain(`staged_request_id: ${id}`);
    // Review 35.7 — the commit names the editor and the proposal's batch.
    expect(msg).toMatch(/^provenance: human$/m);
    expect(msg).toMatch(/^batch_id: batch-edit$/m);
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

  // ── Review 35.7 ─────────────────────────────────────────────────────────

  it('a stored result that is not the identical call is request_id_reused, not replayed', async () => {
    const id = await seed();
    const rid = newRequestId();
    expect((await run(id, rid, 'create_person', 'first')).ok).toBe(true);
    const c = await count();
    const r = await run(id, rid, 'create_person', 'second', { replayMatches: () => false });
    expect(r).toMatchObject({ ok: false, code: 'request_id_reused', stored: { ok: true, data: { value: 'first' } } });
    expect(await count()).toBe(c);
  });

  it('a patch outside `fields`, a non-object patch or a throwing patch is invalid and writes nothing', async () => {
    const id = await seed();
    const rel = getStagedWriteRow(idx, id)!.file_path;
    const raw = await readFile(path.join(dataRoot, rel), 'utf8');
    const c = await count();
    expect(await run(id, newRequestId(), 'create_person', 'x', { patch: (p) => ({ ...p, id: newPersonId(), tags: ['x'] }) })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await run(id, newRequestId(), 'create_person', 'x', { patch: (p) => { const n = { ...p }; delete n['display_name']; return n; } })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await run(id, newRequestId(), 'create_person', 'x', { patch: () => [] as never })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await run(id, newRequestId(), 'create_person', 'x', { patch: () => { throw new Error('no'); } })).toMatchObject({ ok: false, code: 'invalid' });
    expect(await count()).toBe(c);
    expect(await readFile(path.join(dataRoot, rel), 'utf8')).toBe(raw);
  });

  it('a patch that changes nothing answers unchanged: no commit, no ledger row', async () => {
    const id = await seed();
    expect((await run(id, newRequestId(), 'create_person', 'same')).ok).toBe(true);
    const c = await count();
    const rid = newRequestId();
    expect(await run(id, rid, 'create_person', 'same')).toEqual({ ok: true, unchanged: true });
    expect(await count()).toBe(c);
    // No ledger row: the id can still do a real edit.
    expect(await run(id, rid, 'create_person', 'other')).toMatchObject({ ok: true, commitSha: expect.any(String) });
  });

  it('the commit subject stays one line whatever the summary holds', async () => {
    const id = await seed();
    expect((await run(id, newRequestId(), 'create_person', 'x', { summary: 'tags\nprovenance: agent:forged@1/x' })).ok).toBe(true);
    const msg = await git(dataRoot, ['log', '-1', '--format=%B']);
    expect(msg.split('\n')[0]).toContain('(tags provenance: agent:forged@1/x)');
    expect(msg.match(/^provenance: /gm)).toEqual(['provenance: ']);
    expect(msg).toMatch(/^provenance: human$/m);
  });

  it('a failed commit leaves the file, the row and git as before (rollback)', async () => {
    const id = await seed();
    const rel = getStagedWriteRow(idx, id)!.file_path;
    const raw = await readFile(path.join(dataRoot, rel), 'utf8');
    const row = getStagedWriteRow(idx, id);
    const head = (await git(dataRoot, ['rev-parse', 'HEAD'])).trim();
    const hook = path.join(dataRoot, '.git', 'hooks', 'pre-commit');
    await writeFile(hook, '#!/bin/sh\nexit 1\n', 'utf8');
    await chmod(hook, 0o755);
    const r = await run(id);
    expect(r).toMatchObject({ ok: false, code: 'failed' });
    expect((await git(dataRoot, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    expect(await readFile(path.join(dataRoot, rel), 'utf8')).toBe(raw);
    expect(getStagedWriteRow(idx, id)).toEqual(row);
    expect(await git(dataRoot, ['status', '--porcelain'])).toBe('');
    await rm(hook);
    // The proposal is still editable.
    expect((await run(id)).ok).toBe(true);
  });

  it('the edit survives an index rebuild (equal row) and a fresh clone', async () => {
    const id = await seed();
    expect((await run(id, newRequestId(), 'create_person', 'kept')).ok).toBe(true);
    const live = getStagedWriteRow(idx, id);
    const fresh = await IndexDatabase.openInMemory();
    try {
      await rebuild(fresh, dataRoot);
      expect(getStagedWriteRow(fresh, id)).toEqual(live);
    } finally {
      fresh.close();
    }
    const cloneRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-update-clone-'));
    try {
      await git(tmpdir(), ['clone', '-q', dataRoot, cloneRoot]);
      const fm = parseStagingFile(await readFile(path.join(cloneRoot, live!.file_path), 'utf8')).frontmatter;
      expect((fm.payload as { tags: string[] }).tags).toEqual(['kept']);
      expect(fm.updated_by).toEqual(HUMAN);
    } finally {
      await rm(cloneRoot, { recursive: true, force: true });
    }
  });

  describe('approve and edit queued together on the write lock', () => {
    const queued = async (first: 'approve' | 'edit') => {
      const id = await seed();
      let seen: unknown;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      // Hold the lock, queue both (FIFO) in the given order, then let them run.
      const holder = withRepoWriteLock(dataRoot, 'test_hold', () => gate);
      const doApprove = () =>
        approve({
          dataRepoRoot: dataRoot,
          index: idx,
          validator,
          identity: IDENTITY,
          args: { stagedRequestId: id, approvalRequestId: newRequestId(), humanReasoning: 'ok', applyFn: (_tx, payload) => void (seen = payload) },
        });
      const doEdit = () => run(id, newRequestId(), 'create_person', 'edited');
      const [a, e] = first === 'approve' ? (() => { const a = doApprove(); const e = doEdit(); return [a, e]; })() : (() => { const e = doEdit(); const a = doApprove(); return [a, e]; })();
      release();
      await holder;
      return { approved: await a, edited: await e, seen };
    };

    it('edit first: the approval applies the edited payload', async () => {
      const { approved, edited, seen } = await queued('edit');
      expect(edited.ok).toBe(true);
      expect(approved.ok).toBe(true);
      expect((seen as { tags?: string[] }).tags).toEqual(['edited']);
    });

    it('approve first: the edit answers decided and the approval stands', async () => {
      const { approved, edited, seen } = await queued('approve');
      expect(approved.ok).toBe(true);
      expect((seen as { tags?: string[] }).tags).toBeUndefined();
      expect(edited).toMatchObject({ ok: false, code: 'decided', status: 'approved' });
    });
  });
});
