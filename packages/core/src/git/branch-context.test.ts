import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stateDir } from '../config/paths.js';
import { SchemaValidator } from '../schema-validation/validator.js';
import { newFrontmatterBase, newRequestId } from '../index.js';
import { onCommitted, type CommitInfo } from '../transaction/commit-listeners.js';
import { repoWriteLockWaiters, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { withTransaction } from '../transaction/with-transaction.js';
import { BranchPool, branchKey, refOf } from './branch-context.js';
import { createBranch } from './branches.js';
import { git } from './exec.js';
import { readIndexHead } from './sync.js';
import { commitTestPlace, indexedName, makeTestRepo, testPlaceId, type TestRepo } from './test-repo.js';

/** Story 29.4 AC1 — branches open beside main as worktrees with their own index. */
describe('BranchPool', () => {
  let repo: TestRepo;
  let pool: BranchPool;
  let t = 1_000_000;

  beforeEach(async () => {
    repo = await makeTestRepo();
    t = 1_000_000;
    pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index, maxOpen: 2, idleMs: 1000, now: () => t });
  });
  afterEach(async () => {
    pool.closeAll();
    await repo.cleanup();
  });

  it('opens a branch as a worktree with a seeded, caught-up index; main is untouched', async () => {
    await createBranch(repo.root, 'dev');
    // a commit made on the branch while it was closed (e.g. by hand)
    await git(repo.root, ['worktree', 'add', '--quiet', path.join(repo.root, '..', `wt-${branchKey('x')}`), 'dev']);
    const tmpTree = path.join(repo.root, '..', `wt-${branchKey('x')}`);
    await commitTestPlace(tmpTree, testPlaceId(2), 'Branchdorf');
    await git(repo.root, ['worktree', 'remove', tmpTree]);

    const ctx = await pool.open('dev');
    expect(ctx).toMatchObject({ name: 'dev', ref: 'refs/heads/dev', isMain: false, readOnly: false, mainRoot: repo.root });
    expect(ctx.root).toBe(path.join(stateDir(repo.root), 'worktrees', branchKey('refs/heads/dev'), 'tree'));
    expect(indexedName(ctx.index, testPlaceId(1))).toBe('Testburg');
    expect(indexedName(ctx.index, testPlaceId(2))).toBe('Branchdorf');
    expect(indexedName(repo.index, testPlaceId(2))).toBeNull();
    expect(await readIndexHead(ctx.root, { stateFolder: ctx.stateFolder })).toBe((await git(ctx.root, ['rev-parse', 'HEAD'])).trim());
    expect((await readFile(path.join(ctx.stateFolder, 'ref'), 'utf8')).trim()).toBe('refs/heads/dev');
    // main's checkout stays on main and clean (the state folder ignores itself)
    expect((await git(repo.root, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    expect((await git(repo.root, ['status', '--porcelain', '--untracked-files=all'])).trim()).toBe('');
  });

  it('seeds from main at main’s real HEAD, even when main’s index-head lags behind', async () => {
    await createBranch(repo.root, 'old'); // branch at the recorded head
    await repo.write(testPlaceId(1), 'Renamed on main'); // main moves; index-head not moved (as the app does)
    const ctx = await pool.open('old');
    expect(indexedName(ctx.index, testPlaceId(1))).toBe('Testburg');
    expect(indexedName(repo.index, testPlaceId(1))).toBe('Renamed on main');
  });

  it('a hand commit on main not yet indexed is caught up before the copy (Review 35.17)', async () => {
    await commitTestPlace(repo.root, testPlaceId(3), 'Handdorf'); // by hand: main's index and index-head lag
    expect(indexedName(repo.index, testPlaceId(3))).toBeNull();
    await createBranch(repo.root, 'fresh');
    const ctx = await pool.open('fresh');
    expect(indexedName(ctx.index, testPlaceId(3))).toBe('Handdorf');
    expect(indexedName(repo.index, testPlaceId(3))).toBe('Handdorf');
    expect(await readIndexHead(repo.root)).toBe(await repo.head());
  });

  it('drops main’s batches, replays and open-batch proposals from the copy', async () => {
    repo.index.db.prepare("INSERT INTO batches (batch_id, started_by_agent, started_at) VALUES ('B-open', 'a', 'x')").run();
    repo.index.db.prepare("INSERT INTO processed_requests (request_id, processed_at, result_json) VALUES ('R-1', 'x', '{}')").run();
    await createBranch(repo.root, 'dev');
    const ctx = await pool.open('dev');
    const count = (sql: string) => (ctx.index.db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM batches')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM processed_requests')).toBe(0);
  });

  it('shares one open between concurrent callers, and 404s an unknown branch', async () => {
    await createBranch(repo.root, 'dev');
    const [a, b] = await Promise.all([pool.open('dev'), pool.open('dev')]);
    expect(a).toBe(b);
    await expect(pool.open('nope')).rejects.toMatchObject({ status: 404, code: 'branch_not_found' });
    expect(await pool.open('main')).toBe(pool.main);
  });

  it('closes the least recently used idle branch at the limit; pinned ones refuse with 503', async () => {
    for (const n of ['a', 'b', 'c']) await createBranch(repo.root, n);
    await pool.open('a');
    t += 10;
    await pool.open('b');
    t += 10;
    await pool.open('c'); // closes a
    expect(pool.openNames().sort()).toEqual(['b', 'c']);
    expect(existsSync(path.join(pool.folderOf('refs/heads/a'), 'tree'))).toBe(false);
    expect(existsSync(path.join(pool.folderOf('refs/heads/a'), 'index.db'))).toBe(true); // index kept
    pool.pin('b', 'batch');
    pool.pin('c', 'batch');
    await expect(pool.open('a')).rejects.toMatchObject({ status: 503, code: 'branch_pool_full' });
    pool.unpin('c', 'batch');
    const again = await pool.open('a'); // reopens by catch-up
    expect(indexedName(again.index, testPlaceId(1))).toBe('Testburg');
  });

  it('never removes a worktree with uncommitted changes', async () => {
    await createBranch(repo.root, 'dev');
    const ctx = await pool.open('dev');
    await writeFile(path.join(ctx.root, 'people', 'scratch.md'), 'x');
    expect(await pool.close('dev')).toBe('dirty');
    expect(pool.isOpen('dev')).toBe(true);
    await expect(pool.forget('dev')).rejects.toMatchObject({ code: 'branch_dirty' });
    await rm(path.join(ctx.root, 'people', 'scratch.md'));
    await pool.forget('dev');
    expect(existsSync(pool.folderOf('refs/heads/dev'))).toBe(false);
  });

  it('closes idle, unpinned branches', async () => {
    await createBranch(repo.root, 'dev');
    await pool.open('dev');
    t += 500;
    expect(await pool.closeIdle()).toBe(0);
    t += 600;
    expect(await pool.closeIdle()).toBe(1);
    expect(pool.isOpen('dev')).toBe(false);
  });

  it('never closes a context a request holds; the least recently used free one goes instead, or 503', async () => {
    for (const n of ['a', 'b', 'c']) await createBranch(repo.root, n);
    const a = await pool.acquire('a');
    t += 10;
    await pool.open('b');
    t += 10;
    t += 5000; // both past idle
    expect(await pool.closeIdle()).toBe(1); // b closes, a is held
    expect(pool.openNames()).toEqual(['a']);
    expect(await pool.close('a')).toBe('busy');
    await pool.open('b');
    const b = await pool.acquire('b');
    await expect(pool.open('c')).rejects.toMatchObject({ status: 503, code: 'branch_pool_full' });
    // the held context still works after the failed open
    expect(indexedName(a.ctx.index, testPlaceId(1))).toBe('Testburg');
    a.release();
    a.release(); // idempotent
    await pool.open('c'); // a was free and least recently used
    expect(pool.openNames().sort()).toEqual(['b', 'c']);
    b.release();
  });

  it('parallel opens of different branches never exceed the limit', async () => {
    for (const n of ['a', 'b', 'c', 'd']) await createBranch(repo.root, n);
    const held = await Promise.all(['a', 'b'].map((n) => pool.acquire(n)));
    const results = await Promise.allSettled(['c', 'd'].map((n) => pool.open(n)));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    held.forEach((h) => h.release());
    const opened = await Promise.allSettled(['c', 'd'].map((n) => pool.open(n)));
    expect(opened.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(pool.openNames().length).toBeLessThanOrEqual(2);
  });

  it('forget refuses a branch with an open batch or a running request (409, nothing changed)', async () => {
    await createBranch(repo.root, 'dev');
    await pool.open('dev');
    pool.pin('dev', 'batch:B1');
    await expect(pool.forget('dev')).rejects.toMatchObject({ status: 409, code: 'branch_busy' });
    pool.unpin('dev', 'batch:B1');
    const lease = await pool.acquire('dev');
    await expect(pool.forget('dev')).rejects.toMatchObject({ status: 409, code: 'branch_busy' });
    expect(existsSync(path.join(pool.folderOf('refs/heads/dev'), 'tree'))).toBe(true);
    lease.release();
    await pool.forget('dev');
    expect(existsSync(pool.folderOf('refs/heads/dev'))).toBe(false);
  });

  it('an open waiting behind a branch deletion answers 404 and leaves no folder', async () => {
    await createBranch(repo.root, 'dev');
    let release!: () => void;
    let deleted!: () => void;
    let started!: () => void;
    const isStarted = new Promise<void>((r) => (started = r));
    const isDeleted = new Promise<void>((r) => (deleted = r));
    const holding = withRepoWriteLock(repo.root, 'refs', async () => {
      await new Promise<void>((r) => {
        release = r;
        started();
      });
      await git(repo.root, ['branch', '-D', 'dev']);
      deleted();
    });
    await isStarted;
    const opening = pool.open('dev');
    release();
    await isDeleted;
    await holding;
    await expect(opening).rejects.toMatchObject({ status: 404, code: 'branch_not_found' });
    expect(existsSync(pool.folderOf('refs/heads/dev'))).toBe(false);
  });

  it('a half-finished seed is never reused: a stale temp file is replaced and the index is seeded again', async () => {
    await createBranch(repo.root, 'dev');
    const folder = pool.folderOf('refs/heads/dev');
    await rm(folder, { recursive: true, force: true });
    await import('node:fs/promises').then((f) => f.mkdir(folder, { recursive: true }));
    await writeFile(path.join(folder, 'index.db.seed'), 'not a database');
    const ctx = await pool.open('dev');
    expect(indexedName(ctx.index, testPlaceId(1))).toBe('Testburg');
    expect(existsSync(path.join(folder, 'index.db.seed'))).toBe(false);
  });

  it('runs the recover step before the context can be used', async () => {
    const seen: string[] = [];
    const p2 = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index, recover: async (c) => void seen.push(`recover:${c.name}`), opened: (c) => void seen.push(`opened:${c.name}`) });
    await createBranch(repo.root, 'dev');
    await p2.open('dev');
    expect(seen).toEqual(['recover:dev', 'opened:dev']);
    p2.closeAll();
  });

  it('ref operations serialize on main’s lock: an open waits for a ref change in progress', async () => {
    await createBranch(repo.root, 'dev');
    const order: string[] = [];
    let release!: () => void;
    let started!: () => void;
    const isStarted = new Promise<void>((r) => (started = r));
    const holding = withRepoWriteLock(repo.root, 'refs', async () => {
      await new Promise<void>((r) => {
        release = r;
        started();
      });
      order.push('ref change');
    });
    await isStarted;
    const opening = pool.open('dev').then(() => order.push('opened'));
    // Story 35.15 — the open is queued for main's lock (was: a 50 ms sleep).
    await vi.waitFor(() => expect(repoWriteLockWaiters(repo.root)).toBe(1), { timeout: 10_000, interval: 5 });
    expect(order).toEqual([]);
    release();
    await holding;
    await opening;
    expect(order).toEqual(['ref change', 'opened']);
  });

  it('each worktree has its own write lock: one branch never waits on another', async () => {
    await createBranch(repo.root, 'a');
    await createBranch(repo.root, 'b');
    const a = await pool.open('a');
    const b = await pool.open('b');
    let release!: () => void;
    const holding = withRepoWriteLock(a.root, 'test', () => new Promise<void>((r) => (release = r)));
    const other = await withRepoWriteLock(b.root, 'test', async () => 'b wrote', { timeoutMs: 1000 });
    expect(other).toBe('b wrote');
    release();
    await holding;
  });
});

