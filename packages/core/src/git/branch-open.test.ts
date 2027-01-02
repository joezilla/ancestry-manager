import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { BranchPool } from './branch-context.js';
import { branchStatus } from './branches.js';
import { countBranchProposals, openBranch, readBranchMeta, requestBranchReview, workspaceUserOf } from './branch-open.js';
import { createSnapshot } from './snapshots.js';
import { commitTestPlace, makeTestRepo, TEST_GIT, testPlaceId, type TestRepo } from './test-repo.js';
import { claimRequest, forgetBranchRequests, getProcessedRequest, RequestIdReusedError, recordProcessedRequest } from '../transaction/idempotency.js';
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
    await expect(openBranch(repo.root, { title: 'x', name: 'ai/claude', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    await expect(openBranch(repo.root, { title: 'x', name: 'dev/sub', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
    // Review 29.8 — the bare `ai` is reserved (git can't keep it beside ai/…).
    await expect(openBranch(repo.root, { title: 'x', name: 'ai', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
  });

  it('review 29.8: hypo/ and ai/ names are refused for plain branches in any letter case, and the bare names', async () => {
    const identity = { name: 'T', email: 't@example.invalid' };
    const human = { kind: 'human' } as const;
    for (const name of ['Hypo/x', 'HYPO/x', 'hypo', 'Hypo', 'AI/x', 'Ai']) {
      await expect(openBranch(repo.root, { title: 'x', name, kind: 'plain', by: 'owner', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    }
    // a title that slugs to the bare name too
    await expect(openBranch(repo.root, { title: 'Hypo', kind: 'plain', by: 'owner', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    // a hypothesis is still opened under hypo/, and a plain name that only starts with the letters is fine
    expect((await openBranch(repo.root, { title: 'Hypo', kind: 'hypo', by: 'owner', provenance: human, identity })).name).toBe('hypo/hypo');
    expect((await openBranch(repo.root, { title: 'x', name: 'hypothesen-notizen', kind: 'plain', by: 'owner', provenance: human, identity })).name).toBe('hypothesen-notizen');
  });

  it('Story 29.9: a workspace is work/<user>/<slug> (or a given work/<user>/… name); plain names under work/ are refused in any case', async () => {
    const human = { kind: 'human' } as const;
    const w = await openBranch(repo.root, { title: 'Anna’s workspace', kind: 'work', principal: 'anna', by: 'anna', byId: 'user:U-1', provenance: human, identity });
    expect(w).toMatchObject({ name: 'work/anna/anna-s-workspace', kind: 'work', status: 'opened' });
    expect(await git(repo.root, ['log', '-1', '--format=%B', w.name])).toContain('branch_kind: work');
    expect((await readBranchMeta(repo.root, w.name)).kind).toBe('work');
    expect((await openBranch(repo.root, { title: 'Main', name: 'work/anna/main', kind: 'work', principal: 'anna', by: 'anna', provenance: human, identity })).name).toBe('work/anna/main');
    for (const name of ['work/x', 'work/', 'work//x', 'dev/x', 'work']) {
      await expect(openBranch(repo.root, { title: 'x', name, kind: 'work', principal: 'anna', by: 'anna', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    }
    for (const name of ['work/anna/y', 'Work/x/y', 'WORK', 'work']) {
      await expect(openBranch(repo.root, { title: 'x', name, kind: 'plain', by: 'owner', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    }
    await expect(openBranch(repo.root, { title: 'Work', kind: 'plain', by: 'owner', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    await expect(openBranch(repo.root, { title: 'x', kind: 'work', by: 'anna', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
  });

  it('Review 29.9: a workspace is hers in any letter case and with refs/heads/; a workspace is written in lower case', async () => {
    for (const name of ['work/anna/main', 'Work/anna/main', 'WORK/Anna/main', 'refs/heads/work/anna/main', 'refs/heads/Work/ANNA/x']) expect(workspaceUserOf(name)).toBe('anna');
    for (const name of ['work/anna', 'work/anna/', 'dev/work/anna/x', 'main']) expect(workspaceUserOf(name)).toBeNull();
    const human = { kind: 'human' } as const;
    for (const name of ['Work/anna/main', 'work/Anna/main', 'WORK/anna/x']) {
      await expect(openBranch(repo.root, { title: 'x', name, kind: 'work', principal: 'anna', by: 'anna', provenance: human, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    }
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

  it('review 29.5: the opener is recorded by a stable key, which a repeat compares, and a token names itself', async () => {
    const tokenId = { ...identity, viaToken: 'Claude (TK-1)' };
    const a = await openBranch(repo.root, { title: 'Smith', kind: 'ai', principal: 'claude', by: 'claude', byId: 'token:TK-1', provenance: agent, identity: tokenId });
    const msg = await git(repo.root, ['log', '-1', '--format=%B', a.commit]);
    expect(msg).toContain('opened_by_id: token:TK-1');
    expect(msg).toContain('Via-Token: Claude (TK-1)');
    expect(await readBranchMeta(repo.root, a.name)).toMatchObject({ opened_by: 'claude', opened_by_id: 'token:TK-1' });
    expect(await openBranch(repo.root, { title: 'Smith', kind: 'ai', principal: 'claude', by: 'claude', byId: 'token:TK-1', provenance: agent, identity })).toMatchObject({ status: 'exists' });
    // Another token with the same name is someone else.
    await expect(openBranch(repo.root, { title: 'Smith', kind: 'ai', principal: 'claude', by: 'claude', byId: 'token:TK-2', provenance: agent, identity })).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
  });

  it('review 29.5: a repeat that asks for another starting snapshot is 409, not the old branch', async () => {
    await createSnapshot(repo.root, { title: 'Earlier', reasoning: 'r', by: 'owner', provenance: { kind: 'human' }, identity });
    await repo.write(testPlaceId(5), 'Moved on');
    await openBranch(repo.root, { title: 'Import', kind: 'ai', principal: 'c', by: 'c', provenance: agent, identity });
    await expect(openBranch(repo.root, { title: 'Import', kind: 'ai', principal: 'c', by: 'c', from: 'snap/earlier', provenance: agent, identity })).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
    const fromSnap = await openBranch(repo.root, { title: 'From earlier', kind: 'ai', principal: 'c', by: 'c', from: 'snap/earlier', provenance: agent, identity });
    expect(await openBranch(repo.root, { title: 'From earlier', kind: 'ai', principal: 'c', by: 'c', from: 'snap/earlier', provenance: agent, identity })).toMatchObject({ status: 'exists', name: fromSnap.name });
  });

  it('review 29.5: a title in another script gets a hashed slug; a title without letters is refused also with a name', async () => {
    const b = await openBranch(repo.root, { title: 'Семья Иванова', kind: 'ai', principal: 'c', by: 'c', provenance: agent, identity });
    expect(b.name).toMatch(/^ai\/c\/branch-[0-9a-f]{8}$/);
    expect(await openBranch(repo.root, { title: 'Семья Иванова', kind: 'ai', principal: 'c', by: 'c', provenance: agent, identity })).toMatchObject({ status: 'exists', name: b.name });
    await expect(openBranch(repo.root, { title: '???', name: 'dev', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_title' });
  });

  it('review 29.5: a branch opened from a snapshot taken on another branch reads its own open commit', async () => {
    const a = await openBranch(repo.root, { title: 'First', kind: 'plain', by: 'anna', provenance: { kind: 'human' }, identity });
    await createSnapshot(repo.root, { title: 'On first', reasoning: 'r', at: a.name, by: 'anna', provenance: { kind: 'human' }, identity });
    const b = await openBranch(repo.root, { title: 'Second', kind: 'plain', from: 'snap/on-first', by: 'bert', provenance: { kind: 'human' }, identity });
    expect(await readBranchMeta(repo.root, b.name)).toMatchObject({ title: 'Second', opened_by: 'bert', open_commit: b.commit });
  });

  it('review 29.5: a commit whose body has a bookkeeping line still counts as a change', async () => {
    const b = await openBranch(repo.root, { title: 'Body', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity });
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open(b.name);
    await git(ctx.root, [...TEST_GIT, 'commit', '-q', '--allow-empty', '-m', 'create_note: x', '-m', 'branch(open): quoted in the reasoning\nbranch(review): also']);
    expect((await branchStatus(repo.root)).branches.find((x) => x.name === b.name)?.ahead).toBe(1);
    expect((await readBranchMeta(repo.root, b.name)).changes).toBe(1);
    pool.closeAll();
  });

  it('review 29.5: a repeated review request adds no second commit; a long subject is cut on a whole character; a token names itself', async () => {
    const b = await openBranch(repo.root, { title: 'Rev', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity });
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open(b.name);
    await commitTestPlace(ctx.root, testPlaceId(6), 'Lindau');
    const summary = `${'a'.repeat(116)}😀 and more\nsecond line`;
    const first = await requestBranchReview(ctx.root, b.name, { summary, by: 'claude', identity: { ...identity, viaToken: 'Claude (TK-1)' } });
    const again = await requestBranchReview(ctx.root, b.name, { summary, by: 'claude', identity });
    expect(again.commit).toBe(first.commit);
    const msg = await git(repo.root, ['log', '-1', '--format=%B', first.commit]);
    expect(msg.split('\n')[0]).toBe(`branch(review): ${'a'.repeat(116)}😀…`);
    expect(msg).toContain('Via-Token: Claude (TK-1)');
    // Another summary is a new request.
    expect((await requestBranchReview(ctx.root, b.name, { summary: 'changed my mind', by: 'claude', identity })).commit).not.toBe(first.commit);
    pool.closeAll();
  });

  it('Story 29.8: a hypothesis is hypo/<slug> with branch_kind hypo; hypo/ names are for hypotheses only', async () => {
    const h = await openBranch(repo.root, { title: 'Anna’s father is the Bremen Hartmut', purpose: 'The 1871 letter\nnames him', kind: 'hypo', by: 'owner', byId: 'owner', provenance: { kind: 'human' }, identity });
    expect(h).toMatchObject({ name: 'hypo/anna-s-father-is-the-bremen-hartmut', kind: 'hypo', status: 'opened', purpose: 'The 1871 letter\nnames him' });
    const msg = await git(repo.root, ['log', '-1', '--format=%B', h.commit]);
    expect(msg).toContain('branch_kind: hypo');
    expect(await readBranchMeta(repo.root, h.name)).toMatchObject({ kind: 'hypo', title: 'Anna’s father is the Bremen Hartmut' });
    // the same title again by the same opener is the same hypothesis
    expect(await openBranch(repo.root, { title: 'Anna’s father is the Bremen Hartmut', kind: 'hypo', by: 'owner', byId: 'owner', provenance: { kind: 'human' }, identity })).toMatchObject({ name: h.name, status: 'exists' });
    // a given name must be under hypo/
    expect((await openBranch(repo.root, { title: 'Other', name: 'hypo/other-line', kind: 'hypo', by: 'owner', provenance: { kind: 'human' }, identity })).name).toBe('hypo/other-line');
    await expect(openBranch(repo.root, { title: 'x', name: 'other', kind: 'hypo', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    // a plain branch can't take a hypo/ name
    await expect(openBranch(repo.root, { title: 'x', name: 'hypo/x', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity })).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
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
    const b = await openBranch(repo.root, { title: 'Arbeit', kind: 'plain', by: 'owner', provenance: { kind: 'human' }, identity });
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

  it('review 29.5: an id in flight on one branch is refused on another; a row is never overwritten by another branch', async () => {
    await git(repo.root, ['branch', 'dev']);
    await git(repo.root, ['branch', 'exp']);
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const dev = await pool.open('dev');
    const exp = await pool.open('exp');
    const id = '01JDDDDDDDDDDDDDDDDDDDDDDD';
    const release = claimRequest(dev.index, id);
    expect(() => claimRequest(exp.index, id)).toThrow(RequestIdReusedError);
    const again = claimRequest(dev.index, id); // the same branch queues on its own lock
    again();
    release();
    expect(() => claimRequest(exp.index, id)()).not.toThrow();
    recordProcessedRequest(dev.index, id, { on: 'dev' });
    recordProcessedRequest(exp.index, id, { on: 'exp' });
    expect(getProcessedRequest(dev.index, id)).toEqual({ on: 'dev' });
    pool.closeAll();
  });

  it('review 29.5: a branch’s own rows from before 29.5 still answer there; a discarded branch’s rows are forgotten', async () => {
    await git(repo.root, ['branch', 'old']);
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const old = await pool.open('old');
    const legacy = '01JEEEEEEEEEEEEEEEEEEEEEEE';
    old.index.db.prepare("INSERT INTO processed_requests (request_id, processed_at, result_json) VALUES (?, '2026', '{\"staged\":1}')").run(legacy);
    expect(getProcessedRequest(old.index, legacy)).toEqual({ staged: 1 });
    const id = '01JFFFFFFFFFFFFFFFFFFFFFFF';
    recordProcessedRequest(old.index, id, { ok: true });
    expect(forgetBranchRequests(repo.index, 'old')).toBe(1);
    expect(getProcessedRequest(old.index, id)).toBeNull();
    expect(forgetBranchRequests(repo.index, 'main')).toBe(0);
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
