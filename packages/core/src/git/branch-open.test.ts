import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { BranchPool } from './branch-context.js';
import { branchStatus } from './branches.js';
import { countBranchProposals, openBranch, readBranchMeta, requestBranchReview } from './branch-open.js';
import { createSnapshot } from './snapshots.js';
import { commitTestPlace, makeTestRepo, TEST_GIT, testPlaceId, type TestRepo } from './test-repo.js';
import { getProcessedRequest, RequestIdReusedError, recordProcessedRequest } from '../transaction/idempotency.js';
import { IndexDatabase } from '../index-db/database.js';

/** Story 29.5 — a branch opened for a piece of work, its review request, what the app reads back. */
describe('openBranch / requestBranchReview / readBranchMeta', () => {
  let repo: TestRepo;
  const identity = { name: 'T', email: 't@example.invalid' };
  const agent = { kind: 'agent' as const, model: 'claude-test', version: '1', prompt_template_id: 'import-v1' };
  const rev = async (ref: string) => {
    try {
      return (await git(repo.root, ['rev-parse', '--verify', '--quiet', ref])).trim();
    } catch {
      return null;
    }
  };
  beforeEach(async () => {
    repo = await makeTestRepo();
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('an agent opens ai/<principal>/<slug> with the open commit on top of main, no checkout', async () => {
    const main = await rev('refs/heads/main');
    const b = await openBranch(repo.root, { title: 'Smith import (1890–1920)', purpose: 'Letters of the\nSmith family', kind: 'ai', principal: 'Claude Desktop', by: 'Claude Desktop', provenance: agent, identity });
    expect(b).toMatchObject({ name: 'ai/claude-desktop/smith-import-1890-1920', kind: 'ai', status: 'opened', opened_by: 'Claude Desktop', purpose: 'Letters of the\nSmith family' });
    expect(await rev(`refs/heads/${b.name}~1`)).toBe(main);
    expect((await git(repo.root, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    const msg = await git(repo.root, ['log', '-1', '--format=%B', `refs/heads/${b.name}`]);
    expect(msg).toContain('branch(open): Smith import (1890–1920)');
    expect(msg).toContain('branch_title: Smith import (1890–1920)');
    expect(msg).toContain('branch_kind: ai');
    expect(msg).toContain('branch_purpose: |\n  Letters of the\n  Smith family');
    expect(msg).toContain('opened_by: Claude Desktop');
    expect(msg).toContain('provenance:\n  kind: agent\n  model: claude-test');
    // An empty commit: the tree is main's.
    expect(await rev(`refs/heads/${b.name}^{tree}`)).toBe(await rev('refs/heads/main^{tree}'));
  });

  it('a plain branch takes the given name or the title slug; ai/ is reserved for agents', async () => {
    expect((await openBranch(repo.root, { title: 'Try things', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).name).toBe('try-things');
    expect((await openBranch(repo.root, { title: 'Other', name: 'dev', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).name).toBe('dev');
    await expect(openBranch(repo.root, { title: 'x', name: 'ai/me/x', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    await expect(openBranch(repo.root, { title: 'x', name: 'snap/x', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    await expect(openBranch(repo.root, { title: '!!!', kind: 'ai', principal: 'c', by: 'c', provenance: agent, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_title' });
    await expect(openBranch(repo.root, { title: 'a\u0007b', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ code: 'invalid_title' });
    await expect(openBranch(repo.root, { title: 'ok', purpose: 'bad\u0000', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ code: 'invalid_purpose' });
  });

  it('the same title by the same opener answers exists; anyone else gets 409 branch_exists', async () => {
    const a = await openBranch(repo.root, { title: 'Smith', kind: 'ai', principal: 'claude', by: 'claude', provenance: agent, identity });
    const again = await openBranch(repo.root, { title: 'Smith', kind: 'ai', principal: 'claude', by: 'claude', provenance: agent, identity });
    expect(again).toMatchObject({ name: a.name, status: 'exists', commit: a.commit });
    expect(await rev(`refs/heads/${a.name}`)).toBe(a.commit);
    await openBranch(repo.root, { title: 'dev', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity });
    await expect(openBranch(repo.root, { title: 'dev', kind: 'plain', by: 'someone', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
    // D/F clash: ai/claude/smith exists, so ai/claude can't be a branch.
    await expect(openBranch(repo.root, { title: 'x', name: 'ai', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
  });

  it('opens from a snapshot', async () => {
    const before = await repo.head();
    await createSnapshot(repo.root, { title: 'Before', reasoning: 'r', by: 'owner', provenance: { kind: 'human' }, identity });
    await repo.write(testPlaceId(2), 'Later');
    const b = await openBranch(repo.root, { title: 'From then', kind: 'plain', from: 'snap/before', by: 'owner', provenance: { kind: 'human' }, identity });
    expect(await rev(`refs/heads/${b.name}~1`)).toBe(before);
    await expect(openBranch(repo.root, { title: 'y', kind: 'plain', from: 'snap/nope', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 404, code: 'snapshot_not_found' });
    await expect(openBranch(repo.root, { title: 'z', kind: 'plain', from: 'HEAD~1', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
  });

  it('meta: title, purpose, kind, changes without bookkeeping commits, review requested until the next write', async () => {
    const b = await openBranch(repo.root, { title: 'Smith', purpose: 'why', kind: 'ai', principal: 'claude', by: 'claude', provenance: agent, identity });
    let m = await readBranchMeta(repo.root, b.name);
    expect(m).toMatchObject({ title: 'Smith', purpose: 'why', kind: 'ai', opened_by: 'claude', changes: 0, review: null, pending_proposals: 0 });
    expect((await branchStatus(repo.root)).branches.find((x) => x.name === b.name)).toMatchObject({ ahead: 0, behind: 0 });

    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open(b.name);
    await commitTestPlace(ctx.root, testPlaceId(3), 'Smithtown');
    const r = await requestBranchReview(ctx.root, b.name, { summary: '12 people\nfrom the letters', by: 'claude', identity });
    m = await readBranchMeta(repo.root, b.name);
    expect(m.changes).toBe(1);
    expect(m.review).toMatchObject({ requested: true, summary: '12 people\nfrom the letters', by: 'claude' });
    expect(await git(repo.root, ['log', '-1', '--format=%s', r.commit])).toContain('branch(review): 12 people');
    expect((await branchStatus(repo.root)).branches.find((x) => x.name === b.name)?.ahead).toBe(1);

    await commitTestPlace(ctx.root, testPlaceId(4), 'Smithville');
    m = await readBranchMeta(repo.root, b.name);
    expect(m.review?.requested).toBe(false);
    expect(m.changes).toBe(2);

    await expect(requestBranchReview(ctx.root, b.name, { summary: '  ', by: 'c' })).rejects.toMatchObject({ code: 'summary_required' });
    await expect(requestBranchReview(repo.root, 'main', { summary: 'x', by: 'c' })).rejects.toMatchObject({ status: 409 });
    pool.closeAll();
  });

  it('a branch made before 29.5 has no open commit: kind from its name, no title', async () => {
    await git(repo.root, ['branch', 'hypo/bremen']);
    expect(await readBranchMeta(repo.root, 'hypo/bremen')).toMatchObject({ title: null, kind: 'hypo', opened_by: null, changes: 0 });
    await expect(readBranchMeta(repo.root, 'nope')).rejects.toMatchObject({ status: 404 });
  });

  it('pending proposals are staging files added on the branch, not main’s copied at the fork', async () => {
    // A proposal on main before the fork.
    await mkdir(path.join(repo.root, 'staging', 'b1'), { recursive: true });
    await writeFile(path.join(repo.root, 'staging', 'b1', 'R1.md'), '---\nstatus: proposed\n---\n');
    await git(repo.root, ['add', '-A']);
    await git(repo.root, [...TEST_GIT, 'commit', '-q', '-m', 'stage']);
    const b = await openBranch(repo.root, { title: 'Work', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity });
    expect(await countBranchProposals(repo.root, b.name)).toBe(0);
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open(b.name);
    await mkdir(path.join(ctx.root, 'staging', 'b2'), { recursive: true });
    await writeFile(path.join(ctx.root, 'staging', 'b2', 'R2.md'), '---\nstatus: proposed\n---\n');
    await git(ctx.root, ['add', '-A']);
    await git(ctx.root, [...TEST_GIT, 'commit', '-q', '-m', 'stage on branch']);
    expect(await countBranchProposals(repo.root, b.name)).toBe(1);
    expect((await readBranchMeta(repo.root, b.name)).pending_proposals).toBe(1);
    // Decided: the file is deleted (26.9).
    await git(ctx.root, ['rm', '-q', 'staging/b2/R2.md']);
    await git(ctx.root, [...TEST_GIT, 'commit', '-q', '-m', 'approve']);
    expect(await countBranchProposals(repo.root, b.name)).toBe(0);
    pool.closeAll();
  });
});

describe('one retry ledger for every branch (Story 29.5)', () => {
  let repo: TestRepo;
  beforeEach(async () => {
    repo = await makeTestRepo();
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('a branch index records in main’s ledger with its branch; a replay on another branch throws request_id_reused', async () => {
    await git(repo.root, ['branch', 'dev']);
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const dev = await pool.open('dev');
    const id = '01JAAAAAAAAAAAAAAAAAAAAAAA';
    recordProcessedRequest(dev.index, id, { ok: true });
    const row = repo.index.db.prepare('SELECT branch FROM processed_requests WHERE request_id = ?').get(id) as { branch: string };
    expect(row.branch).toBe('dev');
    expect(dev.index.db.prepare('SELECT COUNT(*) AS n FROM processed_requests').get()).toEqual({ n: 0 });
    expect(getProcessedRequest(dev.index, id)).toEqual({ ok: true });
    expect(() => getProcessedRequest(repo.index, id)).toThrow(RequestIdReusedError);
    const main = '01JBBBBBBBBBBBBBBBBBBBBBBB';
    recordProcessedRequest(repo.index, main, { ok: 1 });
    expect(getProcessedRequest(repo.index, main)).toEqual({ ok: 1 });
    try {
      getProcessedRequest(dev.index, main);
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({ code: 'request_id_reused', status: 409, usedOn: 'main', branch: 'dev' });
    }
    pool.closeAll();
  });

  it('an index from before 29.5 gains the branch column (rows read as main)', async () => {
    // The migration runs on open.
    const tmp = path.join(repo.root, '.git', 'ledger-test.db');
    const f = await IndexDatabase.open(tmp);
    f.db.exec('DROP TABLE processed_requests');
    f.db.exec('CREATE TABLE processed_requests (request_id TEXT PRIMARY KEY, processed_at TEXT NOT NULL, result_json TEXT NOT NULL)');
    f.db.prepare("INSERT INTO processed_requests VALUES ('01JCCCCCCCCCCCCCCCCCCCCCCC', '2026', '1')").run();
    f.close();
    const g = await IndexDatabase.open(tmp);
    expect(getProcessedRequest(g, '01JCCCCCCCCCCCCCCCCCCCCCCC')).toBe(1);
    expect(g.db.prepare('SELECT branch FROM processed_requests').get()).toEqual({ branch: 'main' });
    g.close();
  });
});