describe('BranchPool writes and announcements', () => {
  let repo: TestRepo;
  let pool: BranchPool;
  let validator: SchemaValidator;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    repo = await makeTestRepo();
    pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
  });
  afterEach(async () => {
    pool.closeAll();
    await repo.cleanup();
  });

  it('a transaction in a branch writes there only and is announced to main’s listeners with the branch', async () => {
    await createBranch(repo.root, 'dev');
    const ctx = await pool.open('dev');
    const seen: CommitInfo[] = [];
    const off = onCommitted(repo.root, (i) => seen.push(i));
    const id = testPlaceId(9);
    const res = await withTransaction(
      {
        dataRepoRoot: ctx.root,
        index: ctx.index,
        validator,
        meta: { operation: 'create_person', scope: 'person', summary: 's', requestId: newRequestId(), provenance: { kind: 'human' }, reasoning: 'r' },
        identity: { name: 'T', email: 't@example.com' },
      },
      (tx) => tx.writeEntity('person', { frontmatter: { ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: '2026-12-31T00:00:00Z', by: { kind: 'human' } }), display_name: 'Neustadt, Ida' }, body: '' }),
    );
    off();
    expect(res.ok).toBe(true);
    expect(seen.map((i) => i.branch)).toEqual(['dev']);
    expect(indexedName(ctx.index, id)).toBe('Neustadt, Ida');
    expect(indexedName(repo.index, id)).toBeNull();
    expect(existsSync(path.join(repo.root, 'people', `${id}.md`))).toBe(false);
    expect((await git(repo.root, ['log', '--oneline', 'main'])).trim().split('\n')).toHaveLength(1);
  });
});

