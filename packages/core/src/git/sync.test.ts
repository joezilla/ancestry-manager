import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from '../index-db/database.js';
import { git } from './exec.js';
import { catchUpIndex, classifyGitNetworkError, readIndexHead, refreshIndexForPaths, syncWithRemote } from './sync.js';
import { prepareDataRepo, testRemoteAccess, validateRemoteUrl } from './prepare.js';

/** Story 28.5 — sync with a remote (temp bare repos over plain paths). */
const ID = { name: 'Server', email: 'server@example.invalid' };
const C = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

function noteFile(id: string, title: string): string {
  return `---\nid: ${id}\ntype: place\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\nname: ${title}\n---\n\nbody\n`;
}

describe('syncWithRemote', () => {
  let base: string;
  let remote: string;
  let server: string;
  let mac: string;
  let index: IndexDatabase;

  const commitNote = async (repo: string, id: string, title: string): Promise<void> => {
    await mkdir(path.join(repo, 'places'), { recursive: true });
    await writeFile(path.join(repo, 'places', `${id}.md`), noteFile(id, title));
    await git(repo, ['add', '-A']);
    await git(repo, [...C, 'commit', '-q', '-m', `note ${title}`]);
  };

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'ancestry-sync-'));
    remote = path.join(base, 'remote.git');
    server = path.join(base, 'server');
    mac = path.join(base, 'mac');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    await prepareDataRepo({ mode: 'empty', dir: server, remoteUrl: remote, identity: ID });
    index = await IndexDatabase.openInMemory();
    expect((await syncWithRemote({ dataRepoRoot: server, index, identity: ID })).outcome).toBe('pushed');
    await git(base, ['clone', '-q', remote, mac]);
  });
  afterEach(async () => {
    index.close();
    await rm(base, { recursive: true, force: true });
  });

  it('up to date, then pushes when ahead', async () => {
    expect((await syncWithRemote({ dataRepoRoot: server, index })).outcome).toBe('up-to-date');
    await commitNote(server, 'PL-01AAAAAAAAAAAAAAAAAAAAAAAA', 'one');
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(r).toMatchObject({ outcome: 'pushed', pushed: true, ahead: 0 });
    expect(await git(remote, ['log', '--oneline', 'main'])).toContain('note one');
  });

  it('fast-forwards when only the remote moved, and the index follows', async () => {
    await commitNote(mac, 'PL-01BBBBBBBBBBBBBBBBBBBBBBBB', 'from the mac');
    await git(mac, ['push', '-q', 'origin', 'main']);
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(r).toMatchObject({ outcome: 'pulled', pulled: 1 });
    const row = index.db.prepare('SELECT id FROM entities WHERE id = ?').get('PL-01BBBBBBBBBBBBBBBBBBBBBBBB');
    expect(row).toBeTruthy();
    expect(await readIndexHead(server)).toBe((await git(server, ['rev-parse', 'HEAD'])).trim());
    // A deletion on the Mac removes the row.
    await git(mac, ['rm', '-q', 'places/PL-01BBBBBBBBBBBBBBBBBBBBBBBB.md']);
    await git(mac, [...C, 'commit', '-q', '-m', 'rm']);
    await git(mac, ['push', '-q', 'origin', 'main']);
    await syncWithRemote({ dataRepoRoot: server, index });
    expect(index.db.prepare('SELECT id FROM entities WHERE id = ?').get('PL-01BBBBBBBBBBBBBBBBBBBBBBBB')).toBeUndefined();
  });

  it('makes a merge commit (never a rebase) when both moved, and pushes', async () => {
    await commitNote(server, 'PL-01CCCCCCCCCCCCCCCCCCCCCCCC', 'server side');
    const serverSha = (await git(server, ['rev-parse', 'HEAD'])).trim();
    await commitNote(mac, 'PL-01DDDDDDDDDDDDDDDDDDDDDDDD', 'mac side');
    await git(mac, ['push', '-q', 'origin', 'main']);
    const r = await syncWithRemote({ dataRepoRoot: server, index, identity: ID });
    expect(r).toMatchObject({ outcome: 'merged', pushed: true, pulled: 1 });
    const msg = await git(server, ['log', '-1', '--format=%B']);
    expect(msg).toContain('Ancestry-Sync: merge');
    expect(await git(server, ['log', '-1', '--format=%an'])).toBe('Server');
    // The server's own commit keeps its SHA (no rebase).
    expect(await git(server, ['merge-base', '--is-ancestor', serverSha, 'HEAD']).then(() => true)).toBe(true);
    expect(index.db.prepare('SELECT id FROM entities WHERE id = ?').get('PL-01DDDDDDDDDDDDDDDDDDDDDDDD')).toBeTruthy();
  });

  it('a conflict aborts the merge, keeps local commits and reports it', async () => {
    await commitNote(server, 'PL-01EEEEEEEEEEEEEEEEEEEEEEEE', 'server title');
    await commitNote(mac, 'PL-01EEEEEEEEEEEEEEEEEEEEEEEE', 'mac title');
    await git(mac, ['push', '-q', 'origin', 'main']);
    const head = (await git(server, ['rev-parse', 'HEAD'])).trim();
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(r.outcome).toBe('conflict');
    expect(r.error).toMatch(/nothing was lost/);
    expect((await git(server, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    expect(await git(server, ['status', '--porcelain'])).toBe('');
    expect(await readFile(path.join(server, 'places', 'PL-01EEEEEEEEEEEEEEEEEEEEEEEE.md'), 'utf8')).toContain('server title');
  });

  it('a dirty tree blocks a pull', async () => {
    await commitNote(mac, 'PL-01FFFFFFFFFFFFFFFFFFFFFFFF', 'mac');
    await git(mac, ['push', '-q', 'origin', 'main']);
    await commitNote(server, 'PL-01GGGGGGGGGGGGGGGGGGGGGGGG', 'x');
    await writeFile(path.join(server, 'places', 'PL-01GGGGGGGGGGGGGGGGGGGGGGGG.md'), 'changed');
    expect((await syncWithRemote({ dataRepoRoot: server, index })).outcome).toBe('blocked');
  });

  it('retries once when the push is rejected because the remote moved meanwhile', async () => {
    await commitNote(server, 'PL-01HHHHHHHHHHHHHHHHHHHHHHHH', 'server');
    // A pre-push hook makes the Mac push first, once: the server's first push is then rejected.
    const marker = path.join(base, 'raced');
    const hook = path.join(server, '.git', 'hooks', 'pre-push');
    await writeFile(hook, `#!/bin/sh\nif [ ! -f "${marker}" ]; then\n  touch "${marker}"\n  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX GIT_QUARANTINE_PATH\n  cd "${mac}" && git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m race && git push -q origin main\nfi\nexit 0\n`, { mode: 0o755 });
    const r = await syncWithRemote({ dataRepoRoot: server, index, identity: ID });
    expect(r).toMatchObject({ outcome: 'merged', pushed: true });
    expect(await git(remote, ['log', '--format=%s', 'main'])).toContain('race');
  });

  it('a commit landing during the push stays local and goes next time (Story 35.4, I-4)', async () => {
    await commitNote(server, 'PL-01HJHJHJHJHJHJHJHJHJHJHJHJ', 'pushed');
    const pushedSha = (await git(server, ['rev-parse', 'HEAD'])).trim();
    // A pre-push hook lands a commit on the server's main while git pushes the sha it resolved before.
    const marker = path.join(base, 'landed');
    const hook = path.join(server, '.git', 'hooks', 'pre-push');
    await writeFile(hook, `#!/bin/sh\nif [ ! -f "${marker}" ]; then\n  touch "${marker}"\n  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX GIT_QUARANTINE_PATH\n  cd "${server}" && git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m landed-mid-push\nfi\nexit 0\n`, { mode: 0o755 });
    const first = await syncWithRemote({ dataRepoRoot: server, index, identity: ID });
    expect(first).toMatchObject({ outcome: 'pushed', pushed: true, ahead: 1 });
    expect((await git(remote, ['rev-parse', 'main'])).trim()).toBe(pushedSha);
    // What was recorded as pushed is what was pushed, not the commit that landed meanwhile.
    expect((await git(server, ['rev-parse', 'refs/remotes/origin/main'])).trim()).toBe(pushedSha);
    const second = await syncWithRemote({ dataRepoRoot: server, index, identity: ID });
    expect(second).toMatchObject({ outcome: 'pushed', pushed: true });
    expect(await git(remote, ['log', '-1', '--format=%s', 'main'])).toContain('landed-mid-push');
  });

  it('review 35.4: "ahead" after a push counts against the pushed sha, not a tracking ref that could not be updated', async () => {
    // No fetch refspec, so git's push leaves the tracking ref alone; a lock taken during the push
    // then makes the app's own update of it fail.
    await git(server, ['config', '--unset-all', 'remote.origin.fetch']);
    await commitNote(server, 'PL-01KKKKKKKKKKKKKKKKKKKKKKKK', 'pushed');
    const pushedSha = (await git(server, ['rev-parse', 'HEAD'])).trim();
    const lock = path.join(server, '.git', 'refs', 'remotes', 'origin', 'main.lock');
    const hook = path.join(server, '.git', 'hooks', 'pre-push');
    await writeFile(hook, `#!/bin/sh\ntouch "${lock}"\nexit 0\n`, { mode: 0o755 });
    const r = await syncWithRemote({ dataRepoRoot: server, index, identity: ID });
    expect(r).toMatchObject({ outcome: 'pushed', pushed: true, ahead: 0 });
    expect((await git(remote, ['rev-parse', 'main'])).trim()).toBe(pushedSha);
    await rm(lock);
    await rm(hook);
    expect(await syncWithRemote({ dataRepoRoot: server, index, identity: ID })).toMatchObject({ outcome: 'up-to-date', ahead: 0, behind: 0 });
    expect((await git(server, ['rev-parse', 'refs/remotes/origin/main'])).trim()).toBe(pushedSha);
  });

  it('a moved entity file keeps its entity (deletes run first, by path)', async () => {
    const id = 'PL-01NNNNNNNNNNNNNNNNNNNNNNNN';
    await commitNote(mac, id, 'flat');
    await git(mac, ['push', '-q', 'origin', 'main']);
    await syncWithRemote({ dataRepoRoot: server, index });
    await mkdir(path.join(mac, 'places', 'N'), { recursive: true });
    await git(mac, ['mv', `places/${id}.md`, `places/N/${id}.md`]);
    await git(mac, [...C, 'commit', '-q', '-m', 'bucket']);
    await git(mac, ['push', '-q', 'origin', 'main']);
    await syncWithRemote({ dataRepoRoot: server, index });
    expect(index.db.prepare('SELECT file_path FROM entities WHERE id = ?').get(id)).toEqual({ file_path: `places/N/${id}.md` });
  });

  it('a rewritten remote history is never merged back in', async () => {
    await commitNote(mac, 'PL-01PPPPPPPPPPPPPPPPPPPPPPPP', 'kept');
    await git(mac, ['push', '-q', 'origin', 'main']);
    await syncWithRemote({ dataRepoRoot: server, index });
    // Rewrite: a brand new root commit force-pushed to main.
    await git(mac, ['checkout', '-q', '--orphan', 'fresh']);
    await git(mac, [...C, 'commit', '-q', '--allow-empty', '-m', 'rewritten']);
    await git(mac, ['push', '-q', '-f', 'origin', 'fresh:main']);
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(r.outcome).toBe('blocked');
    expect(r.error).toMatch(/rewritten/);
    expect(await git(remote, ['log', '--format=%s', 'main'])).toBe('rewritten');
  });

  it('refuses to sync a checkout that is not on main', async () => {
    await git(server, ['checkout', '-q', '-b', 'feature']);
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(r.outcome).toBe('blocked');
    expect(r.error).toMatch(/not on the main branch/);
  });

  it('a pull notifies committed-write listeners (UI, caches) with the changed entities', async () => {
    const { onCommitted } = await import('../transaction/commit-listeners.js');
    const seen: string[] = [];
    const off = onCommitted(server, (info) => seen.push(`${info.operation}:${info.changes.map((c) => c.id).join(',')}`));
    await commitNote(mac, 'PL-01QQQQQQQQQQQQQQQQQQQQQQQQ', 'q');
    await git(mac, ['push', '-q', 'origin', 'main']);
    await syncWithRemote({ dataRepoRoot: server, index });
    off();
    expect(seen).toEqual(['git-sync:PL-01QQQQQQQQQQQQQQQQQQQQQQQQ']);
  });

  it('no origin remote → no-remote; unreachable remote → offline', async () => {
    const lone = path.join(base, 'lone');
    await prepareDataRepo({ mode: 'empty', dir: lone, identity: ID });
    expect((await syncWithRemote({ dataRepoRoot: lone, index })).outcome).toBe('no-remote');
    await git(server, ['remote', 'set-url', 'origin', path.join(base, 'missing.git')]);
    const r = await syncWithRemote({ dataRepoRoot: server, index });
    expect(['offline', 'auth-failed']).toContain(r.outcome);
    expect(r.error).not.toContain(base); // no paths or raw stderr
  });
});

describe('refreshIndexForPaths / catchUpIndex', () => {
  it('rebuilds a fresh index, then refreshes only changes', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'ancestry-catchup-'));
    try {
      const repo = path.join(base, 'repo');
      await prepareDataRepo({ mode: 'empty', dir: repo, identity: ID });
      await mkdir(path.join(repo, 'places'));
      await writeFile(path.join(repo, 'places', 'PL-01KKKKKKKKKKKKKKKKKKKKKKKK.md'), noteFile('PL-01KKKKKKKKKKKKKKKKKKKKKKKK', 'k'));
      await git(repo, ['add', '-A']);
      await git(repo, [...C, 'commit', '-q', '-m', 'k']);
      const index = await IndexDatabase.openInMemory();
      try {
        expect(await catchUpIndex(index, repo)).toEqual({ action: 'rebuilt' });
        expect(await catchUpIndex(index, repo)).toEqual({ action: 'none' });
        await writeFile(path.join(repo, 'places', 'PL-01MMMMMMMMMMMMMMMMMMMMMMMM.md'), noteFile('PL-01MMMMMMMMMMMMMMMMMMMMMMMM', 'm'));
        await git(repo, ['add', '-A']);
        await git(repo, [...C, 'commit', '-q', '-m', 'm']);
        expect(await catchUpIndex(index, repo)).toEqual({ action: 'refreshed', paths: 1 });
        expect(index.db.prepare('SELECT COUNT(*) AS n FROM entities').get()).toEqual({ n: 2 });
        const r = await refreshIndexForPaths(index, repo, ['README.md', 'places/README.md', 'staging-notes.txt']);
        expect(r).toMatchObject({ upserted: 0, deleted: 0 });
      } finally {
        index.close();
      }
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe('prepareDataRepo / testRemoteAccess', () => {
  let base: string;
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'ancestry-prepare-'));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('clones (also an empty remote), adopts an existing checkout, refuses the wrong folders', async () => {
    const remote = path.join(base, 'r.git');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    const progress: string[] = [];
    const a = await prepareDataRepo({ mode: 'clone', dir: path.join(base, 'a'), remoteUrl: remote, identity: ID, onProgress: (p) => progress.push(p.step) });
    expect(a.head).toMatch(/^[0-9a-f]{40}$/);
    expect(progress).toContain('clone');
    await git(path.join(base, 'a'), ['push', '-q', 'origin', 'main']);
    const b = await prepareDataRepo({ mode: 'clone', dir: path.join(base, 'b'), remoteUrl: remote, identity: ID });
    expect(b.head).toBe(a.head);
    expect((await prepareDataRepo({ mode: 'existing', dir: path.join(base, 'b'), identity: ID })).remoteUrl).toBe(remote);
    await expect(prepareDataRepo({ mode: 'clone', dir: path.join(base, 'b'), remoteUrl: remote, identity: ID })).rejects.toThrow(/not empty/);
    await mkdir(path.join(base, 'plain'));
    await expect(prepareDataRepo({ mode: 'existing', dir: path.join(base, 'plain'), identity: ID })).rejects.toThrow(/not a git checkout/);
    await prepareDataRepo({ mode: 'empty', dir: path.join(base, 'e'), identity: ID });
    await expect(prepareDataRepo({ mode: 'existing', dir: path.join(base, 'e'), identity: ID })).rejects.toThrow(/no "origin" remote/);
    await git(base, ['clone', '-q', '--depth', '1', `file://${remote}`, path.join(base, 'shallow')]);
    await expect(prepareDataRepo({ mode: 'existing', dir: path.join(base, 'shallow'), identity: ID })).rejects.toThrow(/shallow/);
  });

  it('testRemoteAccess proves read and write and leaves no probe ref', async () => {
    const remote = path.join(base, 'r.git');
    await git(base, ['init', '-q', '--bare', '-b', 'main', remote]);
    expect(await testRemoteAccess(remote)).toEqual({ read: true, write: true, empty: true, hasMain: false });
    expect(await git(remote, ['for-each-ref'])).toBe('');
    const missing = await testRemoteAccess(path.join(base, 'nope.git'));
    expect(missing.read).toBe(false);
    expect(missing.error).toBeTruthy();
  });

  it('remote addresses: ssh only (https refused with a hint)', () => {
    expect(validateRemoteUrl('git@github.com:me/tree.git')).toBe('git@github.com:me/tree.git');
    expect(() => validateRemoteUrl('https://github.com/me/tree.git')).toThrow(/SSH address/);
    expect(() => validateRemoteUrl('not a url')).toThrow();
  });

  it('classifies errors without echoing them', () => {
    expect(classifyGitNetworkError(new Error('git@github.com: Permission denied (publickey).')).outcome).toBe('auth-failed');
    expect(classifyGitNetworkError(new Error('ssh: Could not resolve host: github.com')).outcome).toBe('offline');
    expect(classifyGitNetworkError(new Error('Host key verification failed.')).error).toMatch(/host key/);
  });
});
