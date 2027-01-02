import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { aheadBehind, noUpstreamMessage, notLevelMessage, upstreamName, upstreamStatus, UpstreamFetchError } from './upstream.js';
import { copyTemplate, TEST_GIT, buildTemplate, type TemplateHandle } from './test-repo.js';

/**
 * The guard that allows the destructive blob clean-up: a clone may delete
 * only while it is level with its upstream. Real git over temp bare remotes
 * (plain paths), never a real remote.
 */

const commitFile = async (repo: string, name: string): Promise<string> => {
  await writeFile(path.join(repo, name), `${name}\n`);
  await git(repo, ['add', '-A']);
  await git(repo, [...TEST_GIT, 'commit', '-q', '-m', name]);
  return (await git(repo, ['rev-parse', 'HEAD'])).trim();
};

/** A clone of a bare remote with one commit, main tracking origin/main. Built once; each test copies it. */
let template: TemplateHandle | undefined;
beforeAll(async () => {
  template = await buildTemplate('ancestry-upstream-template-', async (dir) => {
    const remote = path.join(dir, 'remote.git');
    const clone = path.join(dir, 'clone');
    await git(dir, ['init', '-q', '--bare', '-b', 'main', remote]);
    await git(dir, ['clone', '-q', remote, clone]);
    await commitFile(clone, 'first.txt');
    await git(clone, ['push', '-q', '-u', 'origin', 'main']);
  });
});
afterAll(async () => {
  await template?.dispose();
});

let base: string;
let remote: string;
let clone: string;
beforeEach(async () => {
  base = await copyTemplate(template!.dir, 'ancestry-upstream-', async (dir) => {
    await git(path.join(dir, 'clone'), ['remote', 'set-url', 'origin', path.join(dir, 'remote.git')]);
  });
  remote = path.join(base, 'remote.git');
  clone = path.join(base, 'clone');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** A second clone that pushes a commit, so `clone` falls behind. */
const pushFromElsewhere = async (name: string): Promise<string> => {
  const other = path.join(base, 'other');
  await git(base, ['clone', '-q', remote, other]);
  const sha = await commitFile(other, name);
  await git(other, ['push', '-q', 'origin', 'main']);
  return sha;
};

describe('upstreamName (no network)', () => {
  it('a repo without remotes is the only clone', async () => {
    const lone = path.join(base, 'lone');
    await git(base, ['init', '-q', '-b', 'main', lone]);
    await commitFile(lone, 'a.txt');
    await expect(upstreamName(lone)).resolves.toEqual({ upstream: null, remotes: false });
    await expect(upstreamStatus(lone)).resolves.toEqual({ upstream: null, remotes: false });
  });

  it('answers the tracked branch and its remote', async () => {
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: 'origin/main', remote: 'origin' });
  });

  it('a remote name with a slash comes from git, not from splitting the upstream', async () => {
    await git(clone, ['remote', 'rename', 'origin', 'team/backup']);
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: 'team/backup/main', remote: 'team/backup' });
  });

  it('a detached HEAD with remotes is refused with a reason', async () => {
    await git(clone, ['checkout', '-q', '--detach', 'HEAD']);
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: null, remotes: true, reason: 'HEAD is detached (no branch to compare with its upstream)' });
    await expect(upstreamStatus(clone)).resolves.toEqual({ upstream: null, remotes: true, reason: 'HEAD is detached (no branch to compare with its upstream)' });
  });

  it('a detached HEAD without remotes is still the only clone', async () => {
    await git(clone, ['remote', 'remove', 'origin']);
    await git(clone, ['checkout', '-q', '--detach', 'HEAD']);
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: null, remotes: false });
  });

  it('a branch that tracks nothing is refused while remotes exist', async () => {
    await git(clone, ['checkout', '-q', '-b', 'untracked']);
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: null, remotes: true, reason: 'branch untracked does not track a remote branch' });
  });

  it('a branch that tracks a local branch (remote ".") is refused, not treated as level', async () => {
    await git(clone, ['checkout', '-q', '-b', 'follower', '--track', 'main']);
    await expect(upstreamName(clone)).resolves.toEqual({ upstream: null, remotes: true, reason: 'branch follower does not track a remote branch' });
    await expect(upstreamStatus(clone)).resolves.toMatchObject({ upstream: null, remotes: true });
  });

  it('a folder that is not a repo is an UpstreamFetchError (a refusal), not "no remotes"', async () => {
    const plain = await mkdtemp(path.join(tmpdir(), 'ancestry-upstream-plain-'));
    try {
      // The temp folder is not inside any repo, so `git remote` itself fails.
      const err = await upstreamName(plain).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamFetchError);
      expect((err as UpstreamFetchError).remote).toBeNull();
      expect((err as Error).message).toMatch(/^could not read this clone's remotes/);
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });
});