describe('BranchPool with ANCESTRY_STATE_DIR', () => {
  const saved = process.env.ANCESTRY_STATE_DIR;
  let repo: TestRepo;
  let state: string;
  beforeEach(async () => {
    repo = await makeTestRepo();
    state = await mkdtemp(path.join(tmpdir(), 'ancestry-state-'));
    process.env.ANCESTRY_STATE_DIR = state;
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.ANCESTRY_STATE_DIR;
    else process.env.ANCESTRY_STATE_DIR = saved;
    await repo.cleanup();
    await rm(state, { recursive: true, force: true });
  });

  it('puts worktrees in the configured state folder and never derives one from a worktree', async () => {
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    await createBranch(repo.root, 'dev');
    const ctx = await pool.open('dev');
    expect(ctx.root.startsWith(path.join(state, 'worktrees'))).toBe(true);
    // app state of an open worktree is main's state folder
    expect(stateDir(ctx.root)).toBe(stateDir(repo.root));
    await commitTestPlace(ctx.root, testPlaceId(3), 'Statehaven');
    pool.closeAll();
    expect(() => stateDir(ctx.root)).toThrow(); // closed: no longer mapped (the folder belongs to main's repo)
    const again = await new BranchPool({ mainRoot: repo.root, mainIndex: repo.index }).open('dev');
    expect(indexedName(again.index, testPlaceId(3))).toBe('Statehaven');
    again.index.close();
  });
});

