import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { git } from '../git/exec.js';
import { copyTemplate, TEST_GIT, buildTemplate, type TemplateHandle } from '../git/test-repo.js';
import { remoteTipsForGc, remoteTipsUnreadMessage } from './remote-tips.js';

/**
 * Blob GC reads every branch and tag on the upstream's remote, including tips
 * this clone lacks (another copy's branch), so a file used only there is not
 * deleted. Real git over temp bare remotes (plain paths).
 */

const commitFile = async (repo: string, name: string): Promise<string> => {
  await writeFile(path.join(repo, name), `${name}\n`);
  await git(repo, ['add', '-A']);
  await git(repo, [...TEST_GIT, 'commit', '-q', '-m', name]);
  return (await git(repo, ['rev-parse', 'HEAD'])).trim();
};
const refs = async (repo: string, prefix: string): Promise<string[]> =>
  (await git(repo, ['for-each-ref', '--format=%(refname)', prefix])).split('\n').filter(Boolean);

/** A bare remote, this clone (main tracks origin/main) and another copy; built once, copied per test. */
let template: TemplateHandle | undefined;
beforeAll(async () => {
  template = await buildTemplate('ancestry-remote-tips-template-', async (dir) => {
    const r = path.join(dir, 'remote.git');
    await git(dir, ['init', '-q', '--bare', '-b', 'main', r]);
    await git(dir, ['clone', '-q', r, path.join(dir, 'clone')]);
    await commitFile(path.join(dir, 'clone'), 'first.txt');
    await git(path.join(dir, 'clone'), ['push', '-q', '-u', 'origin', 'main']);
    await git(dir, ['clone', '-q', r, path.join(dir, 'other')]);
  });
});
afterAll(async () => {
  await template?.dispose();
});

let base: string;
let remote: string;
let clone: string;
let other: string;
beforeEach(async () => {
  base = await copyTemplate(template!.dir, 'ancestry-remote-tips-', async (dir) => {
    for (const repo of ['clone', 'other']) await git(path.join(dir, repo), ['remote', 'set-url', 'origin', path.join(dir, 'remote.git')]);
  });
  remote = path.join(base, 'remote.git');
  clone = path.join(base, 'clone');
  other = path.join(base, 'other');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('remoteTipsForGc', () => {
  it('no upstream: nothing to read, no remote, release is harmless', async () => {
    await git(clone, ['remote', 'remove', 'origin']);
    const r = await remoteTipsForGc(clone);
    expect(r).toMatchObject({ tips: [], unread: 0, remote: null });
    await expect(r.release()).resolves.toBeUndefined();
  });

  it('tips this clone has already: answered, nothing fetched into the private namespace', async () => {
    const main = (await git(clone, ['rev-parse', 'HEAD'])).trim();
    const r = await remoteTipsForGc(clone);
    expect(r).toMatchObject({ tips: [main], unread: 0, remote: 'origin' });
    expect(await refs(clone, 'refs/rootline-gc/')).toEqual([]);
    await r.release();
  });

  it('a branch and an annotated tag only on the remote are brought in privately, answered, and released again', async () => {
    await git(other, ['checkout', '-q', '-b', 'ai/claude/reppot-letters']);
    const branchTip = await commitFile(other, 'letters.txt');
    await git(other, ['checkout', '-q', 'main']);
    await commitFile(other, 'snapshot-base.txt');
    await git(other, [...TEST_GIT, 'tag', '-a', 'snap/before-census', '-m', 'Before the census']);
    const tagObject = (await git(other, ['rev-parse', 'refs/tags/snap/before-census'])).trim();
    await git(other, ['push', '-q', 'origin', 'ai/claude/reppot-letters', 'refs/tags/snap/before-census']);
    const branchesBefore = await refs(clone, 'refs/heads/');

    const r = await remoteTipsForGc(clone);
    expect(r.remote).toBe('origin');
    expect(r.unread).toBe(0);
    expect(r.tips).toEqual(expect.arrayContaining([branchTip, tagObject]));
    // Readable here now (the audit reads each tip like a local branch)…
    await expect(git(clone, ['cat-file', '-t', branchTip])).resolves.toBe('commit');
    await expect(git(clone, ['cat-file', '-t', tagObject])).resolves.toBe('tag');
    // …through private refs only: no new branch or tag in this clone.
    expect((await refs(clone, 'refs/rootline-gc/')).length).toBe(2);
    expect(await refs(clone, 'refs/heads/')).toEqual(branchesBefore);
    expect(await refs(clone, 'refs/tags/')).toEqual([]);

    await r.release();
    expect(await refs(clone, 'refs/rootline-gc/')).toEqual([]);
  });

  it('two callers at once use separate namespaces: one release leaves the other’s refs', async () => {
    await git(other, ['checkout', '-q', '-b', 'shared-work']);
    await commitFile(other, 'w.txt');
    await git(other, ['push', '-q', 'origin', 'shared-work']);
    const a = await remoteTipsForGc(clone);
    // The first call fetched shared-work's commit, so the second lacks only the new branch's.
    await git(other, ['checkout', '-q', '-b', 'second-work']);
    await commitFile(other, 'w2.txt');
    await git(other, ['push', '-q', 'origin', 'second-work']);
    const b = await remoteTipsForGc(clone);
    expect((await refs(clone, 'refs/rootline-gc/')).length).toBe(2);
    await a.release();
    expect((await refs(clone, 'refs/rootline-gc/')).length).toBe(1);
    await b.release();
    expect(await refs(clone, 'refs/rootline-gc/')).toEqual([]);
  });

  it('a remote that cannot be listed throws (the caller refuses; nothing to release)', async () => {
    await git(clone, ['remote', 'set-url', 'origin', path.join(base, 'gone.git')]);
    await expect(remoteTipsForGc(clone)).rejects.toThrow();
    expect(await refs(clone, 'refs/rootline-gc/')).toEqual([]);
  });

  it('a listing that hangs is stopped at the bound', async () => {
    // Stall without answering; stderr to /dev/null so the stalled shell holds no pipe of ours once git is
    // stopped, and `:` (not upload-pack) swallows the repo path, so nothing runs after the folder is gone.
    await git(clone, ['config', 'remote.origin.uploadpack', 'exec 2>/dev/null; sleep 5; :']);
    const started = Date.now();
    await expect(remoteTipsForGc(clone, { timeoutMs: 300 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('a failed fetch of missing tips removes the private refs it made and throws', async () => {
    await git(other, ['checkout', '-q', '-b', 'only-there']);
    await commitFile(other, 'o.txt');
    await git(other, ['push', '-q', 'origin', 'only-there']);
    // ls-remote still works (refs are read); the fetch's pack can't be built.
    const obj = (await git(remote, ['rev-parse', 'refs/heads/only-there'])).trim();
    await rm(path.join(remote, 'objects', obj.slice(0, 2), obj.slice(2)), { force: true });
    await expect(remoteTipsForGc(clone)).rejects.toThrow();
    expect(await refs(clone, 'refs/rootline-gc/')).toEqual([]);
  });
});

describe('remoteTipsUnreadMessage', () => {
  it('counts in words and names the remote', () => {
    expect(remoteTipsUnreadMessage(1, 'origin')).toBe(
      '1 branch or tag on origin could not be read here, so files used only there would look unused. Check that this copy can fetch from origin, then try again (nothing was deleted)',
    );
    expect(remoteTipsUnreadMessage(3, null)).toMatch(/^3 branches or tags on the remote could not be read here/);
  });
});
