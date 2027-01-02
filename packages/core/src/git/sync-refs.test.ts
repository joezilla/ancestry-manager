import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stateDir } from '../config/paths.js';
import { IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';
import { syncWithRemote } from './sync.js';
import { parsePushPorcelain, pushedRefsFor, pushedRefsKey, readPushedRefs, syncRefs } from './sync-refs.js';
import { classifyGitNetworkError } from './sync.js';
import { prepareDataRepo } from './prepare.js';
import { openBranch } from './branch-open.js';
import { discardBranch } from './branches.js';

/** Story 29.10 — branches, snapshots and kept tips pushed with main (temp bare remotes only). */
const ID = { name: 'Server', email: 'server@example.invalid' };
const C = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

function placeFile(id: string, title: string): string {
  return `---\nid: ${id}\ntype: place\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\nname: ${title}\n---\n\nbody\n`;
}

describe('syncWithRemote — branches and tags (29.10)', () => {
  let base: string;
  let remote: string;
  let server: string;
  let mac: string;
  let index: IndexDatabase;
  let n = 0;

  /** A commit on `branch` (made in a temporary worktree, as the app's branch contexts are). */
  const commitOn = async (repo: string, branch: string, title: string): Promise<string> => {
    n += 1;
    const wt = path.join(base, `wt-${n}`);
    const exists = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
    await git(repo, ['worktree', 'add', '-q', ...(exists ? [wt, branch] : ['-b', branch, wt, 'main'])]);
    const id = `PL-01${String(n).padStart(24, 'A').replace(/[ILOU]/g, 'B')}`;
    await mkdir(path.join(wt, 'places'), { recursive: true });
    await writeFile(path.join(wt, 'places', `${id}.md`), placeFile(id, title));
    await git(wt, ['add', '-A']);
    await git(wt, [...C, 'commit', '-q', '-m', title]);
    const sha = (await git(wt, ['rev-parse', 'HEAD'])).trim();
    await git(repo, ['worktree', 'remove', '--force', wt]);
    return sha;
  };
  const remoteRefs = async (): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    for (const line of (await git(remote, ['for-each-ref', '--format=%(objectname) %(refname)'])).split('\n').filter(Boolean)) {
      const [sha, ref] = line.split(' ') as [string, string];
      out.set(ref, sha);
    }
    return out;
  };
  /** Discard as the app does: tag the tip `discarded/<b>/<time>`, delete the branch. */
  const discard = async (repo: string, branch: string): Promise<void> => {
    n += 1;
    await git(repo, ['tag', `discarded/${branch}/2027-01-01T00-00-0${n % 10}-000Z`, `refs/heads/${branch}`]);
    await git(repo, ['branch', '-D', branch]);
  };
  const sync = (opts: { refs?: boolean; pushOnly?: boolean } = {}) => syncWithRemote({ dataRepoRoot: server, index, identity: ID, ...opts });

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-refs-'));
    remote = path.join(base, 'remote.git');
    server = path.join(base, 'server');
    mac = path.join(base, 'mac');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    await prepareDataRepo({ mode: 'empty', dir: server, remoteUrl: remote, identity: ID });
    index = await IndexDatabase.openInMemory();
    expect((await sync()).outcome).toBe('pushed');
    await git(base, ['clone', '-q', remote, mac]);
  });
  afterEach(async () => {
    index.close();
    await chmod(remote, 0o755).catch(() => undefined);
    await chmod(path.join(remote, 'hooks'), 0o755).catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  it('pushes branches and the three tag kinds once; a second run sends nothing', async () => {
    const tip = await commitOn(server, 'ai/claude/anna-keller-letters', 'letters');
    await commitOn(server, 'test-census', 'census');
    await git(server, [...C, 'tag', '-a', 'snap/before-dna', '-m', 'Before DNA', 'main']);
    await git(server, ['tag', 'merged/x/2027-01-01T00-00-00-000Z', 'main']);
    await git(server, ['tag', 'other-tag', 'main']); // not one of the app's: not pushed
    const r = await sync();
    expect(r.outcome).toBe('up-to-date');
    expect(r.refs).toMatchObject({ pushed: 4, failed: 0, deleted: 0, kept: 0 });
    const there = await remoteRefs();
    expect(there.get('refs/heads/ai/claude/anna-keller-letters')).toBe(tip);
    expect(there.has('refs/heads/test-census')).toBe(true);
    expect(there.has('refs/tags/snap/before-dna')).toBe(true);
    expect(there.has('refs/tags/merged/x/2027-01-01T00-00-00-000Z')).toBe(true);
    expect(there.has('refs/tags/other-tag')).toBe(false);
    // The remote-tracking ref follows for people using git; the ledger holds the lease.
    expect((await git(server, ['rev-parse', 'refs/remotes/origin/ai/claude/anna-keller-letters'])).trim()).toBe(tip);
    expect((await pushedRefsFor(server, 'origin'))['refs/heads/ai/claude/anna-keller-letters']).toBe(tip);
    expect((await sync()).refs).toEqual({ pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0, conflicted: 0 });
  });

  it('a branch moved backwards (discard and reopen) is force-pushed with the lease', async () => {
    await commitOn(server, 'lindqvist', 'first');
    await sync();
    await discard(server, 'lindqvist');
    const fresh = await commitOn(server, 'lindqvist', 'second try');
    const r = await sync();
    expect(r.refs).toMatchObject({ pushed: 2, failed: 0 }); // the new tip and the discarded tag
    expect((await remoteRefs()).get('refs/heads/lindqvist')).toBe(fresh);
  });

  it('a remote branch someone else moved refuses the lease; main is still pushed', async () => {
    await commitOn(server, 'lindqvist', 'ours');
    await sync();
    // Someone pushes to the branch on the remote.
    await git(mac, ['fetch', '-q', 'origin', 'lindqvist:lindqvist']);
    const theirs = await commitOn(mac, 'lindqvist', 'theirs');
    await git(mac, ['push', '-q', 'origin', 'lindqvist']);
    await discard(server, 'lindqvist');
    await commitOn(server, 'lindqvist', 'reopened');
    await commitOn(server, 'main-side', 'x'); // another branch still goes through
    await writeFile(path.join(server, 'a.txt'), 'main change\n');
    await git(server, ['add', 'a.txt']);
    await git(server, [...C, 'commit', '-q', '-m', 'main change']);
    const r = await sync();
    expect(r).toMatchObject({ outcome: 'pushed', pushed: true });
    // Review 29.10: seen before the push (ls-remote), reported as a conflict for the owner, not retried with back-off.
    expect(r.refs).toMatchObject({ conflicted: 1, failed: 0 });
    expect(r.refs?.error).toMatch(/same name with other history/);
    expect(r.refs?.error).not.toMatch(/lindqvist/);
    const there = await remoteRefs();
    expect(there.get('refs/heads/lindqvist')).toBe(theirs);
    expect(there.has('refs/heads/main-side')).toBe(true);
    expect(there.get('refs/heads/main')).toBe((await git(server, ['rev-parse', 'HEAD'])).trim());
  });

  it('a branch this copy never pushed is not forced over a remote branch with other history', async () => {
    const theirs = await commitOn(mac, 'dev', 'mac dev');
    await git(mac, ['push', '-q', 'origin', 'dev']);
    // In the same push, a leased (forced) branch: the lease must not force the others.
    await commitOn(server, 'leased', 'one');
    await sync();
    await discard(server, 'leased');
    const reopened = await commitOn(server, 'leased', 'two');
    await commitOn(server, 'dev', 'server dev');
    const r = await sync();
    expect(r.refs).toMatchObject({ pushed: 2, conflicted: 1, failed: 0 });
    expect((await remoteRefs()).get('refs/heads/leased')).toBe(reopened);
    expect((await remoteRefs()).get('refs/heads/dev')).toBe(theirs);
    // A later run tries again, and still refuses.
    expect((await sync()).refs).toMatchObject({ conflicted: 1, failed: 0 });
  });

  it('a discarded branch is deleted on the remote once its tag is there', async () => {
    await commitOn(server, 'ai/claude/keller', 'work');
    await sync();
    await discard(server, 'ai/claude/keller');
    const r = await sync();
    expect(r.refs).toMatchObject({ pushed: 1, deleted: 1, failed: 0 });
    const there = await remoteRefs();
    expect(there.has('refs/heads/ai/claude/keller')).toBe(false);
    expect([...there.keys()].some((k) => k.startsWith('refs/tags/discarded/ai/claude/keller/'))).toBe(true);
    expect(await git(server, ['for-each-ref', 'refs/remotes/origin/ai/'])).toBe('');
    expect((await pushedRefsFor(server, 'origin'))['refs/heads/ai/claude/keller']).toBeUndefined();
  });

  it('Story 29.8: a hypothesis is pushed like any branch, and after it is abandoned its tag goes up and the remote branch is deleted', async () => {
    const h = await openBranch(server, { title: 'Bremen Hartmut line', kind: 'hypo', by: 'owner', provenance: { kind: 'human' }, identity: ID });
    expect(h.name).toBe('hypo/bremen-hartmut-line');
    const tip = await commitOn(server, h.name, 'try the Bremen line');
    const first = await sync();
    expect(first.refs).toMatchObject({ failed: 0 });
    expect((await remoteRefs()).get('refs/heads/hypo/bremen-hartmut-line')).toBe(tip);
    await discardBranch(server, h.name, { reasoning: 'Ruled out by the 1850 burial', by: 'owner', identity: ID, forget: async () => undefined });
    const r = await sync();
    expect(r.refs).toMatchObject({ deleted: 1, failed: 0 });
    const there = await remoteRefs();
    expect(there.has('refs/heads/hypo/bremen-hartmut-line')).toBe(false);
    expect([...there.keys()].some((k) => k.startsWith('refs/tags/discarded/hypo/bremen-hartmut-line/'))).toBe(true);
  });

  it('Story 29.9: a workspace (work/<user>/main) is pushed like any branch; after a discard its tag goes up and the remote branch is deleted', async () => {
    const w = await openBranch(server, { title: 'Anna Keller’s workspace', kind: 'work', name: 'work/anna/main', principal: 'anna', by: 'anna', provenance: { kind: 'human' }, identity: ID });
    expect(w.name).toBe('work/anna/main');
    const tip = await commitOn(server, w.name, 'Greta added');
    expect((await sync()).refs).toMatchObject({ failed: 0 });
    expect((await remoteRefs()).get('refs/heads/work/anna/main')).toBe(tip);
    await discardBranch(server, w.name, { reasoning: 'Started over', by: 'owner', identity: ID, forget: async () => undefined });
    expect((await sync()).refs).toMatchObject({ deleted: 1, failed: 0 });
    const there = await remoteRefs();
    expect(there.has('refs/heads/work/anna/main')).toBe(false);
    expect([...there.keys()].some((k) => k.startsWith('refs/tags/discarded/work/anna/main/'))).toBe(true);
  });

  it('a branch deleted by hand without a kept tip stays on the remote (kept)', async () => {
    const tip = await commitOn(server, 'experiment', 'only copy');
    await sync();
    await git(server, ['branch', '-D', 'experiment']);
    const r = await sync();
    expect(r.refs).toMatchObject({ deleted: 0, kept: 1, failed: 0 });
    expect((await remoteRefs()).get('refs/heads/experiment')).toBe(tip);
  });

  it('a merged-into-main branch (tip on main) is deleted remotely', async () => {
    await commitOn(server, 'ff', 'goes to main');
    await sync();
    await git(server, ['merge', '-q', '--ff-only', 'ff']);
    await git(server, ['branch', '-d', 'ff']);
    const r = await sync();
    expect(r.outcome).toBe('pushed');
    expect(r.refs).toMatchObject({ deleted: 1, kept: 0 });
    expect((await remoteRefs()).has('refs/heads/ff')).toBe(false);
  });

  it('never deletes a remote branch this copy did not push, even when git tracks it', async () => {
    await commitOn(mac, 'family-tree', 'mac only');
    await git(mac, ['push', '-q', 'origin', 'family-tree']);
    await git(server, ['fetch', '-q', 'origin']); // fills refs/remotes/origin/* by hand
    const r = await sync();
    expect(r.refs).toMatchObject({ deleted: 0, failed: 0 });
    expect((await remoteRefs()).has('refs/heads/family-tree')).toBe(true);
  });

  it('a remote that refuses refs does not block main', async () => {
    const hook = path.join(remote, 'hooks', 'pre-receive');
    await writeFile(hook, '#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/heads/main) ;; *) echo "no" >&2; exit 1 ;; esac; done\nexit 0\n');
    await chmod(hook, 0o755);
    await commitOn(server, 'blocked-branch', 'b');
    await writeFile(path.join(server, 'b.txt'), 'main\n');
    await git(server, ['add', 'b.txt']);
    await git(server, [...C, 'commit', '-q', '-m', 'main change']);
    const r = await sync();
    expect(r).toMatchObject({ outcome: 'pushed', pushed: true });
    expect(r.refs?.failed).toBe(1);
    expect(r.refs?.error).toBeTruthy();
    expect(r.refs?.error).not.toMatch(/blocked-branch|remote\.git/);
  });

  it('fetches snapshots made elsewhere; a pushed snapshot deleted here is not fetched back', async () => {
    await git(mac, [...C, 'tag', '-a', 'snap/from-the-mac', '-m', 'From the Mac', 'main']);
    await git(mac, ['tag', 'snap/Not_A_Slug', 'main']);
    await git(mac, ['push', '-q', 'origin', 'refs/tags/snap/from-the-mac', 'refs/tags/snap/Not_A_Slug']);
    const r = await sync();
    expect(r.refs).toMatchObject({ fetched: 1, failed: 0 });
    expect(await git(server, ['for-each-ref', '--format=%(refname)', 'refs/tags/snap/'])).toBe('refs/tags/snap/from-the-mac');
    // Deleted here by the owner: stays on the remote, not brought back.
    await git(server, [...C, 'tag', '-a', 'snap/mine', '-m', 'Mine', 'main']);
    await sync();
    await git(server, ['tag', '-d', 'snap/mine', 'snap/from-the-mac']);
    const again = await sync();
    expect(again.refs).toMatchObject({ fetched: 0, failed: 0 });
    expect(await git(server, ['for-each-ref', 'refs/tags/snap/'])).toBe('');
    expect((await remoteRefs()).has('refs/tags/snap/mine')).toBe(true);
  });

  it('refs: false skips the step; pushOnly pushes refs but fetches nothing; an offline main skips it', async () => {
    await commitOn(server, 'later', 'l');
    expect((await sync({ refs: false })).refs).toBeUndefined();
    await git(mac, [...C, 'tag', '-a', 'snap/elsewhere', '-m', 'E', 'main']);
    await git(mac, ['push', '-q', 'origin', 'refs/tags/snap/elsewhere']);
    const p = await sync({ pushOnly: true });
    expect(p.refs).toMatchObject({ pushed: 1, fetched: 0 });
    await git(server, ['remote', 'set-url', 'origin', path.join(base, 'missing.git')]);
    const off = await sync();
    expect(off.outcome).toBe('offline');
    expect(off.refs).toBeUndefined();
  });

  // ─── Review 29.10 ───────────────────────────────────────────────────────────

  const refsOnly = (opts: { fetchSnapshots?: boolean; mainBranch?: string } = {}) =>
    syncRefs({ dataRepoRoot: server, remote: 'origin', sshArgs: [], networkTimeoutMs: 20_000, fetchSnapshots: opts.fetchSnapshots ?? true, classify: classifyGitNetworkError, ...(opts.mainBranch ? { mainBranch: opts.mainBranch } : {}) });
  const ledgerPath = () => path.join(stateDir(server), 'pushed-refs.json');

  it('an identical remote tag counts as pushed; a remote tag of the same name for another object is a conflict', async () => {
    await git(mac, [...C, 'tag', '-a', 'merged/x/2027-01-01T00-00-00-000Z', '-m', 'theirs', 'main']);
    await git(mac, ['push', '-q', 'origin', 'refs/tags/merged/x/2027-01-01T00-00-00-000Z']);
    await git(server, ['fetch', '-q', 'origin', 'refs/tags/merged/x/2027-01-01T00-00-00-000Z:refs/tags/merged/x/2027-01-01T00-00-00-000Z']);
    await git(mac, [...C, 'tag', '-a', 'discarded/y/2027-01-01T00-00-00-000Z', '-m', 'theirs', 'main']);
    await git(mac, ['push', '-q', 'origin', 'refs/tags/discarded/y/2027-01-01T00-00-00-000Z']);
    await git(server, [...C, 'tag', '-a', 'discarded/y/2027-01-01T00-00-00-000Z', '-m', 'ours, another object', 'main']);
    const theirs = (await remoteRefs()).get('refs/tags/discarded/y/2027-01-01T00-00-00-000Z');
    const r = await sync();
    expect(r.refs).toMatchObject({ pushed: 1, conflicted: 1, failed: 0 });
    expect((await remoteRefs()).get('refs/tags/discarded/y/2027-01-01T00-00-00-000Z')).toBe(theirs);
    expect((await pushedRefsFor(server, 'origin'))['refs/tags/merged/x/2027-01-01T00-00-00-000Z']).toBeDefined();
  });

  it('a remote pointed at another repository gets every branch and tag again', async () => {
    const tip = await commitOn(server, 'kessler', 'k');
    await git(server, [...C, 'tag', '-a', 'snap/spring', '-m', 'Spring', 'main']);
    await sync();
    const fresh = path.join(base, 'fresh.git');
    await git(base, ['init', '-q', '--bare', '-b', 'main', fresh]);
    await git(server, ['remote', 'set-url', 'origin', fresh]);
    const r = await sync();
    expect(r.outcome).toBe('pushed');
    expect(r.refs).toMatchObject({ pushed: 2, failed: 0, conflicted: 0 });
    expect((await git(fresh, ['rev-parse', 'refs/heads/kessler'])).trim()).toBe(tip);
    expect((await git(fresh, ['for-each-ref', '--format=%(refname)', 'refs/tags/'])).trim()).toBe('refs/tags/snap/spring');
  });

  it('a branch deleted on the remote by hand is sent again, then leased as before', async () => {
    const tip = await commitOn(server, 'brandt', 'b');
    await sync();
    await git(remote, ['update-ref', '-d', 'refs/heads/brandt']);
    const r = await sync();
    expect(r.refs).toMatchObject({ pushed: 1, failed: 0, conflicted: 0 });
    expect((await remoteRefs()).get('refs/heads/brandt')).toBe(tip);
    await discard(server, 'brandt');
    const again = await commitOn(server, 'brandt', 'reopened');
    expect((await sync()).refs).toMatchObject({ failed: 0, conflicted: 0 });
    expect((await remoteRefs()).get('refs/heads/brandt')).toBe(again);
  });

  it('a push the remote took but the ledger missed is recorded from the remote, so the next lease holds', async () => {
    await commitOn(server, 'vogel', 'one');
    await sync();
    const two = await commitOn(server, 'vogel', 'two');
    await git(server, ['push', '-q', 'origin', `${two}:refs/heads/vogel`]); // a crash after the push, before the ledger write
    expect((await sync()).refs).toMatchObject({ pushed: 0, failed: 0, conflicted: 0 });
    expect((await pushedRefsFor(server, 'origin'))['refs/heads/vogel']).toBe(two);
    await discard(server, 'vogel');
    const three = await commitOn(server, 'vogel', 'three');
    expect((await sync()).refs).toMatchObject({ failed: 0, conflicted: 0 });
    expect((await remoteRefs()).get('refs/heads/vogel')).toBe(three);
  });

  it('a remote branch identical to a local one this copy never pushed is not claimed (never deleted later)', async () => {
    const tip = await commitOn(server, 'shared', 's');
    await git(server, ['push', '-q', 'origin', 'shared']); // already there, pushed by hand
    expect((await sync()).refs).toMatchObject({ pushed: 0, failed: 0 });
    expect((await pushedRefsFor(server, 'origin'))['refs/heads/shared']).toBeUndefined();
    await discard(server, 'shared');
    const r = await sync();
    expect(r.refs).toMatchObject({ deleted: 0, failed: 0 });
    expect((await remoteRefs()).get('refs/heads/shared')).toBe(tip);
  });

  it('deletes a branch only while the kept tag is on the remote now, not because the ledger once said so', async () => {
    await commitOn(server, 'roth', 'r');
    const tag = 'discarded/roth/2027-01-01T00-00-00-000Z';
    await git(server, ['tag', tag, 'refs/heads/roth']);
    await sync(); // branch and tag pushed
    await git(remote, ['tag', '-d', tag]); // someone removes the tag on the remote
    const hook = path.join(remote, 'hooks', 'pre-receive');
    await writeFile(hook, '#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/tags/*) echo "no" >&2; exit 1 ;; esac; done\nexit 0\n');
    await chmod(hook, 0o755);
    await git(server, ['branch', '-D', 'roth']);
    const r = await sync();
    expect(r.refs).toMatchObject({ deleted: 0, kept: 1, failed: 1 });
    expect((await remoteRefs()).has('refs/heads/roth')).toBe(true);
  });

  it('an unreadable ledger is kept aside and reported; nothing is deleted on the remote', async () => {
    await commitOn(server, 'falk', 'f');
    await sync();
    await discard(server, 'falk');
    await writeFile(ledgerPath(), '{ not json');
    const r = await sync();
    expect(r.refs?.failed).toBe(1);
    expect(r.refs?.error).toMatch(/could not be read/);
    expect(r.refs?.deleted).toBe(0);
    expect((await remoteRefs()).has('refs/heads/falk')).toBe(true);
    expect((await readdir(path.dirname(ledgerPath()))).some((f) => f.startsWith('pushed-refs.json.unreadable-'))).toBe(true);
    expect((await sync()).refs).toMatchObject({ failed: 0 });
  });

  it('adopts an entry of the pre-review ledger only where the remote has that very SHA', async () => {
    const a = await commitOn(server, 'alpha', 'a');
    const b = await commitOn(server, 'beta', 'b');
    await git(server, ['push', '-q', 'origin', 'alpha', 'beta']);
    await mkdir(path.dirname(ledgerPath()), { recursive: true });
    await writeFile(ledgerPath(), JSON.stringify({ version: 1, remotes: { origin: { 'refs/heads/alpha': a, 'refs/heads/beta': a } } }));
    await sync();
    const now = await readPushedRefs(server);
    expect(now.remotes['origin']).toBeUndefined();
    const mine = now.remotes[await pushedRefsKey(server, 'origin')] ?? {};
    expect(mine['refs/heads/alpha']).toBe(a);
    expect(mine['refs/heads/beta']).toBeUndefined();
    expect(b).not.toBe(a);
  });

  it('a remote snapshot clashing with a local tag is a conflict; the other snapshots still come in', async () => {
    await git(mac, [...C, 'tag', '-a', 'snap/harvest', '-m', 'Harvest', 'main']);
    await git(mac, [...C, 'tag', '-a', 'snap/winter', '-m', 'Winter', 'main']);
    await git(mac, ['push', '-q', 'origin', 'refs/tags/snap/harvest', 'refs/tags/snap/winter']);
    await git(server, [...C, 'tag', '-a', 'snap/harvest', '-m', 'Our own harvest', 'main']);
    const r = await sync();
    expect(r.refs).toMatchObject({ fetched: 1, conflicted: 1, failed: 0 });
    expect(await git(server, ['for-each-ref', '--format=%(refname)', 'refs/tags/snap/winter'])).toBe('refs/tags/snap/winter');
    expect(await git(server, ['for-each-ref', 'refs/rootline-fetch/'])).toBe('');
  });

  it('a branch over 100 characters made outside the app is sent (Story 35.11)', async () => {
    const long = `a${'b'.repeat(150)}`;
    await commitOn(server, long, 'long');
    const r = await sync();
    expect(r.refs).toMatchObject({ conflicted: 0, pushed: 1 });
    expect((await remoteRefs()).has(`refs/heads/${long}`)).toBe(true);
  });

  it('a branch over 255 bytes is reported once as a name to change, never sent, and is no failure (review)', async () => {
    const long = `${'a'.repeat(200)}/${'b'.repeat(100)}`;
    await commitOn(server, long, 'long');
    const r = await sync();
    expect(r.refs).toMatchObject({ conflicted: 1, pushed: 0, failed: 0 });
    expect((await remoteRefs()).has(`refs/heads/${long}`)).toBe(false);
  });

  it('a branch name git does not accept is not sent, and is reported', async () => {
    const head = (await git(server, ['rev-parse', 'HEAD'])).trim();
    await git(server, ['update-ref', 'refs/heads/HEAD', head]);
    const r = await sync();
    expect(r.refs).toMatchObject({ conflicted: 1, pushed: 0 });
    expect((await remoteRefs()).has('refs/heads/HEAD')).toBe(false);
  });

  it('the branch main syncs on is never pushed as an ordinary branch', async () => {
    await commitOn(server, 'trunk', 't');
    const r = await refsOnly({ mainBranch: 'trunk' });
    expect(r).toMatchObject({ pushed: 0, failed: 0 });
    expect((await remoteRefs()).has('refs/heads/trunk')).toBe(false);
  });

  it('offline: only what was to be sent counts; nothing to send is no failure; shutdown with nothing new does not touch the network', async () => {
    await commitOn(server, 'offline-one', 'o');
    await sync();
    await chmod(remote, 0o000);
    expect(await refsOnly()).toMatchObject({ failed: 0 });
    expect(await refsOnly({ fetchSnapshots: false })).toEqual({ pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0, conflicted: 0 });
    await commitOn(server, 'offline-two', 'o2');
    expect(await refsOnly()).toMatchObject({ failed: 1 });
  });

  it('two runs at once keep both sets of entries', async () => {
    await commitOn(server, 'one', '1');
    await commitOn(server, 'two', '2');
    const [a, b] = await Promise.all([refsOnly(), refsOnly()]);
    expect(a.pushed + b.pushed).toBe(2);
    const mine = await pushedRefsFor(server, 'origin');
    expect(Object.keys(mine).sort()).toEqual(['refs/heads/one', 'refs/heads/two']);
  });

  it('a git error keeps stdout for the caller but never as an enumerable property (review 29.10, NFR21)', async () => {
    const err = await git(server, ['show', 'no-such-rev']).then(() => null, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(Object.keys(err!)).not.toContain('stdout');
    expect(typeof (err as unknown as { stdout: unknown }).stdout).toBe('string');
  });
});

describe('parsePushPorcelain', () => {
  it('reads each ref and whether the remote took it', () => {
    const out = parsePushPorcelain(['To /tmp/r.git', '*\trefs/heads/a:refs/heads/a\t[new branch]', '!\tabc123:refs/heads/b\t[rejected] (stale info)', '-\t:refs/heads/c\t[deleted]', '=\trefs/tags/snap/x:refs/tags/snap/x\t[up to date]', 'Done'].join('\n'));
    expect([...out]).toEqual([
      ['refs/heads/a', 'ok'],
      ['refs/heads/b', 'conflict'],
      ['refs/heads/c', 'ok'],
      ['refs/tags/snap/x', 'ok'],
    ]);
  });

  it('tells a refusal for other history from any other refusal (review 29.10)', () => {
    const out = parsePushPorcelain(
      [
        '!\tabc:refs/heads/a\t[rejected] (non-fast-forward)',
        '!\trefs/tags/snap/x:refs/tags/snap/x\t[rejected] (already exists)',
        '!\tabc:refs/heads/b\t[remote rejected] (pre-receive hook declined)',
        '!\tabc:refs/heads/c\t[rejected] (fetch first)',
      ].join('\n'),
    );
    expect(Object.fromEntries(out)).toEqual({ 'refs/heads/a': 'conflict', 'refs/tags/snap/x': 'conflict', 'refs/heads/b': 'failed', 'refs/heads/c': 'conflict' });
  });
});
