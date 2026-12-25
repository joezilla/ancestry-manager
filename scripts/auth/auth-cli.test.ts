import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthStore, gitInit, initializeDataRepo, verifyPassword } from '@ancestry-manager/core';
import { main as addUser } from './add-user.js';
import { main as setPassword } from './set-password.js';
import { main as listUsers } from './list-users.js';
import { main as createToken } from './create-token.js';
import { main as listTokens } from './list-tokens.js';
import { main as revokeToken } from './revoke-token.js';

/** Story 27.2 — auth:add-user, auth:set-password, auth:list-users. */

describe('auth CLI', () => {
  let repo: string;
  let out: string[];
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-auth-cli-'));
    await gitInit(repo);
    await initializeDataRepo(repo);
    out = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((c) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, 'write').mockImplementation((c) => (out.push(String(c)), true));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    await rm(repo, { recursive: true, force: true });
  });
  const pw = (p: string) => ({ readPassword: async () => p });

  it('adds an owner, refuses duplicates and weak passwords, lists users without hashes', async () => {
    await addUser(['--repo', repo, '--username', 'Joe', '--role', 'owner', '--display-name', 'Joe R'], pw('a fine pass phrase'));
    expect(process.exitCode ?? 0).toBe(0);
    await addUser(['--repo', repo, '--username', 'joe', '--role', 'viewer'], pw('another pass phrase'));
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await addUser(['--repo', repo, '--username', 'kim', '--role', 'viewer'], pw('short'));
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await addUser(['--repo', repo, '--username', 'kim', '--role', 'admin'], pw('a fine pass phrase'));
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    out.length = 0;
    await listUsers(['--repo', repo]);
    const text = out.join('');
    expect(text).toMatch(/joe\s+owner\s+last login never/);
    expect(text).not.toContain('argon2');
    expect(text).not.toContain('a fine pass phrase');
    const s = AuthStore.open(repo);
    expect(s.getUserByUsername('joe')?.display_name).toBe('Joe R');
    expect(s.listAudit().map((r) => r.actor)).toEqual(['cli']);
    s.close();
  });

  it('set-password recovers a locked-out user and ends their sessions', async () => {
    await addUser(['--repo', repo, '--username', 'joe', '--role', 'owner'], pw('a fine pass phrase'));
    const s = AuthStore.open(repo);
    const u = s.getUserByUsername('joe')!;
    s.recordLoginFailure(u.id, '203.0.113.9', 1, 60_000, 60_000);
    s.createSession({ id_sha256: 'x', user_id: u.id, csrf_token: 'c', expires_at: '2099-01-01T00:00:00.000Z' });
    s.close();
    await setPassword(['--repo', repo, '--username', 'JOE'], pw('a brand new phrase'));
    expect(process.exitCode ?? 0).toBe(0);
    const s2 = AuthStore.open(repo);
    const after = s2.getUserByUsername('joe')!;
    expect(s2.isLockedAnywhere(after.id)).toBe(false);
    expect(await verifyPassword(after.password_hash, 'a brand new phrase')).toBe(true);
    expect(s2.getSession('x')).toBeUndefined();
    s2.close();
    await setPassword(['--repo', repo, '--username', 'nobody'], pw('a brand new phrase'));
    expect(process.exitCode).toBe(1);
  });

  it('tokens: create prints the value once on stdout, list shows hints only, revoke works', async () => {
    await addUser(['--repo', repo, '--username', 'joe', '--role', 'owner'], pw('a fine pass phrase'));
    out.length = 0;
    const stdout: string[] = [];
    (process.stdout.write as unknown as { mockImplementation: (f: (c: unknown) => boolean) => void }).mockImplementation((c) => (stdout.push(String(c)), true));
    await createToken(['--repo', repo, '--username', 'joe', '--name', 'Claude Desktop', '--scopes', 'read,write', '--expires-days', 'none']);
    expect(process.exitCode ?? 0).toBe(0);
    const token = stdout.join('').trim();
    expect(token).toMatch(/^amt_[A-Za-z0-9_-]{43}$/);
    stdout.length = 0;
    await listTokens(['--repo', repo]);
    const listing = stdout.join('');
    expect(listing).toContain(`…${token.slice(-4)}`);
    expect(listing).not.toContain(token);
    expect(listing).toMatch(/joe\s+Claude Desktop\s+…\S{4}\s+read,write\s+active/);
    const id = /^(TK-\S+)/m.exec(listing)![1]!;
    await revokeToken(['--repo', repo, '--id', id]);
    stdout.length = 0;
    await listTokens(['--repo', repo, '--username', 'joe']);
    expect(stdout.join('')).toContain('revoked');
    await createToken(['--repo', repo, '--username', 'joe', '--name', 'x', '--scopes', 'admin']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await createToken(['--repo', repo, '--username', 'joe', '--name', 'x', '--expires-days', '7']);
    expect(process.exitCode).toBe(1);
  });

  it('token rules: role caps, disabled users, no-expiry for owners only, unknown user errors, reset revokes', async () => {
    await addUser(['--repo', repo, '--username', 'joe', '--role', 'owner'], pw('a fine pass phrase'));
    await addUser(['--repo', repo, '--username', 'vic', '--role', 'viewer'], pw('a fine pass phrase'));
    await createToken(['--repo', repo, '--username', 'vic', '--name', 'v', '--scopes', 'read,write', '--expires-days', '30']);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('at most read');
    process.exitCode = 0;
    await createToken(['--repo', repo, '--username', 'vic', '--name', 'v', '--scopes', 'read', '--expires-days', 'none']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await createToken(['--repo', repo, '--username', 'vic', '--name', 'v', '--scopes', 'read', '--expires-days', '30']);
    expect(process.exitCode ?? 0).toBe(0);
    await listTokens(['--repo', repo, '--username', 'nobody']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    const s = AuthStore.open(repo);
    const vic = s.getUserByUsername('vic')!;
    expect(s.countActiveTokens(vic.id)).toBe(1);
    s.close();
    await setPassword(['--repo', repo, '--username', 'vic'], pw('another fine phrase'));
    expect(out.join('')).toContain('1 token(s) revoked');
    const s2 = AuthStore.open(repo);
    expect(s2.countActiveTokens(vic.id)).toBe(0);
    s2.updateUser(vic.id, { status: 'disabled' });
    s2.close();
    await createToken(['--repo', repo, '--username', 'vic', '--name', 'v', '--scopes', 'read', '--expires-days', '30']);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('disabled');
  });

  it('the first user must be an owner', async () => {
    await addUser(['--repo', repo, '--username', 'ed', '--role', 'editor'], pw('a fine pass phrase'));
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('create an owner first');
  });

  it('usage errors: missing repo, not a data repo, password as an argument', async () => {
    await listUsers([]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await listUsers(['--repo', tmpdir()]);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await addUser(['--repo', repo, '--username', 'joe', '--role', 'owner', '--password', 'x'], pw('a fine pass phrase'));
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toContain('unknown flag --password');
  });
});
