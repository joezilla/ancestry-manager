import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  formatCommitMessage,
  getStagedWriteRow,
  git,
  gitInit,
  initializeDataRepo,
  newRequestId,
} from '../index.js';
import { countAtRev } from '../backup/repo-facts.js';
import { reshardForTests } from '../canonical-store/reshard-for-tests.js';
import { stage } from './stage.js';
import { approve } from './approve.js';
import { reject } from './reject.js';
import { bulkApprove } from './bulk-approve.js';
import { bulkReject } from './bulk-reject.js';
import { rebuild, resyncStagedWriteRows } from './rebuild.js';
import { flushBatchCommits } from './flush-batch-commits.js';
import { archiveDecidedStagingFiles } from './archive.js';
import { decidedFromHistory, encodeTrailerJson, parseDecisionTrailers, readDecidedStagedWrite } from './history.js';
import { StagedWriteDecidedError, loadStagingFile } from './load-staging-file.js';
import { buildStagingBody, serializeStagingFile } from './serialize.js';
import type { StagedWriteFrontmatter } from './types.js';

/** Story 26.9 — decided proposals leave staging/; history keeps them. */

const ID = { name: 'Test User', email: 'test@example.com' };
const AGENT = { kind: 'agent' as const, model: 'claude-sonnet-4-7', version: '2026-04-30', prompt_template_id: 'research-v1' };
const T0 = '2026-05-11T10:00:00.000Z';
const T1 = '2026-05-11T11:00:00.000Z';
const noop = (): void => undefined;

let validator: SchemaValidator;
beforeAll(async () => {
  validator = new SchemaValidator();
  await validator.init();
});