describe('upstreamStatus (fetches, then compares)', () => {
  it('level: nothing to push or pull', async () => {
    await expect(upstreamStatus(clone)).resolves.toEqual({ upstream: 'origin/main', level: true, ahead: 0, behind: 0 });
  });

  it('ahead: a local commit not pushed', async () => {
    await commitFile(clone, 'local.txt');
    await expect(upstreamStatus(clone)).resolves.toEqual({ upstream: 'origin/main', level: false, ahead: 1, behind: 0 });
  });

  it('behind: the fetch sees what another clone pushed (the tracking ref alone was stale)', async () => {
    await pushFromElsewhere('theirs.txt');
    // Without the fetch the clone would look level.
    await expect(aheadBehind(clone, 'origin/main')).resolves.toEqual({ ahead: 0, behind: 0 });
    await expect(upstreamStatus(clone)).resolves.toEqual({ upstream: 'origin/main', level: false, ahead: 0, behind: 1 });
  });

  it('ahead and behind at once', async () => {
    await pushFromElsewhere('theirs.txt');
    await commitFile(clone, 'mine.txt');
    await commitFile(clone, 'mine2.txt');
    await expect(upstreamStatus(clone)).resolves.toEqual({ upstream: 'origin/main', level: false, ahead: 2, behind: 1 });
  });

  it('a remote that cannot be fetched is an UpstreamFetchError naming the remote', async () => {
    await git(clone, ['remote', 'set-url', 'origin', path.join(base, 'gone.git')]);
    const err = await upstreamStatus(clone).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamFetchError);
    expect((err as UpstreamFetchError).remote).toBe('origin');
    expect((err as Error).message).toMatch(/^could not fetch origin to check this clone is up to date/);
  });

  it('a fetch that hangs is stopped at the bound and refused', async () => {
    // The local transport runs the configured upload-pack through a shell: make it stall.
    // Stall without answering; stderr to /dev/null so the stalled shell holds no pipe of ours once git is
    // stopped, and `:` (not upload-pack) swallows the repo path, so nothing runs after the folder is gone.
    await git(clone, ['config', 'remote.origin.uploadpack', 'exec 2>/dev/null; sleep 5; :']);
    const started = Date.now();
    const err = await upstreamStatus(clone, { fetchTimeoutMs: 300 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamFetchError);
    expect((err as UpstreamFetchError).remote).toBe('origin');
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('an upstream ref that cannot be read is an UpstreamFetchError', async () => {
    const err = await aheadBehind(clone, 'origin/no-such-branch').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamFetchError);
    expect((err as Error).message).toMatch(/^could not compare this clone with origin\/no-such-branch/);
  });
});

describe('refusal messages', () => {
  it('not level: names both directions only when they apply', () => {
    expect(notLevelMessage({ upstream: 'origin/main', ahead: 0, behind: 3 })).toBe(
      'this clone is 3 commit(s) behind and 0 ahead of origin/main: pull the 3 commit(s) origin/main has that this clone lacks. The clean-up only knows this clone\'s records, so every clone must have pushed its work first (nothing was deleted)',
    );
    const both = notLevelMessage({ upstream: 'origin/main', ahead: 2, behind: 1 });
    expect(both).toContain('pull the 1 commit(s) origin/main has that this clone lacks and push this clone\'s 2 local commit(s)');
    expect(notLevelMessage({ upstream: 'origin/main', ahead: 1, behind: 0 })).not.toContain('pull');
  });

  it('no upstream: says how to set one', () => {
    expect(noUpstreamMessage('HEAD is detached')).toBe(
      'this clone has remotes but HEAD is detached; set an upstream (git branch --set-upstream-to) so the clean-up can check other clones\' work is here (nothing was deleted)',
    );
  });
});