/** Story 29.2 — a snapshot opens as a read-only context. */
describe('BranchPool: snapshots', () => {
  let repo: TestRepo;
  let pool: BranchPool;
  let t = 1_000_000;
  const recovered: string[] = [];
  const opened: string[] = [];

  beforeEach(async () => {
    repo = await makeTestRepo();
    t = 1_000_000;
    recovered.length = 0;
    opened.length = 0;
    pool = new BranchPool({
      mainRoot: repo.root,
      mainIndex: repo.index,
      maxOpen: 2,
      idleMs: 1000,
      now: () => t,
      recover: async (c) => void recovered.push(c.name),
      opened: (c) => void opened.push(c.name),
    });
  });
  afterEach(async () => {
    pool.closeAll();
    await repo.cleanup();
  });

  it('opens read-only at the tag, with the archive as it was then; no recovery, no resumed jobs', async () => {
    const { createSnapshot } = await import('./snapshots.js');
    await repo.write(testPlaceId(2), 'Vogel, Emil');
    const snap = await createSnapshot(repo.root, { title: 'Vorher', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    // after the snapshot: one person added, one removed on main
    await repo.write(testPlaceId(3), 'Neu, Hans');
    await git(repo.root, ['rm', '-q', `people/${testPlaceId(2)}.md`]);
    await git(repo.root, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'remove']);
    const { rebuildIndex } = await import('../index-db/rebuild.js');
    await rebuildIndex(repo.index, repo.root);

    const ctx = await pool.open('snap/vorher');
    expect(ctx).toMatchObject({ name: 'snap/vorher', ref: 'refs/tags/snap/vorher', readOnly: true, isMain: false });
    expect(ctx.root).toBe(path.join(stateDir(repo.root), 'worktrees', branchKey('refs/tags/snap/vorher'), 'tree'));
    expect((await git(ctx.root, ['rev-parse', 'HEAD'])).trim()).toBe(snap.commit);
    expect(indexedName(ctx.index, testPlaceId(2))).toBe('Vogel, Emil');
    expect(indexedName(ctx.index, testPlaceId(3))).toBeNull();
    expect(indexedName(repo.index, testPlaceId(3))).toBe('Neu, Hans');
    expect(recovered).toEqual([]);
    expect(opened).toEqual([]);
    // reopening after a close reuses the folder (HEAD check passes)
    expect(await pool.close('snap/vorher')).toBe('closed');
    expect((await pool.open('snap/vorher')).readOnly).toBe(true);
  });

  it('an unknown snapshot is snapshot_not_found', async () => {
    await expect(pool.open('snap/nope')).rejects.toMatchObject({ status: 404, code: 'snapshot_not_found' });
  });

  it('closes an idle snapshot before an idle branch when room is needed', async () => {
    const { createSnapshot } = await import('./snapshots.js');
    await createSnapshot(repo.root, { title: 'Alt', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    await createBranch(repo.root, 'a');
    await createBranch(repo.root, 'b');
    await pool.open('snap/alt');
    t += 10;
    await pool.open('a'); // newer than the snapshot …
    t -= 100; // … but make the branch the least recently used
    pool.get('a');
    t += 200;
    await pool.open('b');
    expect(pool.isOpen('snap/alt')).toBe(false);
    expect(pool.isOpen('a')).toBe(true);
    expect(pool.isOpen('b')).toBe(true);
  });

  it('forget removes a snapshot folder; a leased one is busy', async () => {
    const { createSnapshot } = await import('./snapshots.js');
    await createSnapshot(repo.root, { title: 'Weg', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    const lease = await pool.acquire('snap/weg');
    await expect(pool.forget('snap/weg')).rejects.toMatchObject({ code: 'branch_busy' });
    lease.release();
    await pool.forget('snap/weg');
    expect(existsSync(pool.folderOf('refs/tags/snap/weg'))).toBe(false);
  });
  it('review 29.2: a snap/ name that is not snap/ + a slug is 400 invalid_ref and never reaches git', async () => {
    for (const bad of ['snap/x~1', 'snap/x@{1}', 'snap/x^2', 'snap/Gross', 'snap/a/b', 'snap/']) {
      await expect(pool.open(bad), bad).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
      await expect(pool.acquire(bad), bad).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
      expect(() => refOf(bad), bad).toThrow(expect.objectContaining({ code: 'invalid_ref' }));
    }
    expect(refOf('snap/vorher')).toBe('refs/tags/snap/vorher');
    expect(refOf('dev')).toBe('refs/heads/dev');
    expect(pool.openNames()).toEqual([]);
  });

  it('review 29.2 (deviates from AC10 on purpose): a stale snapshot folder on another commit is checked out again, not 409', async () => {
    const { createSnapshot } = await import('./snapshots.js');
    const snap = await createSnapshot(repo.root, { title: 'Vorher', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    const later = await commitTestPlace(repo.root, testPlaceId(4), 'Brandt, Karl');
    const ctx = await pool.open('snap/vorher');
    // the folder ends up on another commit (a crash, a hand edit); closeAll keeps worktrees
    await git(ctx.root, ['checkout', '-q', '--detach', later]);
    pool.closeAll();
    const again = await pool.open('snap/vorher');
    expect(again.root).toBe(ctx.root);
    expect((await git(again.root, ['rev-parse', 'HEAD'])).trim()).toBe(snap.commit);
    expect(again.readOnly).toBe(true);
  });

  it('review 29.2: deleting a snapshot while it is being opened never deadlocks', async () => {
    const { createSnapshot, deleteSnapshot } = await import('./snapshots.js');
    await createSnapshot(repo.root, { title: 'Weg', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    // With `settled`: the delete waits for the open, then closes and deletes it.
    const opening = pool.open('snap/weg');
    const started = Date.now();
    await expect(deleteSnapshot(repo.root, 'weg', { settled: (n) => pool.settled(n), forget: (n) => pool.forget(n) })).resolves.toEqual({ deleted: 'snap/weg' });
    await opening;
    expect(pool.isOpen('snap/weg')).toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
    // Without it, an open queued behind a caller holding main's lock is refused (409), not waited for.
    await createSnapshot(repo.root, { title: 'Noch', reasoning: 'Test.', by: 'owner', provenance: { kind: 'human' } });
    let queued: Promise<unknown> | undefined;
    await withRepoWriteLock(repo.root, 'refs', async () => {
      queued = pool.open('snap/noch');
      await expect(pool.forget('snap/noch')).rejects.toMatchObject({ status: 409, code: 'branch_busy' });
    });
    await queued;
    expect(pool.isOpen('snap/noch')).toBe(true);
  });
});
