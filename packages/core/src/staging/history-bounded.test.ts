import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase, SchemaValidator, git, gitInit, initializeDataRepo, newRequestId } from '../index.js';
import { stage } from './stage.js';
import { approve } from './approve.js';
import { bulkReject } from './bulk-reject.js';
import { rebuild, refreshStagedWritesForRange } from './rebuild.js';
import { decidedFromHistory } from './history.js';
import { buildStagingBody, serializeStagingFile } from './serialize.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import matter from 'gray-matter';
import type { StagedWriteFrontmatter } from './types.js';

/**
 * 2026-12-30 OOM: a full staging rebuild held every decided proposal in
 * history at once (~39k on the owner's archive) and took a 1 GiB container
 * over its limit; every startup catch-up that touched staging/ did one.
 * These tests pin the bounded walk and the incremental range refresh.
 */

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
  root = await mkdtemp(path.join(tmpdir(), 'ancestry-staging-bounded-'));
  await initializeDataRepo(root);
  await gitInit(root);
  await writeFile(path.join(root, 'README.md'), 'repo\n');
  await git(root, ['add', 'README.md']);
  await commit('init');
  idx = await IndexDatabase.openInMemory();
});
afterEach(async () => {
  idx.close();
  await rm(root, { recursive: true, force: true });
});