let root: string;
let idx: IndexDatabase;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ancestry-26-9-'));
  await initializeDataRepo(root);
  await gitInit(root);
  await writeFile(path.join(root, 'README.md'), 'repo\n');
  await git(root, ['add', 'README.md']);
  await git(root, ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`, 'commit', '-qm', 'init']);
  idx = await IndexDatabase.openInMemory();
});
afterEach(async () => {
  idx.close();
  await rm(root, { recursive: true, force: true });
});

async function propose(batch: string, payload: Record<string, unknown> = { note: 'x' }, flushStrategy: 'immediate' | 'batched' = 'immediate'): Promise<{ id: string; rel: string }> {
  const id = newRequestId();
  const r = await stage({
    dataRepoRoot: root,
    index: idx,
    validator,
    identity: ID,
    now: () => T0,
    flushStrategy,
    args: { requestId: id, batchId: batch, proposedBy: AGENT, targetEntity: null, operation: 'create_evidence', payload },
  });
  expect(r.ok).toBe(true);
  return { id, rel: `staging/${batch}/${id}.md` };
}

const approveOne = (id: string, extra: { editPayload?: unknown; reasoning?: string } = {}) =>
  approve({
    dataRepoRoot: root,
    index: idx,
    validator,
    identity: ID,
    now: () => T1,
    args: {
      stagedRequestId: id,
      approvalRequestId: newRequestId(),
      humanReasoning: extra.reasoning ?? 'looks right',
      applyFn: noop,
      ...(extra.editPayload !== undefined ? { editPayload: extra.editPayload } : {}),
    },
  });
const rejectOne = (id: string, reasoning = 'not supported') =>
  reject({ dataRepoRoot: root, index: idx, validator, identity: ID, now: () => T1, args: { stagedRequestId: id, rejectionRequestId: newRequestId(), humanReasoning: reasoning } });

const snapshot = (db: IndexDatabase) => db.db.prepare('SELECT * FROM staged_writes ORDER BY request_id').all();

async function rebuildFresh(): Promise<{ rows: unknown[]; result: Awaited<ReturnType<typeof rebuild>> }> {
  const fresh = await IndexDatabase.openInMemory();
  try {
    const result = await rebuild(fresh, root);
    return { rows: snapshot(fresh), result };
  } finally {
    fresh.close();
  }
}

describe('decision trailers (AC3)', () => {
  it('a commit message carries single-line trailers above the reasoning; a multi-line value is refused', () => {
    const msg = formatCommitMessage({
      operation: 'approved',
      summary: 's',
      requestId: newRequestId(),
      provenance: { kind: 'human' },
      reasoning: 'r',
      trailers: [['staged_decision', 'approve']],
    });
    expect(msg.indexOf('staged_decision: approve')).toBeLessThan(msg.indexOf('reasoning: |'));
    expect(() => formatCommitMessage({ operation: 'x', summary: 's', requestId: newRequestId(), provenance: { kind: 'human' }, trailers: [['k', 'a\nb']] })).toThrow(/single line/);
    expect(() => formatCommitMessage({ operation: 'x', summary: 's', requestId: newRequestId(), provenance: { kind: 'human' }, trailers: [['Bad-Key', 'v']] })).toThrow(/key/);
  });

  it('reasoning text cannot forge a decision', async () => {
    const { id } = await propose('b-forge');
    const r = await approveOne(id, { reasoning: 'fine\nstaged_decision: reject\nstaged_request_id: 01ARZ3NDEKTSV4RRFFQ69G5FAV' });
    expect(r.ok).toBe(true);
    const msg = await git(root, ['log', '-1', '--format=%B']);
    const parsed = parseDecisionTrailers(msg);
    expect([...parsed.keys()]).toEqual([id]);
    expect(parsed.get(id)?.decision).toBe('approve');
    expect(parsed.get(id)?.reasoning).toBe('fine\nstaged_decision: reject\nstaged_request_id: 01ARZ3NDEKTSV4RRFFQ69G5FAV');
  });

  it('a bulk reasoning cannot forge the decided ids or the decision', async () => {
    const a = await propose('b-bforge');
    const r = await bulkReject({
      dataRepoRoot: root,
      index: idx,
      validator,
      identity: ID,
      args: { stagedRequestIds: [a.id], humanReasoning: 'x\nstaged_request_ids: 01ARZ3NDEKTSV4RRFFQ69G5FAV\nstaged_decision: approve', bulkRequestId: newRequestId() },
    });
    expect(r.succeeded).toBe(1);
    const parsed = parseDecisionTrailers(await git(root, ['log', '-1', '--format=%B']));
    expect([...parsed.keys()]).toEqual([a.id]);
    expect(parsed.get(a.id)?.decision).toBe('reject');
  });

  it('edited payloads survive any characters (control characters, DEL, newlines)', () => {
    const payload = { s: 'a\nb\x7Fc d"e' };
    const msg = `approved(x): y\n\nrequest_id: R\nstaged_decision: approve\nstaged_request_id: A\nedited_payload: ${encodeTrailerJson(payload)}\n`;
    expect(parseDecisionTrailers(msg).get('A')?.editedPayload).toEqual(payload);
  });
});

describe('a decision removes the staged file (AC1, AC2)', () => {
  it('approve and reject delete the file in the decision commit; the row keeps its path; the batch folder goes', async () => {
    const a = await propose('b-one');
    const r = await approveOne(a.id);
    expect(r.ok).toBe(true);
    expect(existsSync(path.join(root, a.rel))).toBe(false);
    expect(existsSync(path.join(root, 'staging/b-one'))).toBe(false);
    expect(await git(root, ['show', '--name-status', '--format=', 'HEAD'])).toContain(`D\t${a.rel}`);
    expect(getStagedWriteRow(idx, a.id)).toMatchObject({ status: 'approved', file_path: a.rel });
  });

  it('a failed decision leaves the file and the row as they were', async () => {
    const a = await propose('b-fail');
    const r = await approve({
      dataRepoRoot: root,
      index: idx,
      validator,
      identity: ID,
      args: { stagedRequestId: a.id, approvalRequestId: newRequestId(), humanReasoning: 'x', applyFn: () => { throw new Error('boom'); } },
    }).catch((e: Error) => ({ ok: false, errors: [{ path: '/', message: e.message }] }));
    expect(r.ok).toBe(false);
    expect(existsSync(path.join(root, a.rel))).toBe(true);
    expect(getStagedWriteRow(idx, a.id)?.status).toBe('proposed');
  });

  it('a proposal not committed yet (batched) is committed before its decision, so a rebuild finds it', async () => {
    const a = await propose('b-batched', { note: 'y' }, 'batched');
    expect(await git(root, ['status', '--porcelain', '--', a.rel])).toMatch(/^\?\?/);
    expect((await approveOne(a.id)).ok).toBe(true);
    expect(await git(root, ['log', '-2', '--format=%s'])).toMatch(/stage\(pre-decision\): 1 proposal committed before decision/);
    const { rows } = await rebuildFresh();
    expect(rows).toEqual(snapshot(idx));
  });

  it('a batch flush skips proposals that were already committed and decided', async () => {
    const buffer = new BatchCommitBuffer();
    const a = await propose('b-flush', { note: '1' }, 'batched');
    const b = await propose('b-flush', { note: '2' }, 'batched');
    buffer.appendPending('b-flush', { relPath: a.rel, requestId: a.id, operation: 'create_evidence' });
    buffer.appendPending('b-flush', { relPath: b.rel, requestId: b.id, operation: 'create_evidence' });
    expect((await approveOne(a.id)).ok).toBe(true);
    const info = await flushBatchCommits({ dataRepoRoot: root, buffer, identity: ID }, 'b-flush');
    expect(info?.request_ids).toEqual([b.id]);
    expect(await git(root, ['log', '-1', '--format=%B'])).not.toContain(a.id);
    expect(buffer.pendingFor('b-flush')).toHaveLength(0);
  });
});

describe('terminal checks come from the index row (AC6)', () => {
  it('a decided write: load throws StagedWriteDecidedError; approve/reject answer "already …; terminal"', async () => {
    const a = await propose('b-term');
    expect((await rejectOne(a.id)).ok).toBe(true);
    await expect(loadStagingFile(idx, root, a.id)).rejects.toBeInstanceOf(StagedWriteDecidedError);
    const again = await approveOne(a.id);
    expect(again.ok).toBe(false);
    expect(again.errors?.[0]).toEqual({ path: '/status', message: 'staging row is already rejected; terminal' });
    const again2 = await rejectOne(a.id);
    expect(again2.errors?.[0]?.path).toBe('/status');
  });

  it('resync keeps a decided row whose file is gone; drops an open row whose file is gone', async () => {
    const a = await propose('b-resync');
    const b = await propose('b-resync');
    expect((await approveOne(a.id)).ok).toBe(true);
    await unlink(path.join(root, b.rel));
    await resyncStagedWriteRows(idx, root, [a.rel, b.rel]);
    expect(getStagedWriteRow(idx, a.id)?.status).toBe('approved');
    expect(getStagedWriteRow(idx, b.id)).toBeUndefined();
  });
});

describe('rebuild from history (AC4, AC5)', () => {
  async function fixture(): Promise<void> {
    const plain = await propose('b-a', { surety: 'low', statement: 'one' });
    const edited = await propose('b-a', { surety: 'low', statement: 'two' });
    const rejected = await propose('b-a');
    const bulk1 = await propose('b-bulk');
    const bulk2 = await propose('b-bulk');
    const bulkRej = await propose('b-bulk-r');
    const batched = await propose('b-late', { note: 'z' }, 'batched');
    await propose('b-open', { surety: 'medium' });
    expect((await approveOne(plain.id)).ok).toBe(true);
    expect((await approveOne(edited.id, { editPayload: { surety: 'high', statement: 'two (edited)' } })).ok).toBe(true);
    expect((await rejectOne(rejected.id)).ok).toBe(true);
    const ba = await bulkApprove({
      dataRepoRoot: root,
      index: idx,
      validator,
      identity: ID,
      now: () => T1,
      applyFnFactory: () => noop,
      args: { stagedRequestIds: [bulk1.id, bulk2.id], humanReasoning: 'batch ok', bulkRequestId: newRequestId() },
    });
    expect(ba.succeeded).toBe(2);
    const br = await bulkReject({
      dataRepoRoot: root,
      index: idx,
      validator,
      identity: ID,
      now: () => T1,
      args: { stagedRequestIds: [bulkRej.id], humanReasoning: 'dupes', bulkRequestId: newRequestId() },
    });
    expect(br.succeeded).toBe(1);
    expect((await approveOne(batched.id)).ok).toBe(true);
  }

  it('REQUIRED (spec §7): delete the index, rebuild, identical rows — open and decided', async () => {
    await fixture();
    const before = snapshot(idx);
    expect(before).toHaveLength(8);
    expect(before.filter((r) => (r as { status: string }).status === 'proposed')).toHaveLength(1);
    expect(before.find((r) => (r as { surety: string | null }).surety === 'high')).toBeDefined(); // the edit's surety
    const { rows, result } = await rebuildFresh();
    expect(rows).toEqual(before);
    expect(result.fromHistory).toBe(7);
    expect(result.historySkipped).toEqual([]);
    expect(await readdir(path.join(root, 'staging'))).toEqual(['b-open']);
  });

  it('the same in the bucketed layout (26.6)', async () => {
    await reshardForTests(root);
    await fixture();
    const before = snapshot(idx);
    expect((await rebuildFresh()).rows).toEqual(before);
  });

  it('decided content is read back exactly: edited payload, reasoning, decided_at', async () => {
    const a = await propose('b-read', { surety: 'low', statement: 's' });
    expect((await approveOne(a.id, { editPayload: { surety: 'high', statement: 's2' }, reasoning: 'checked\ntwice' })).ok).toBe(true);
    const d = await readDecidedStagedWrite(root, a.rel);
    expect(d?.frontmatter).toMatchObject({
      status: 'approved',
      human_decision: 'approve',
      human_reasoning: 'checked\ntwice',
      updated: T1,
      updated_by: { kind: 'human' },
      payload: { surety: 'high', statement: 's2' },
    });
    expect(await readDecidedStagedWrite(root, 'staging/b-read/01ARZ3NDEKTSV4RRFFQ69G5FAV.md')).toBeNull();
    expect(await readDecidedStagedWrite(root, '../etc/passwd')).toBeNull();
  });

  it('a reverted decision reopens the proposal (disk wins); deciding again — the newest deletion wins', async () => {
    const a = await propose('b-rev');
    expect((await approveOne(a.id)).ok).toBe(true);
    await git(root, ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`, 'revert', '--no-edit', 'HEAD']);
    let { rows } = await rebuildFresh();
    expect(rows).toEqual([expect.objectContaining({ request_id: a.id, status: 'proposed' })]);
    await resyncStagedWriteRows(idx, root, [a.rel]);
    expect(getStagedWriteRow(idx, a.id)?.status).toBe('proposed');
    expect((await rejectOne(a.id)).ok).toBe(true);
    ({ rows } = await rebuildFresh());
    expect(rows).toEqual([expect.objectContaining({ request_id: a.id, status: 'rejected' })]);
  });

  it('a deletion with no recorded decision is skipped, never a row', async () => {
    const a = await propose('b-rm');
    await git(root, ['rm', '-q', a.rel]);
    await git(root, ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`, 'commit', '-qm', 'manual cleanup']);
    const { rows, result } = await rebuildFresh();
    expect(rows).toEqual([]);
    expect(result.historySkipped).toEqual([{ path: a.rel, message: 'deleted without a recorded decision' }]);
  });

  it('no commits: no history; not a git repo: throws', async () => {
    const empty = await mkdtemp(path.join(tmpdir(), 'ancestry-26-9-empty-'));
    try {
      await expect(decidedFromHistory(empty)).rejects.toThrow(/git/);
      await gitInit(empty);
      expect(await decidedFromHistory(empty)).toEqual({ decided: [], skipped: [] });
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('one-time archive (AC8)', () => {
  async function legacyDecided(batch: string, status: 'approved' | 'rejected'): Promise<string> {
    // A file decided before 26.9: still in staging/ with its decision inside.
    const id = newRequestId();
    const fm: StagedWriteFrontmatter = {
      request_id: id,
      batch_id: batch,
      status,
      proposed_by: AGENT,
      proposed_at: T0,
      target_entity: null,
      operation: 'create_evidence',
      payload: { surety: 'low' },
      human_decision: status === 'approved' ? 'approve' : 'reject',
      human_reasoning: 'old decision',
      updated: T1,
      updated_by: { kind: 'human' },
    };
    const rel = `staging/${batch}/${id}.md`;
    await import('node:fs/promises').then((fs) => fs.mkdir(path.join(root, 'staging', batch), { recursive: true }));
    await writeFile(path.join(root, rel), serializeStagingFile(fm, buildStagingBody()), 'utf8');
    return rel;
  }
  async function commitAll(msg: string): Promise<void> {
    await git(root, ['add', '-A']);
    await git(root, ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`, 'commit', '-qm', msg]);
  }

  it('moves every decided file to history in one commit; rows identical after a rebuild; staging_count = open rows', async () => {
    await legacyDecided('old-1', 'approved');
    await legacyDecided('old-1', 'rejected');
    await legacyDecided('old-2', 'approved');
    await commitAll('legacy');
    const open = await propose('b-open');
    await rebuild(idx, root);
    const before = snapshot(idx);
    expect(before).toHaveLength(4);

    const dry = await archiveDecidedStagingFiles({ dataRepoRoot: root, dryRun: true });
    expect(dry).toEqual({ archived: 3, kept_open: 1, skipped: [] });
    expect((await readdir(path.join(root, 'staging'))).sort()).toEqual(['b-open', 'old-1', 'old-2']);

    const head = await git(root, ['rev-parse', 'HEAD']);
    const res = await archiveDecidedStagingFiles({ dataRepoRoot: root, identity: ID });
    expect(res.archived).toBe(3);
    expect(await git(root, ['rev-list', '--count', `${head}..HEAD`])).toBe('1');
    expect(await git(root, ['log', '-1', '--format=%s'])).toBe('archive(staging): 3 decided proposals moved to history');
    expect(await readdir(path.join(root, 'staging'))).toEqual(['b-open']);
    expect(snapshot(idx)).toEqual(before); // rows untouched
    expect((await rebuildFresh()).rows).toEqual(before);
    expect((await countAtRev(root, 'HEAD')).staging_count).toBe(1);
    expect(getStagedWriteRow(idx, open.id)?.status).toBe('proposed');
  });

  it('refuses a dirty staging/; keeps an unparseable file', async () => {
    await legacyDecided('old-3', 'approved');
    await mkdirP('staging/bad');
    await writeFile(path.join(root, 'staging/bad/01ARZ3NDEKTSV4RRFFQ69G5FAV.md'), '---\n: [\n---\n');
    await propose('b-uncommitted', { note: 'q' }, 'batched');
    await expect(archiveDecidedStagingFiles({ dataRepoRoot: root })).rejects.toThrow(/uncommitted/);
    await commitAll('all');
    const res = await archiveDecidedStagingFiles({ dataRepoRoot: root, identity: ID });
    expect(res.archived).toBe(1);
    expect(res.kept_open).toBe(1);
    expect(res.skipped.map((s) => s.path)).toEqual(['staging/bad/01ARZ3NDEKTSV4RRFFQ69G5FAV.md']);
    expect(existsSync(path.join(root, 'staging/bad/01ARZ3NDEKTSV4RRFFQ69G5FAV.md'))).toBe(true);
  });

  async function mkdirP(rel: string): Promise<void> {
    await import('node:fs/promises').then((fs) => fs.mkdir(path.join(root, rel), { recursive: true }));
  }
});

describe('backup export → import (26.8) keeps decided rows', () => {
  it('a restored repo rebuilds open and decided rows from its history', async () => {
    const { exportArchive, importArchive } = await import('../backup/index.js');
    const a = await propose('b-exp');
    await propose('b-exp');
    const c = await propose('b-exp-r');
    expect((await approveOne(a.id)).ok).toBe(true);
    expect((await rejectOne(c.id)).ok).toBe(true);
    const out = path.join(root, '..', `${path.basename(root)}-export`);
    const target = path.join(root, '..', `${path.basename(root)}-restored`);
    try {
      const { manifest } = await exportArchive({ repoRoot: root, outDir: out });
      expect(manifest.staging_count).toBe(1); // open files at HEAD
      const report = await importArchive({ exportDir: out, targetDir: target });
      expect(report.ok).toBe(true);
      expect(report.index.staging_rows).toBe(3); // open + decided from history
      expect(report.index.staging_skipped).toBe(0);
    } finally {
      await rm(out, { recursive: true, force: true });
      await rm(target, { recursive: true, force: true });
    }
  });
});
