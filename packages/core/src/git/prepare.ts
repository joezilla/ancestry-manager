import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { repoStateDir } from '../config/paths.js';
import { git, gitEnv } from './exec.js';
import { classifyGitNetworkError, isGitWorkTree } from './sync.js';

/**
 * Story 28.5 — get the server's data repo ready (used by the first-run setup,
 * 28.6; server-deployment-spec §6): clone from GitHub, adopt an existing
 * checkout, or start an empty archive. Plus a connection test that proves read
 * AND write access before anything is configured.
 */

export class PrepareRepoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrepareRepoError';
  }
}

export interface PrepareProgress {
  step: 'clone' | 'init' | 'check';
  message: string;
  done?: number;
  total?: number;
}

export interface PrepareRepoOptions {
  mode: 'clone' | 'existing' | 'empty';
  dir: string;
  remoteUrl?: string;
  sshCommand?: string | null;
  identity: { name: string; email: string };
  branch?: string;
  onProgress?: (p: PrepareProgress) => void;
  networkTimeoutMs?: number;
}

/** A remote URL the server can use: ssh (`git@host:owner/repo.git`, `ssh://…`) or a local path / `file://` (tests). */
export function validateRemoteUrl(url: string): string {
  const u = url.trim();
  if (/^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+$/.test(u) || /^ssh:\/\/[^\s]+$/.test(u) || /^file:\/\//.test(u) || path.isAbsolute(u)) return u;
  if (/^https?:\/\//.test(u)) throw new PrepareRepoError('use the SSH address (git@github.com:owner/repo.git); the server signs in with a deploy key, not a password');
  throw new PrepareRepoError('that does not look like a git remote address (git@github.com:owner/repo.git)');
}

/**
 * 28.6 review: a `.git` without any commit (a setup interrupted after `git init`) and a stale
 * `.clone-*` folder are leftovers, not data: remove them so the folder counts as empty again.
 */
async function dropLeftovers(dir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const n of names) if (n.startsWith('.clone-')) await rm(path.join(dir, n), { recursive: true, force: true });
  if (names.includes('.git')) {
    const others = names.filter((n) => n !== '.git' && n !== path.basename(repoStateDir(dir)) && !n.startsWith('.clone-'));
    const hasCommit = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then(() => true, () => false);
    if (!hasCommit && others.length === 0) await rm(path.join(dir, '.git'), { recursive: true, force: true });
  }
}

async function isEmptyDir(dir: string): Promise<boolean> {
  try {
    // The repo's own state folder (it may hold the server lock) doesn't count.
    const own = path.basename(repoStateDir(dir));
    // A leftover `.clone-*` from an interrupted clone doesn't count either (it is removed on the next clone).
    return (await readdir(dir)).filter((n) => n !== own && !n.startsWith('.clone-')).length === 0;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw err;
  }
}

function sshArgs(sshCommand: string | null | undefined): string[] {
  return sshCommand ? ['-c', `core.sshCommand=${sshCommand}`] : [];
}

/** `git clone --progress`, parsing "Receiving objects: 45% (450/1000)" into progress events. */
function cloneWithProgress(args: string[], cwd: string, timeoutMs: number, onProgress?: (p: PrepareProgress) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env: gitEnv(), stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stderr.on('data', (buf: Buffer) => {
      const text = buf.toString();
      stderr = (stderr + text).slice(-8000);
      for (const part of text.split(/[\r\n]/)) {
        const m = /^(Receiving objects|Resolving deltas|Counting objects|Checking out files|Updating files):\s+\d+% \((\d+)\/(\d+)\)/.exec(part.trim());
        if (m) onProgress?.({ step: 'clone', message: m[1] as string, done: Number(m[2]), total: Number(m[3]) });
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`git clone failed (exit ${code ?? signal}):\n${stderr}`));
    });
  });
}