const commit = (msg: string) => git(root, ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`, 'commit', '-qm', msg]);
const head = async () => (await git(root, ['rev-parse', 'HEAD'])).trim();
const snapshot = (db: IndexDatabase) => db.db.prepare('SELECT * FROM staged_writes ORDER BY request_id').all();

async function rebuildFresh(): Promise<unknown[]> {
  const fresh = await IndexDatabase.openInMemory();
  try {
    await rebuild(fresh, root);
    return snapshot(fresh);
  } finally {
    fresh.close();
  }
}

/** Open proposals written straight to disk (fast; no index, no commit). */
async function writeOpen(batch: string, n: number, payload: Record<string, unknown> = { note: 'x' }): Promise<string[]> {
  await mkdir(path.join(root, 'staging', batch), { recursive: true });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = newRequestId();
    const fm: StagedWriteFrontmatter = {
      request_id: id,
      batch_id: batch,
      status: 'proposed',
      proposed_by: AGENT,
      proposed_at: T0,
      target_entity: null,
      operation: 'create_evidence',
      payload,
    };
    await writeFile(path.join(root, 'staging', batch, `${id}.md`), serializeStagingFile(fm, buildStagingBody()), 'utf8');
    ids.push(id);
  }
  return ids;
}

/** Delete the files in one commit carrying bulk decision trailers (as bulk approve/reject write them). */
async function decideInBulk(batch: string, ids: string[], decision: 'approve' | 'reject'): Promise<void> {
  // `git rm` takes paths in slices so the argument list stays small.
  for (let i = 0; i < ids.length; i += 500) {
    await git(root, ['rm', '-q', '--', ...ids.slice(i, i + 500).map((id) => `staging/${batch}/${id}.md`)]);
  }
  await commit([`${decision}(bulk): ${ids.length}`, '', `staged_decision: ${decision}`, 'reasoning: ok', `staged_request_ids: ${ids.join(', ')}`].join('\n'));
}

async function propose(batch: string, payload: Record<string, unknown> = { note: 'x' }): Promise<{ id: string; rel: string }> {
  const id = newRequestId();
  const r = await stage({
    dataRepoRoot: root,
    index: idx,
    validator,
    identity: ID,
    now: () => T0,
    flushStrategy: 'immediate',
    args: { requestId: id, batchId: batch, proposedBy: AGENT, targetEntity: null, operation: 'create_evidence', payload },
  });
  expect(r.ok).toBe(true);
  return { id, rel: `staging/${batch}/${id}.md` };
}
const approveOne = (id: string) =>
  approve({
    dataRepoRoot: root,
    index: idx,
    validator,
    identity: ID,
    now: () => T1,
    args: { stagedRequestId: id, approvalRequestId: newRequestId(), humanReasoning: 'looks right', applyFn: noop },
  });

describe('bounded history walk', () => {
  it('a walk in small chunks gives exactly the decided proposals of a walk in one chunk', async () => {
    const a = await writeOpen('b-1', 7);
    const b = await writeOpen('b-2', 6);
    await git(root, ['add', '-A']);
    await commit('propose');
    await decideInBulk('b-1', a.slice(0, 5), 'approve');
    await decideInBulk('b-2', b, 'reject');
    await decideInBulk('b-1', a.slice(5), 'approve');
    const whole = await decidedFromHistory(root);
    const chunked = await decidedFromHistory(root, { chunkSize: 2 });
    const key = (r: Awaited<ReturnType<typeof decidedFromHistory>>) =>
      r.decided.map((d) => `${d.path} ${d.frontmatter.status} ${d.commitSha}`).sort();
    expect(whole.decided).toHaveLength(13);
    expect(key(chunked)).toEqual(key(whole));
    expect(chunked.skipped).toEqual(whole.skipped);
  });

  it('a range walk reads only the deletions made in that range', async () => {
    const a = await writeOpen('b-r', 4);
    await git(root, ['add', '-A']);
    await commit('propose');
    await decideInBulk('b-r', a.slice(0, 2), 'approve');
    const from = await head();
    await decideInBulk('b-r', a.slice(2), 'reject');
    const r = await decidedFromHistory(root, { range: { from, to: await head() } });
    expect(r.decided.map((d) => d.frontmatter.request_id).sort()).toEqual(a.slice(2).sort());
    expect(r.decided.every((d) => d.frontmatter.status === 'rejected')).toBe(true);
  });

  it('parsing never fills gray-matter\'s process-wide cache (it kept every file ever parsed)', async () => {
    matter.clearCache();
    const ids = await writeOpen('b-cache', 30);
    await git(root, ['add', '-A']);
    await commit('propose');
    await decideInBulk('b-cache', ids, 'approve');
    const r = await rebuildFresh();
    expect(r).toHaveLength(30);
    for (let i = 0; i < 20; i++) {
      parseFrontmatter(`---\nid: P-${String(i).padStart(26, '0')}\ntype: person\n---\nbody ${i}\n`);
    }
    expect(Object.keys(matter.cache)).toEqual([]);
  });
});

describe('refreshStagedWritesForRange', () => {
  it('gives the rows of a full rebuild, including proposals created and decided inside the range', async () => {
    const p1 = await propose('b-a');
    await propose('b-a'); // stays open throughout
    const p3 = await propose('b-pre');
    expect((await approveOne(p3.id)).ok).toBe(true);

    const from = await head();
    const stale = await IndexDatabase.openInMemory();
    try {
      await rebuild(stale, root);
      const staleBefore = snapshot(stale);

      expect((await approveOne(p1.id)).ok).toBe(true); // open before, decided in the range
      const p4 = await propose('b-in'); // created and decided in the range: invisible in the net diff
      expect((await approveOne(p4.id)).ok).toBe(true);
      const p5 = await propose('b-in-r');
      const br = await bulkReject({
        dataRepoRoot: root,
        index: idx,
        validator,
        identity: ID,
        now: () => T1,
        args: { stagedRequestIds: [p5.id], humanReasoning: 'dupes', bulkRequestId: newRequestId() },
      });
      expect(br.succeeded).toBe(1);
      await propose('b-open'); // open, created in the range
      const to = await head();

      const diff = (await git(root, ['diff', '--name-only', '--no-renames', '-z', from, to])).split('\0').filter(Boolean);
      expect(diff.some((p) => p.includes(p4.id))).toBe(false); // the blind spot this guards
      const r = await refreshStagedWritesForRange(stale, root, diff, { from, to });
      expect(r.skipped).toEqual([]);
      expect(snapshot(stale)).toEqual(await rebuildFresh());
      expect(snapshot(stale)).not.toEqual(staleBefore);
    } finally {
      stale.close();
    }
  });

  it('an empty range changes nothing', async () => {
    await propose('b-e');
    const h = await head();
    const before = snapshot(idx);
    const r = await refreshStagedWritesForRange(idx, root, [], { from: h, to: h });
    expect(r).toEqual({ upserted: 0, deleted: 0, skipped: [] });
    expect(snapshot(idx)).toEqual(before);
  });
});
