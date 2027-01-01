import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';
import { syncWithRemote } from './sync.js';
import { parsePushPorcelain, readPushedRefs } from './sync-refs.js';
import { prepareDataRepo } from './prepare.js';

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
    expect((await readPushedRefs(server)).remotes['origin']?.['refs/heads/ai/claude/anna-keller-letters']).toBe(tip);
    expect((await sync()).refs).toEqual({ pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0 });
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
    expect(r.refs?.failed).toBe(1);
    expect(r.refs?.error).toMatch(/refused/);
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
    expect(r.refs).toMatchObject({ pushed: 2, failed: 1 });
    expect((await remoteRefs()).get('refs/heads/leased')).toBe(reopened);
    expect((await remoteRefs()).get('refs/heads/dev')).toBe(theirs);
    // A later run tries again, and still refuses.
    expect((await sync()).refs?.failed).toBe(1);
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
    expect((await readPushedRefs(server)).remotes['origin']?.['refs/heads/ai/claude/keller']).toBeUndefined();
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
});

describe('parsePushPorcelain', () => {
  it('reads each ref and whether the remote took it', () => {
    const out = parsePushPorcelain(['To /tmp/r.git', '*\trefs/heads/a:refs/heads/a\t[new branch]', '!\tabc123:refs/heads/b\t[rejected] (stale info)', '-\t:refs/heads/c\t[deleted]', '=\trefs/tags/snap/x:refs/tags/snap/x\t[up to date]', 'Done'].join('\n'));
    expect([...out]).toEqual([
      ['refs/heads/a', true],
      ['refs/heads/b', false],
      ['refs/heads/c', true],
      ['refs/tags/snap/x', true],
    ]);
  });
});
