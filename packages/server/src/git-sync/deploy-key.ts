import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { githubKnownHosts } from './github-host-keys.js';

const execFileAsync = promisify(execFile);

/**
 * Story 28.5 — the server's GitHub deploy key (ADR-P5 decision 7,
 * server-deployment-spec §6). One ed25519 key in `<config>/ssh/`, made by
 * `ssh-keygen`, never overwritten without `rotate`; `known_hosts` is written
 * from GitHub's pinned host keys. Only the public key and its fingerprint are
 * ever returned.
 */

export class DeployKeyError extends Error {
  constructor(
    message: string,
    readonly code: 'key-exists' | 'keygen-failed' = 'keygen-failed',
  ) {
    super(message);
    this.name = 'DeployKeyError';
  }
}

export interface DeployKeyInfo {
  public_key: string;
  /** `SHA256:<base64>` as ssh-keygen and GitHub show it. */
  fingerprint: string;
}

const sshDir = (configDir: string): string => path.join(configDir, 'ssh');
export const keyPath = (configDir: string): string => path.join(sshDir(configDir), 'id_ed25519');
export const knownHostsPath = (configDir: string): string => path.join(sshDir(configDir), 'known_hosts');

/** SHA256 fingerprint of an OpenSSH public key line (same as `ssh-keygen -lf`). */
export function fingerprintOf(publicKeyLine: string): string {
  const b64 = publicKeyLine.trim().split(/\s+/)[1] ?? '';
  return `SHA256:${createHash('sha256').update(Buffer.from(b64, 'base64')).digest('base64').replace(/=+$/, '')}`;
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

/** The current key, or null. */
export async function readDeployKey(configDir: string): Promise<DeployKeyInfo | null> {
  try {
    const pub = (await readFile(`${keyPath(configDir)}.pub`, 'utf8')).trim();
    if (!(await exists(keyPath(configDir)))) return null;
    return { public_key: pub, fingerprint: fingerprintOf(pub) };
  } catch {
    return null;
  }
}

async function ensureKnownHosts(configDir: string): Promise<void> {
  const kh = knownHostsPath(configDir);
  if (await exists(kh)) return; // the owner's own file wins
  await writeFile(kh, githubKnownHosts(), { mode: 0o644 });
}

/** Create the key (or return the existing one). `rotate` replaces it. */
export async function ensureDeployKey(configDir: string, opts: { rotate?: boolean; comment?: string } = {}): Promise<DeployKeyInfo> {
  await mkdir(sshDir(configDir), { recursive: true, mode: 0o700 });
  await chmod(sshDir(configDir), 0o700).catch(() => undefined);
  const existing = await readDeployKey(configDir);
  if (existing && !opts.rotate) {
    await ensureKnownHosts(configDir);
    return existing;
  }
  // 28.5 review: generate into a temp name first, so a failed keygen never leaves the server
  // without a key, and ssh-keygen never stops to ask "Overwrite (y/n)?".
  const comment = opts.comment ?? `ancestry-manager@${os.hostname()}`;
  const tmp = `${keyPath(configDir)}.new-${process.pid}`;
  await rm(tmp, { force: true });
  await rm(`${tmp}.pub`, { force: true });
  try {
    await execFileAsync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', tmp], { timeout: 30_000 });
  } catch (err) {
    await rm(tmp, { force: true });
    await rm(`${tmp}.pub`, { force: true });
    throw new DeployKeyError(`ssh-keygen failed (${(err as NodeJS.ErrnoException).code ?? 'error'}); is openssh-client installed?`);
  }
  await chmod(tmp, 0o600);
  await chmod(`${tmp}.pub`, 0o644);
  const { rename } = await import('node:fs/promises');
  await rename(tmp, keyPath(configDir));
  await rename(`${tmp}.pub`, `${keyPath(configDir)}.pub`);
  await ensureKnownHosts(configDir);
  const info = await readDeployKey(configDir);
  if (!info) throw new DeployKeyError('the deploy key was not written');
  return info;
}

/**
 * The `core.sshCommand` value that makes git use the deploy key and the pinned
 * host keys only (null when there is no key). Paths are single-quoted for the
 * shell git runs it through.
 */
export async function sshCommandFor(configDir: string): Promise<string | null> {
  if (!(await readDeployKey(configDir))) return null;
  const q = (p: string): string => `'${p.replace(/'/g, `'\\''`)}'`;
  return [
    'ssh',
    // 28.5 review: no user or system ssh config, and only the pinned host keys.
    '-F', '/dev/null',
    '-o', 'GlobalKnownHostsFile=/dev/null',
    '-i', q(keyPath(configDir)),
    '-o', 'IdentitiesOnly=yes',
    '-o', `UserKnownHostsFile=${q(knownHostsPath(configDir))}`,
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=15',
  ].join(' ');
}
