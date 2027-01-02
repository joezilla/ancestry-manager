import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { onRefsChanged } from '../transaction/commit-listeners.js';
import { readIndexHead, writeIndexHead } from './sync.js';
import { BranchPool } from './branch-context.js';
import { branchStatus, catchUpLocalIndex, createBranch, discardBranch, ensureMainCheckout, listDiscardedBranches, migrateDiscardedRefs, notOnMainReason } from './branches.js';
import { openBranch } from './branch-open.js';
import { commitTestPlace, indexedName, makeTestRepo, testPlaceId, type TestRepo } from './test-repo.js';

/** Story 31.2, reworked by Story 29.4 — branches beside main. */
describe('branches', () => {
  let repo: TestRepo;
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

  it('review 29.10: creating and discarding a branch tell the sync scheduler (no transaction commit)', async () => {
    let told = 0;
    const off = onRefsChanged(repo.root, () => (told += 1));
    try {
      await createBranch(repo.root, 'brandt-letters');
      expect(told).toBe(1);
      await discardBranch(repo.root, 'brandt-letters', { reasoning: 'not needed', by: 'owner', identity: { name: 'T', email: 't@example.invalid' }, forget: async () => undefined });
      expect(told).toBe(2);
      await expect(createBranch(repo.root, 'main')).rejects.toMatchObject({ status: 400 });
      expect(told).toBe(2);
    } finally {
      off();
    }
  });

  it('creates a branch from main without touching the checkout', async () => {
    expect(await createBranch(repo.root, 'dev')).toEqual({ name: 'dev' });
    expect(await rev('refs/heads/dev')).toBe(await rev('refs/heads/main'));
    expect((await git(repo.root, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    const s = await branchStatus(repo.root);
    expect(s.branches.map((b) => b.name)).toEqual(['main', 'dev']);
  });

  it('refuses reserved, bad, existing and clashing names', async () => {
    for (const bad of ['main', 'snap/x', 'discarded/x', 'merged/x', 'has space', '-x', '']) {
      await expect(createBranch(repo.root, bad)).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
    }
    await createBranch(repo.root, 'ai/claude/smith');
    await expect(createBranch(repo.root, 'ai/claude/smith')).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
    await expect(createBranch(repo.root, 'ai/claude')).rejects.toMatchObject({ status: 409, code: 'branch_exists' });
  });

  it('discards a branch: the worktree goes, the tip is kept as an annotated tag, the branch is deleted', async () => {
    await createBranch(repo.root, 'dev');
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open('dev');
    const tip = await commitTestPlace(ctx.root, testPlaceId(2), 'Gone');
    const r = await discardBranch(repo.root, 'dev', { reasoning: 'Test import\nwas wrong', by: 'owner', identity: { name: 'T', email: 't@example.invalid' }, now: () => new Date('2026-12-31T10:00:00Z'), forget: (n) => pool.forget(n) });
    expect(r.discarded_tag).toBe('discarded/dev/2026-12-31T10-00-00-000Z');
    expect(await rev('refs/heads/dev')).toBeNull();
    expect(await rev(`refs/tags/${r.discarded_tag}^{commit}`)).toBe(tip);
    const msg = await git(repo.root, ['tag', '-l', '--format=%(contents)', r.discarded_tag]);
    expect(msg).toContain('branch(discard): dev');
    expect(msg).toContain('reasoning: |\n  Test import\n  was wrong');
    expect(msg).toContain('discarded_by: owner');
    expect(pool.isOpen('dev')).toBe(false);
    pool.closeAll();
  });

  it('Story 35.4 (I-6): writes are blocked before the tip is read, so a write that lands just before is in the tag', async () => {
    await createBranch(repo.root, 'dev');
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open('dev');
    await commitTestPlace(ctx.root, testPlaceId(3), 'Early');
    let late: string | null = null;
    // A write that commits on the branch up to the moment `forget` blocks writes (closes its worktree).
    const forget = async (n: string) => {
      late = await commitTestPlace(ctx.root, testPlaceId(4), 'Late');
      await pool.forget(n);
    };
    const r = await discardBranch(repo.root, 'dev', { reasoning: 'wrong import', by: 'owner', identity: { name: 'T', email: 't@example.invalid' }, forget });
    expect(late).not.toBeNull();
    expect(await rev(`refs/tags/${r.discarded_tag}^{commit}`)).toBe(late);
    expect(await rev('refs/heads/dev')).toBeNull();
    pool.closeAll();
  });

  it('review 35.4: a discard that would fail (its tag name is taken) stops before writes are blocked; nothing changes', async () => {
    await createBranch(repo.root, 'dev');
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    await pool.open('dev');
    const now = () => new Date('2027-01-01T10:00:00.000Z');
    const tip = await rev('refs/heads/dev');
    await git(repo.root, ['tag', 'discarded/dev/2027-01-01T10-00-00-000Z', tip as string]);
    let forgot = 0;
    const forget = async (n: string) => {
      forgot++;
      await pool.forget(n);
    };
    await expect(discardBranch(repo.root, 'dev', { reasoning: 'x', by: 'owner', now, forget })).rejects.toMatchObject({ status: 409, code: 'branch_conflict' });
    expect(forgot).toBe(0);
    expect(pool.isOpen('dev')).toBe(true);
    expect(await rev('refs/heads/dev')).toBe(tip);
    pool.closeAll();
  });

  it('Story 35.4: a write holding its lease refuses the discard and nothing changes', async () => {
    await createBranch(repo.root, 'dev');
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const lease = await pool.acquire('dev');
    const tip = await rev('refs/heads/dev');
    await expect(discardBranch(repo.root, 'dev', { reasoning: 'x', by: 'owner', forget: (n) => pool.forget(n) })).rejects.toMatchObject({ status: 409, code: 'branch_busy' });
    expect(await rev('refs/heads/dev')).toBe(tip);
    expect((await git(repo.root, ['tag', '-l', 'discarded/*'])).trim()).toBe('');
    lease.release();
    pool.closeAll();
  });

  it('Story 29.8: an abandoned hypothesis keeps its title and kind in the tag; listDiscardedBranches lists every discarded tip', async () => {
    const identity = { name: 'T', email: 't@example.invalid' };
    const h = await openBranch(repo.root, { title: 'Anna’s father is the Bremen Hartmut', kind: 'hypo', by: 'owner', provenance: { kind: 'human' }, identity });
    const forget = async () => undefined;
    const r = await discardBranch(repo.root, h.name, { reasoning: 'The Bremen Hartmut died\nin 1850', by: 'owner', identity, now: () => new Date('2026-12-31T10:00:00Z'), forget });
    expect(r.discarded_tag).toBe('discarded/hypo/anna-s-father-is-the-bremen-hartmut/2026-12-31T10-00-00-000Z');
    const msg = await git(repo.root, ['tag', '-l', '--format=%(contents)', r.discarded_tag]);
    expect(msg).toContain('reasoning: |\n  The Bremen Hartmut died\n  in 1850');
    expect(msg).toContain('branch_title: Anna’s father is the Bremen Hartmut');
    expect(msg).toContain('branch_kind: hypo');
    // a plain branch, discarded later; and a lightweight tag as 31.2's migration leaves them
    await createBranch(repo.root, 'dev');
    const d = await discardBranch(repo.root, 'dev', { reasoning: 'done', by: 'anna', identity, now: () => new Date('2027-01-01T09:00:00Z'), forget });
    await git(repo.root, ['tag', 'discarded/old/2026-01-01T00-00-00-000Z', 'main']);
    const all = await listDiscardedBranches(repo.root);
    expect(all.map((x) => x.tag)).toEqual([d.discarded_tag, r.discarded_tag, 'discarded/old/2026-01-01T00-00-00-000Z']);
    expect(all[1]).toMatchObject({ branch: h.name, title: 'Anna’s father is the Bremen Hartmut', kind: 'hypo', reasoning: 'The Bremen Hartmut died\nin 1850', discarded_by: 'owner', discarded_at: '2026-12-31T10:00:00.000Z' });
    expect(all[1]!.tip).toMatch(/^[0-9a-f]{40}$/);
    expect(all[0]).toMatchObject({ branch: 'dev', kind: 'plain', discarded_by: 'anna', reasoning: 'done' });
    expect(all[2]).toMatchObject({ branch: 'old', title: null, reasoning: null, discarded_by: null });
    expect((await listDiscardedBranches(repo.root, { kind: 'hypo' })).map((x) => x.tag)).toEqual([r.discarded_tag]);
    expect(await listDiscardedBranches(repo.root, { limit: 1 })).toHaveLength(1);
  });

  it('review 29.8: the reasoning has no control characters; an earlier promote is recorded; hand-made tag text is not read as fields; one tag by name', async () => {
    const identity = { name: 'T', email: 't@example.invalid' };
    const forget = async () => undefined;
    const h = await openBranch(repo.root, { title: 'Greta came from Lübeck', kind: 'hypo', by: 'owner', provenance: { kind: 'human' }, identity });
    await expect(discardBranch(repo.root, h.name, { reasoning: 'bad\u0001reason', by: 'owner', identity, forget })).rejects.toMatchObject({ status: 400, code: 'invalid_reasoning' });
    expect((await git(repo.root, ['rev-parse', '--verify', '-q', `refs/heads/${h.name}`])).trim()).toBe(h.commit);
    // promoted with "keep open" (the merged tag at the tip then), then one more change, then abandoned
    await git(repo.root, ['tag', '-a', `merged/${h.name}/2026-12-30T09-00-00-000Z`, '-m', 'branch(merge)', h.commit]);
    const more = (await git(repo.root, [...['-c', 'user.name=T', '-c', 'user.email=t@example.invalid'], 'commit-tree', `${h.commit}^{tree}`, '-p', h.commit, '-m', 'work'])).trim();
    await git(repo.root, ['update-ref', `refs/heads/${h.name}`, more]);
    const r = await discardBranch(repo.root, h.name, { reasoning: 'No Lübeck record\tat all', by: 'owner', identity, now: () => new Date('2026-12-31T10:00:00Z'), forget });
    expect(await git(repo.root, ['tag', '-l', '--format=%(contents)', r.discarded_tag])).toContain(`promoted_before: merged/${h.name}/2026-12-30T09-00-00-000Z`);
    // a hand-made discarded tag: its text (column-0 "fields", a stray SOH) is not read as the app's fields
    const msgFile = path.join(repo.root, '..', 'hand-made-msg');
    await writeFile(msgFile, 'kept by hand\n\nbranch_kind: hypo\nbranch_title: Spoofed title\ndiscarded_by: owner\nstray \u0001 here\n');
    await git(repo.root, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'tag', '-a', 'discarded/by-hand/2026-06-01T00-00-00-000Z', '-F', msgFile, 'main']);
    const all = await listDiscardedBranches(repo.root);
    expect(all.map((x) => x.tag)).toEqual([r.discarded_tag, 'discarded/by-hand/2026-06-01T00-00-00-000Z']);
    expect(all[0]).toMatchObject({ kind: 'hypo', title: 'Greta came from Lübeck', reasoning: 'No Lübeck record\tat all', discarded_by: 'owner', promoted_before: `merged/${h.name}/2026-12-30T09-00-00-000Z` });
    expect(all[1]).toMatchObject({ branch: 'by-hand', kind: 'plain', title: null, discarded_by: null, reasoning: null, promoted_before: null });
    // one tag by name (a deep link), and nothing for an unknown or non-discarded name
    expect((await listDiscardedBranches(repo.root, { tag: r.discarded_tag })).map((x) => x.tag)).toEqual([r.discarded_tag]);
    expect(await listDiscardedBranches(repo.root, { tag: 'discarded/nope/2026-01-01T00-00-00-000Z' })).toEqual([]);
    expect(await listDiscardedBranches(repo.root, { tag: `merged/${h.name}/2026-12-30T09-00-00-000Z` })).toEqual([]);
    // a prefix of a tag is not that tag
    expect(await listDiscardedBranches(repo.root, { tag: `discarded/${h.name}` })).toEqual([]);
  });

  it('refuses to discard main, an unknown branch, without reasoning, or with a dirty worktree (nothing changes)', async () => {
    const forget = async () => undefined;
    await expect(discardBranch(repo.root, 'main', { reasoning: 'x', by: 'o', forget })).rejects.toMatchObject({ status: 409 });
    await expect(discardBranch(repo.root, 'nope', { reasoning: 'x', by: 'o', forget })).rejects.toMatchObject({ status: 404 });
    await createBranch(repo.root, 'dev');
    await expect(discardBranch(repo.root, 'dev', { reasoning: '  ', by: 'o', forget })).rejects.toMatchObject({ code: 'reasoning_required' });
    const pool = new BranchPool({ mainRoot: repo.root, mainIndex: repo.index });
    const ctx = await pool.open('dev');
    await writeFile(path.join(ctx.root, 'people', 'scratch.md'), 'x');
    await expect(discardBranch(repo.root, 'dev', { reasoning: 'x', by: 'o', forget: (n) => pool.forget(n) })).rejects.toMatchObject({ code: 'branch_dirty' });
    expect(await rev('refs/heads/dev')).not.toBeNull();
    expect((await git(repo.root, ['tag', '-l', 'discarded/*'])).trim()).toBe('');
    pool.closeAll();
  });

  describe('ensureMainCheckout', () => {
    it('does nothing on main', async () => {
      expect(await ensureMainCheckout(repo.root)).toEqual({ action: 'none' });
    });
    it('moves a clean checkout on another branch to main', async () => {
      await git(repo.root, ['checkout', '-q', '-b', 'test']);
      await commitTestPlace(repo.root, testPlaceId(2), 'On test');
      expect(await ensureMainCheckout(repo.root)).toMatchObject({ action: 'moved-to-main', previous_branch_key: expect.stringMatching(/^[0-9a-f]{12}$/) });
      expect((await git(repo.root, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
      expect(await rev('refs/heads/test')).not.toBeNull(); // the branch and its changes stay
    });
    it('refuses a dirty checkout on another branch, and a detached HEAD', async () => {
      await git(repo.root, ['checkout', '-q', '-b', 'test']);
      await writeFile(path.join(repo.root, 'people', `${testPlaceId(1)}.md`), 'changed');
      await expect(ensureMainCheckout(repo.root)).rejects.toMatchObject({ code: 'checkout_not_main' });
      await git(repo.root, ['checkout', '-q', '--', '.']);
      await git(repo.root, ['checkout', '-q', '--detach']);
      await expect(ensureMainCheckout(repo.root)).rejects.toMatchObject({ code: 'checkout_not_main' });
    });
  });

  it('moves 31.2 refs/discarded/* to discarded/ tags, idempotently', async () => {
    const sha = await rev('HEAD');
    await git(repo.root, ['update-ref', 'refs/discarded/dev/2026-12-30T10-00-00-000Z', sha!]);
    expect(await migrateDiscardedRefs(repo.root)).toBe(1);
    expect(await rev('refs/tags/discarded/dev/2026-12-30T10-00-00-000Z')).toBe(sha);
    expect(await rev('refs/discarded/dev/2026-12-30T10-00-00-000Z')).toBeNull();
    expect(await migrateDiscardedRefs(repo.root)).toBe(0);
  });

  it('keeps a discarded tip whose tag name is taken by another commit', async () => {
    const first = await rev('HEAD');
    await commitTestPlace(repo.root, testPlaceId(3), 'Neustadt');
    const second = await rev('HEAD');
    await git(repo.root, ['update-ref', 'refs/tags/discarded/dev/t1', first!]);
    await git(repo.root, ['update-ref', 'refs/discarded/dev/t1', second!]);
    expect(await migrateDiscardedRefs(repo.root)).toBe(1);
    expect(await rev('refs/tags/discarded/dev/t1')).toBe(first);
    expect(await rev(`refs/tags/discarded/dev/t1-${second!.slice(0, 8)}`)).toBe(second);
    expect(await rev('refs/discarded/dev/t1')).toBeNull();
  });

  it('creates a branch from another branch; an unknown source is a 404', async () => {
    await createBranch(repo.root, 'dev');
    await createBranch(repo.root, 'dev-copy', { from: 'dev' });
    expect(await rev('refs/heads/dev-copy')).toBe(await rev('refs/heads/dev'));
    await expect(createBranch(repo.root, 'x', { from: 'nope' })).rejects.toMatchObject({ status: 404, code: 'branch_not_found' });
  });

  it('catchUpLocalIndex: recorded → none → refreshed', async () => {
    await writeIndexHead(repo.root, 'f'.repeat(40)); // unknown commit
    expect(await catchUpLocalIndex(repo.root, repo.index)).toEqual({ action: 'recorded' });
    expect(await readIndexHead(repo.root)).toBe(await repo.head());
    expect(await catchUpLocalIndex(repo.root, repo.index)).toEqual({ action: 'none' });
    await commitTestPlace(repo.root, testPlaceId(2), 'By hand');
    expect(await catchUpLocalIndex(repo.root, repo.index)).toMatchObject({ action: 'refreshed', paths: 1 });
    expect(indexedName(repo.index, testPlaceId(2))).toBe('By hand');
  });

  it('notOnMainReason is null on main', async () => {
    expect(await notOnMainReason(repo.root)).toBeNull();
    await git(repo.root, ['checkout', '-q', '-b', 'x']);
    expect(await notOnMainReason(repo.root)).toMatch(/branch "x"/);
  });
});
