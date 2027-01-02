/**
 * Story 35.17 (I-13): the app's own commits move index-head (compare-and-set
 * on the parent), sync then has nothing to re-index, and the live index equals
 * what a re-index or a full rebuild of the same files gives. Real git in temp
 * repos, invented names only.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { diffIndexDumps, dumpIndexTables } from '../index-db/table-dump.js';
import { SchemaValidator } from '../schema-validation/validator.js';
import { initializeDataRepo, newFrontmatterBase, writeEntityFile } from '../canonical-store/write.js';
import { newPersonId, newRequestId } from '../ids/index.js';
import { withTransaction } from '../transaction/with-transaction.js';
import { registerBranchRoot, unregisterBranchRoot } from '../config/branch-roots.js';
import { stage } from '../staging/stage.js';
import { approve } from '../staging/approve.js';
import { reject } from '../staging/reject.js';
import { bulkApprove } from '../staging/bulk-approve.js';
import { bulkReject } from '../staging/bulk-reject.js';
import { BatchCommitBuffer } from '../staging/batch-commit-buffer.js';
import { flushBatchCommits } from '../staging/flush-batch-commits.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { git } from './exec.js';
import { advanceIndexHead, readIndexHead, trackIndexHead, untrackIndexHead, writeIndexHead } from './index-head.js';
import { catchUpIndex, changedPaths, refreshIndexForPaths, syncWithRemote } from './sync.js';

const ID = { name: 'Test', email: 'test@example.invalid' };
const AGENT = { kind: 'agent' as const, model: 'test-model', version: '1', prompt_template_id: 'test-v1' };
const NOW = '2026-05-01T00:00:00.000Z';
const GITC = ['-c', `user.name=${ID.name}`, '-c', `user.email=${ID.email}`];

function person(id: string, name: string, body = 'An invented person.\n') {
  return { frontmatter: { ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), display_name: name }, body } as never;
}

const head = async (root: string) => (await git(root, ['rev-parse', 'HEAD'])).trim();
const dump = (index: IndexDatabase) => dumpIndexTables(index, { skip: ['index_meta'] });

describe('index-head follows the app’s own commits (35.17)', () => {
  let validator: SchemaValidator;
  let root: string;
  let index: IndexDatabase;
  const extra: string[] = [];

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-index-head-'));
    await initializeDataRepo(root);
    await git(root, ['init', '-q', '-b', 'main']);
    for (const n of ['Reppot, Otto', 'Reppot, Anna']) {
      const id = newPersonId();
      await writeEntityFile(root, 'person', id, person(id, n));
    }
    await git(root, ['add', '-A']);
    await git(root, [...GITC, 'commit', '-q', '-m', 'start']);
    index = await IndexDatabase.openInMemory();
    await rebuildIndex(index, root);
    await writeIndexHead(root, await head(root));
  });

  afterEach(async () => {
    untrackIndexHead(root);
    index.close();
    await rm(root, { recursive: true, force: true });
    for (const d of extra.splice(0)) await rm(d, { recursive: true, force: true });
  });

  const write = (r = root, idx = index, name = 'Reppot, Karl', body?: string) =>
    withTransaction(
      { dataRepoRoot: r, index: idx, validator, identity: ID, meta: { operation: 'create_person', summary: 'test', requestId: newRequestId(), provenance: { kind: 'human' } } },
      (tx) => tx.writeEntity('person', person(newPersonId(), name, body)),
    );

  it('moves with each app commit once the checkout is caught up', async () => {
    await catchUpIndex(index, root);
    expect((await write()).ok).toBe(true);
    expect(await readIndexHead(root)).toBe(await head(root));
    expect((await write()).ok).toBe(true);
    expect(await readIndexHead(root)).toBe(await head(root));
  });

  it('stays where it was for a checkout this process does not track (scripts, tests)', async () => {
    const before = await readIndexHead(root);
    expect((await write()).ok).toBe(true);
    expect(await readIndexHead(root)).toBe(before);
  });

  it('stays behind after a commit made by hand; the next catch-up re-indexes from there', async () => {
    await catchUpIndex(index, root);
    const recorded = await readIndexHead(root);
    const id = newPersonId();
    await writeEntityFile(root, 'person', id, person(id, 'Reppot, By Hand'));
    await git(root, ['add', '-A']);
    await git(root, [...GITC, 'commit', '-q', '-m', 'by hand']);
    expect((await write()).ok).toBe(true);
    expect(await readIndexHead(root)).toBe(recorded); // parent is the hand commit, not index-head
    expect(index.db.prepare('SELECT 1 FROM entities WHERE id = ?').get(id)).toBeUndefined();
    await catchUpIndex(index, root);
    expect(await readIndexHead(root)).toBe(await head(root));
    expect(index.db.prepare('SELECT 1 FROM entities WHERE id = ?').get(id)).toBeDefined();
  });

  it('never moves for another index, a merge commit or a bad sha', async () => {
    trackIndexHead(root, index);
    const other = await IndexDatabase.openInMemory();
    try {
      const h = await head(root);
      const recorded = await readIndexHead(root);
      expect(await advanceIndexHead(root, { sha: 'f'.repeat(40), parents: [recorded!] }, other)).toBe(false);
      expect(await advanceIndexHead(root, { sha: 'f'.repeat(40), parents: [recorded!, h] }, index)).toBe(false);
      expect(await advanceIndexHead(root, { sha: 'not-a-sha', parents: [recorded!] }, index)).toBe(false);
      expect(await readIndexHead(root)).toBe(recorded);
    } finally {
      other.close();
    }
  });

  it('a failure to write index-head never fails the write', async () => {
    const folder = path.join(root, '..', `${path.basename(root)}-state-file`);
    extra.push(folder);
    await writeFile(folder, 'a file where a folder should be');
    trackIndexHead(root, index, { stateFolder: folder });
    expect((await write()).ok).toBe(true);
  });

  it('a branch worktree moves its own index-head, never main’s', async () => {
    await catchUpIndex(index, root);
    const mainRecorded = await readIndexHead(root);
    // A branch opened at main's HEAD: its first commit's parent equals main's index-head.
    const tree = path.join(root, '..', `${path.basename(root)}-wt`);
    const folder = path.join(root, '..', `${path.basename(root)}-wt-state`);
    extra.push(tree, folder);
    await git(root, ['worktree', 'add', '-q', '-b', 'topic', tree, 'main']);
    const branchIndex = await IndexDatabase.openInMemory();
    try {
      await rebuildIndex(branchIndex, tree);
      await mkdir(folder, { recursive: true });
      await writeIndexHead(tree, await head(tree), { stateFolder: folder });
      await catchUpIndex(branchIndex, tree, { stateFolder: folder });
      registerBranchRoot(tree, root, 'topic'); // stateDir(tree) now names MAIN's folder
      expect((await write(tree, branchIndex)).ok).toBe(true);
      expect(await readIndexHead(tree, { stateFolder: folder })).toBe(await head(tree));
      expect(await readIndexHead(root)).toBe(mainRecorded);
    } finally {
      unregisterBranchRoot(tree);
      untrackIndexHead(tree);
      branchIndex.close();
      await git(root, ['worktree', 'remove', '--force', tree]).catch(() => '');
    }
  });

  it('sync does not re-index the app’s own commits (and still pushes them)', async () => {
    const remote = await mkdtemp(path.join(tmpdir(), 'ancestry-index-head-remote-'));
    extra.push(remote);
    await git(remote, ['init', '-q', '--bare', '-b', 'main']);
    await git(root, ['remote', 'add', 'origin', remote]);
    await catchUpIndex(index, root);
    const r = await write(root, index, 'Reppot, Greta');
    expect(r.ok).toBe(true);
    // Sabotage the live row: a re-index of the app's commit would bring it back.
    const id = (index.db.prepare("SELECT id FROM entities WHERE display_name = 'Reppot, Greta'").get() as { id: string }).id;
    index.db.prepare('UPDATE entities SET display_name = ? WHERE id = ?').run('marker', id);
    const result = await syncWithRemote({ dataRepoRoot: root, index, identity: ID, refs: false });
    expect(result.outcome).toBe('pushed');
    expect((index.db.prepare('SELECT display_name AS n FROM entities WHERE id = ?').get(id) as { n: string }).n).toBe('marker');
    expect((await git(remote, ['rev-parse', 'main'])).trim()).toBe(await head(root));
  });

  it('the live index equals a re-index and a full rebuild after every kind of app write', async () => {
    await catchUpIndex(index, root);
    const start = (await readIndexHead(root))!;
    // Edits, one with an empty body (reads back as a newline).
    expect((await write(root, index, 'Reppot, Empty Body', '')).ok).toBe(true);
    expect((await write(root, index, 'Reppot, Lukas')).ok).toBe(true);
    const propose = async (name: string, batch = 'b-one', flush?: 'batched') => {
      const requestId = newRequestId();
      const p = newPersonId();
      const s = await stage({
        dataRepoRoot: root,
        index,
        validator,
        identity: ID,
        now: () => NOW,
        ...(flush ? { flushStrategy: flush } : {}),
        args: { requestId, batchId: batch, proposedBy: AGENT, targetEntity: p, operation: 'create_person', payload: { id: p, display_name: name } },
      });
      expect(s.ok).toBe(true);
      return { requestId, relPath: s.data!.filePath };
    };
    const applyFn = (tx: Parameters<Parameters<typeof withTransaction>[1]>[0], payload: unknown) => {
      const q = payload as { id: string; display_name: string };
      tx.writeEntity('person', person(q.id, q.display_name, ''));
    };
    const a = await propose('Reppot, Elise');
    const b = await propose('Reppot, Hermann');
    expect((await approve({ dataRepoRoot: root, index, validator, identity: ID, now: () => NOW, args: { stagedRequestId: a.requestId, approvalRequestId: newRequestId(), humanReasoning: 'matches', applyFn } })).ok).toBe(true);
    expect((await reject({ dataRepoRoot: root, index, validator, identity: ID, now: () => NOW, args: { stagedRequestId: b.requestId, rejectionRequestId: newRequestId(), humanReasoning: 'no' } } as never)).ok).toBe(true);
    // Batched proposals, flushed as one chunk commit.
    const buffer = new BatchCommitBuffer({ chunkSize: 10 });
    const batched = [await propose('Reppot, Ingrid', 'b-two', 'batched'), await propose('Reppot, Klaus', 'b-two', 'batched'), await propose('Reppot, Greta', 'b-two', 'batched')];
    for (const x of batched) buffer.appendPending('b-two', { relPath: x.relPath, requestId: x.requestId, operation: 'create_person' });
    await flushBatchCommits({ dataRepoRoot: root, buffer, identity: ID }, 'b-two');
    // Bulk decisions.
    const more = [await propose('Reppot, Wilhelm', 'b-three'), await propose('Reppot, Johanna', 'b-three'), await propose('Reppot, Friedrich', 'b-three')];
    const approved = await bulkApprove({ dataRepoRoot: root, index, validator, identity: ID, now: () => NOW, args: { stagedRequestIds: [batched[0]!.requestId, more[0]!.requestId], humanReasoning: 'bulk yes', bulkRequestId: newRequestId() }, applyFnFactory: () => applyFn } as never);
    expect(approved.succeeded).toBe(2);
    const rejected = await bulkReject({ dataRepoRoot: root, index, validator, identity: ID, now: () => NOW, args: { stagedRequestIds: [batched[1]!.requestId, more[1]!.requestId], humanReasoning: 'bulk no', bulkRequestId: newRequestId() } } as never);
    expect(rejected.succeeded).toBe(2);

    // Every one of those commits moved index-head.
    expect(await readIndexHead(root)).toBe(await head(root));
    const live = dump(index);
    // What sync used to do: re-index start..HEAD.
    const paths = await changedPaths(root, start, await head(root));
    await refreshIndexForPaths(index, root, paths, { from: start, to: await head(root) });
    expect(diffIndexDumps(live, dump(index))).toEqual([]);
    // A full rebuild from the files and history.
    await rebuildIndex(index, root);
    await rebuildStaging(index, root);
    expect(diffIndexDumps(live, dump(index))).toEqual([]);
  });
});