export async function prepareDataRepo(opts: PrepareRepoOptions): Promise<{ mode: PrepareRepoOptions['mode']; head: string | null; remoteUrl: string | null }> {
  const dir = path.resolve(opts.dir);
  const branch = opts.branch ?? 'main';
  const ssh = sshArgs(opts.sshCommand);
  const id = ['-c', `user.name=${opts.identity.name}`, '-c', `user.email=${opts.identity.email}`];

  if (opts.mode === 'clone') {
    if (!opts.remoteUrl) throw new PrepareRepoError('a remote address is needed to clone');
    const url = validateRemoteUrl(opts.remoteUrl);
    await dropLeftovers(dir);
    if (!(await isEmptyDir(dir))) throw new PrepareRepoError(`${dir} is not empty; choose "use the existing folder" or empty it first`);
    await mkdir(dir, { recursive: true });
    for (const n of await readdir(dir)) if (n.startsWith('.clone-')) await rm(path.join(dir, n), { recursive: true, force: true });
    // 28.5 review: clone the main branch (the server syncs main); refuse a remote without one.
    let heads = '';
    try {
      heads = await git(dir, [...ssh, 'ls-remote', '--heads', url], { timeoutMs: opts.networkTimeoutMs ?? 60_000 });
    } catch (err) {
      throw new PrepareRepoError(`the clone failed: ${classifyGitNetworkError(err).error}`);
    }
    const hasBranch = new RegExp(`\\trefs/heads/${branch}$`, 'm').test(heads);
    if (heads.trim() !== '' && !hasBranch) throw new PrepareRepoError(`the remote has no "${branch}" branch; the server keeps "${branch}" in sync (rename the default branch on GitHub first)`);
    // Clone into a temp folder inside it, then move the contents in: /data may be a mount point.
    const tmp = path.join(dir, `.clone-${randomBytes(4).toString('hex')}`);
    opts.onProgress?.({ step: 'clone', message: 'Cloning' });
    try {
      await cloneWithProgress([...ssh, 'clone', '--progress', '--no-tags', ...(hasBranch ? ['--branch', branch] : []), url, tmp], dir, opts.networkTimeoutMs ?? 30 * 60_000, opts.onProgress);
    } catch (err) {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      const c = classifyGitNetworkError(err);
      throw new PrepareRepoError(`the clone failed: ${c.error}`);
    }
    const { rename } = await import('node:fs/promises');
    const moved: string[] = [];
    try {
      // `.git` last: until it is in place the folder doesn't count as a checkout (a crash mid-move is retried).
      const names = (await readdir(tmp)).sort((a, b) => (a === '.git' ? 1 : b === '.git' ? -1 : 0));
      for (const name of names) {
        await rename(path.join(tmp, name), path.join(dir, name));
        moved.push(name);
      }
    } catch (err) {
      for (const name of moved) await rm(path.join(dir, name), { recursive: true, force: true }).catch(() => undefined);
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      throw new PrepareRepoError(`the clone could not be moved into place (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
    }
    await rm(tmp, { recursive: true, force: true });
    // An empty remote clones with no branch: start main with a first commit.
    const head = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '');
    if (!head) {
      await git(dir, ['checkout', '-q', '-b', branch]).catch(() => '');
      await git(dir, [...id, 'commit', '-q', '--allow-empty', '-m', 'Start the archive']);
    }
    if (ssh.length > 0) await git(dir, ['config', 'core.sshCommand', opts.sshCommand as string]);
    return { mode: 'clone', head: (await git(dir, ['rev-parse', 'HEAD'])).trim(), remoteUrl: url };
  }

  if (opts.mode === 'existing') {
    if (!(await isGitWorkTree(dir))) throw new PrepareRepoError(`${dir} is not a git checkout`);
    if ((await git(dir, ['rev-parse', '--is-shallow-repository'])).trim() === 'true') throw new PrepareRepoError(`${dir} is a shallow clone; the archive needs its full history (clone it again without --depth)`);
    const remotes = (await git(dir, ['remote'])).split('\n').map((s) => s.trim());
    const remoteUrl = remotes.includes('origin') ? (await git(dir, ['remote', 'get-url', 'origin'])).trim() : null;
    if (!remoteUrl) throw new PrepareRepoError(`${dir} has no "origin" remote; add one (git remote add origin git@github.com:owner/repo.git)`);
    try {
      validateRemoteUrl(remoteUrl);
    } catch {
      throw new PrepareRepoError('the checkout\'s "origin" is not an SSH address; set it with: git remote set-url origin git@github.com:owner/repo.git');
    }
    const onBranch = (await git(dir, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim();
    if (onBranch !== `refs/heads/${branch}`) throw new PrepareRepoError(`the checkout is not on the "${branch}" branch; check it out first`);
    if (ssh.length > 0) await git(dir, ['config', 'core.sshCommand', opts.sshCommand as string]);
    const head = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '');
    return { mode: 'existing', head: head.trim() || null, remoteUrl };
  }

  // empty
  await dropLeftovers(dir);
  if (!(await isEmptyDir(dir))) throw new PrepareRepoError(`${dir} is not empty`);
  await mkdir(dir, { recursive: true });
  opts.onProgress?.({ step: 'init', message: 'Creating an empty archive' });
  await git(dir, ['init', '-q', '-b', branch]);
  await git(dir, [...id, 'commit', '-q', '--allow-empty', '-m', 'Start the archive']);
  let remoteUrl: string | null = null;
  if (opts.remoteUrl) {
    remoteUrl = validateRemoteUrl(opts.remoteUrl);
    await git(dir, ['remote', 'add', 'origin', remoteUrl]);
    if (ssh.length > 0) await git(dir, ['config', 'core.sshCommand', opts.sshCommand as string]);
  }
  return { mode: 'empty', head: (await git(dir, ['rev-parse', 'HEAD'])).trim(), remoteUrl };
}

export interface RemoteAccess {
  read: boolean;
  write: boolean;
  empty: boolean;
  hasMain: boolean;
  error?: string;
}

/**
 * Prove access before saving: `ls-remote` for read; for write, push a probe
 * ref (`refs/ancestry-setup/probe-<random>`) from a throwaway repo and delete
 * it again. Messages are plain; raw stderr is never returned.
 */
export async function testRemoteAccess(remoteUrl: string, sshCommand?: string | null, opts: { timeoutMs?: number } = {}): Promise<RemoteAccess> {
  const url = validateRemoteUrl(remoteUrl);
  const ssh = sshArgs(sshCommand);
  const net = { timeoutMs: opts.timeoutMs ?? 30_000 };
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'ancestry-probe-'));
  try {
    let refs: string;
    try {
      refs = await git(scratch, [...ssh, 'ls-remote', url], net);
    } catch (err) {
      return { read: false, write: false, empty: false, hasMain: false, error: classifyGitNetworkError(err).error };
    }
    const empty = refs.trim() === '';
    const hasMain = /\trefs\/heads\/main$/m.test(refs);
    await git(scratch, ['init', '-q']);
    await git(scratch, ['-c', 'user.name=probe', '-c', 'user.email=probe@localhost', 'commit', '-q', '--allow-empty', '-m', 'access probe']);
    const ref = `refs/ancestry-setup/probe-${randomBytes(4).toString('hex')}`;
    try {
      await git(scratch, [...ssh, 'push', '--quiet', url, `HEAD:${ref}`], net);
    } catch (err) {
      const c = classifyGitNetworkError(err);
      return { read: true, write: false, empty, hasMain, error: c.outcome === 'auth-failed' ? 'the deploy key can read but not write: tick "Allow write access" for it on GitHub' : c.error };
    }
    await git(scratch, [...ssh, 'push', '--quiet', url, `:${ref}`], net).catch(() => '');
    return { read: true, write: true, empty, hasMain };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** True when `dir` exists and is empty (ignoring the repo's own state folder). */
export async function isEmptyFolder(dir: string): Promise<boolean> {
  try {
    if (!(await stat(dir)).isDirectory()) return false;
  } catch {
    return true;
  }
  return isEmptyDir(dir);
}
