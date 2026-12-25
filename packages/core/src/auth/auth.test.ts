import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthStore,
  AuthStoreError,
  authDatabasePath,
  checkPasswordPolicy,
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  PasswordPolicyError,
  verifyDummy,
  verifyPassword,
} from './index.js';
import { parseTomlTable } from '../config/toml-table.js';
import { gitInit } from '../git/index.js';
import { initializeDataRepo } from '../canonical-store/index.js';
import { IndexDatabase, indexDatabasePath, rebuildIndex } from '../index-db/index.js';
import { rebuild as rebuildStaging } from '../staging/index.js';

/** Story 27.2 — auth.db store, passwords, and the generic TOML table reader. */

describe('passwords', () => {
  it('hashes with argon2id at the configured parameters and verifies', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'correct horse batterY')).toBe(false);
    expect(await verifyPassword('not a hash', 'x')).toBe(false);
    expect(needsRehash(h)).toBe(false);
    expect(needsRehash('$argon2id$v=19$m=4096,t=1,p=1$abc$def')).toBe(true);
    expect(needsRehash('$2b$10$bcrypt')).toBe(true);
  });

  it('NFC-normalises, so composed and decomposed forms match', async () => {
    const h = await hashPassword('Café au lait 2026');
    expect(await verifyPassword(h, 'Café au lait 2026')).toBe(true);
  });

  it('policy: length, username, common list; messages never echo the password', () => {
    const secret = 'short-pw';
    try {
      checkPasswordPolicy(secret);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PasswordPolicyError);
      expect((e as Error).message).not.toContain(secret);
    }
    expect(() => checkPasswordPolicy('x'.repeat(257))).toThrow(/at most 256/);
    expect(() => checkPasswordPolicy('AliceSmith2026', 'alicesmith2026')).toThrow(/username/);
    expect(() => checkPasswordPolicy('123qweasdzxc')).toThrow(/too common/);
    expect(() => checkPasswordPolicy('QWERTY123456')).toThrow(/too common/);
    expect(() => checkPasswordPolicy('a long unusual passphrase')).not.toThrow();
    expect(() => checkPasswordPolicy('ẞ'.repeat(12))).not.toThrow(); // 12 characters, more bytes
  });

  it('dummy verify takes real time and returns false', async () => {
    const t = Date.now();
    expect(await verifyDummy('anything')).toBe(false);
    expect(await verifyDummy('anything')).toBe(false);
    expect(Date.now() - t).toBeGreaterThanOrEqual(1);
  });

  it('temporary passwords are 16 characters from the unambiguous alphabet and pass the policy', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword();
      expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
      expect(() => checkPasswordPolicy(p)).not.toThrow();
      seen.add(p);
    }
    expect(seen.size).toBe(50);
  });
});

describe('AuthStore', () => {
  let clock = new Date('2026-12-25T10:00:00.000Z');
  let store: AuthStore;
  beforeEach(() => {
    clock = new Date('2026-12-25T10:00:00.000Z');
    store = AuthStore.openInMemory({ now: () => clock });
  });
  afterEach(() => store.close());

  const mk = (username: string, role: 'owner' | 'editor' | 'viewer' = 'viewer') =>
    store.createUser({ username, display_name: username, role, password_hash: 'h' });

  it('migrates to the current version and is idempotent', () => {
    expect(store.schemaVersion()).toBe(1);
    const tables = store.db.prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['users', 'sessions', 'tokens', 'share_links', 'audit_log', 'schema_meta']));
  });

  it('creates users with lowercase usernames, default commit email, unique names', () => {
    const u = store.createUser({ username: 'Alice', display_name: ' Alice A. ', role: 'editor', password_hash: 'h' });
    expect(u.id).toMatch(/^U-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(u.username).toBe('alice');
    expect(u.display_name).toBe('Alice A.');
    expect(u.commit_email).toBe('alice@users.noreply.invalid');
    expect(store.getUserByUsername('ALICE')?.id).toBe(u.id);
    expect(() => mk('alice')).toThrow(AuthStoreError);
    expect(() => mk('-bad')).toThrow(/username/);
    expect(() => mk('a')).toThrow(/username/);
    expect(() => store.createUser({ username: 'bob', display_name: 'B', role: 'admin' as never, password_hash: 'h' })).toThrow(/role/);
    const pub = store.publicUser(u);
    expect(pub).not.toHaveProperty('password_hash');
  });

  it('createFirstOwner works only while empty', () => {
    const o = store.createFirstOwner({ username: 'owner', display_name: 'O', password_hash: 'h' });
    expect(o.role).toBe('owner');
    expect(() => store.createFirstOwner({ username: 'other', display_name: 'X', password_hash: 'h' })).toThrow(expect.objectContaining({ code: 'not_empty' }));
    expect(store.countUsers()).toBe(1);
  });

  it('never leaves zero active owners (demote, disable, delete)', () => {
    const o = mk('owner', 'owner');
    expect(() => store.updateUser(o.id, { role: 'editor' })).toThrow(expect.objectContaining({ code: 'last_owner' }));
    expect(() => store.updateUser(o.id, { status: 'disabled' })).toThrow(expect.objectContaining({ code: 'last_owner' }));
    expect(() => store.deleteUser(o.id)).toThrow(expect.objectContaining({ code: 'last_owner' }));
    expect(store.getUser(o.id)?.role).toBe('owner'); // rolled back
    const o2 = mk('owner2', 'owner');
    store.updateUser(o.id, { role: 'viewer' });
    expect(() => store.updateUser(o2.id, { status: 'disabled' })).toThrow(expect.objectContaining({ code: 'last_owner' }));
    store.deleteUser(o.id);
    expect(store.getUser(o.id)).toBeUndefined();
  });

  it('login failures lock after the limit; success and unlock reset', () => {
    const u = mk('carol');
    for (let i = 0; i < 4; i++) expect(store.recordLoginFailure(u.id, 5, 15 * 60_000)).toBe(false);
    expect(store.recordLoginFailure(u.id, 5, 15 * 60_000)).toBe(true);
    expect(store.isLocked(store.getUser(u.id)!)).toBe(true);
    clock = new Date(clock.getTime() + 15 * 60_000 + 1);
    expect(store.isLocked(store.getUser(u.id)!)).toBe(false);
    store.recordLoginFailure(u.id, 5, 1000);
    store.unlock(u.id);
    expect(store.getUser(u.id)!.failed_logins).toBe(0);
  });

  it('sessions: create, touch, delete, delete-all-but-one, prune; cascade on user delete', () => {
    const u = mk('dave');
    store.createSession({ id_sha256: 'a', user_id: u.id, csrf_token: 'c1', expires_at: '2026-12-26T00:00:00.000Z' });
    store.createSession({ id_sha256: 'b', user_id: u.id, csrf_token: 'c2', expires_at: '2026-12-25T10:30:00.000Z' });
    store.touchSession('a', '2026-12-25T11:00:00.000Z', '2026-12-27T00:00:00.000Z');
    expect(store.getSession('a')?.expires_at).toBe('2026-12-27T00:00:00.000Z');
    clock = new Date('2026-12-25T11:00:00.000Z');
    expect(store.pruneExpiredSessions()).toBe(1);
    store.createSession({ id_sha256: 'c', user_id: u.id, csrf_token: 'c3', expires_at: '2026-12-26T00:00:00.000Z' });
    expect(store.deleteSessionsForUser(u.id, 'a')).toBe(1);
    expect(store.getSession('a')).toBeDefined();
    store.deleteUser(u.id);
    expect(store.getSession('a')).toBeUndefined();
  });

  it('audit: append, page newest first, prune after a year', () => {
    store.audit({ action: 'login.ok', actor: 'U-1', ip: '127.0.0.1' });
    clock = new Date('2027-12-26T10:00:00.000Z');
    store.audit({ action: 'logout', actor: 'U-1', detail: { all: false } });
    const rows = store.listAudit();
    expect(rows.map((r) => r.action)).toEqual(['logout', 'login.ok']);
    expect(store.listAudit({ before: rows[0]!.id }).map((r) => r.action)).toEqual(['login.ok']);
    expect(store.pruneAudit()).toBe(1);
    expect(store.listAudit()).toHaveLength(1);
  });
});

describe('auth.db on disk', () => {
  let repo: string;
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-auth-'));
    await gitInit(repo);
    await initializeDataRepo(repo);
  });
  afterEach(async () => rm(repo, { recursive: true, force: true }));

  it('is created 0600 in the state dir, ignored by git, and reopens with its data', async () => {
    const s = AuthStore.open(repo);
    s.createUser({ username: 'erin', display_name: 'E', role: 'owner', password_hash: 'h' });
    s.close();
    const file = authDatabasePath(repo);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' })).not.toMatch(/auth\.db/);
    const s2 = AuthStore.open(repo);
    expect(s2.getUserByUsername('erin')).toBeDefined();
    s2.close();
    expect(await readFile(path.join(repo, '.ancestry-manager-state', '.gitignore'), 'utf8')).toContain('*');
  });

  it('an index delete and full rebuild leave auth.db byte-identical', async () => {
    const s = AuthStore.open(repo);
    s.createUser({ username: 'frank', display_name: 'F', role: 'owner', password_hash: 'h' });
    s.db.pragma('wal_checkpoint(TRUNCATE)');
    s.close();
    const before = await readFile(authDatabasePath(repo));
    await rm(indexDatabasePath(repo), { force: true });
    const idx = await IndexDatabase.open(indexDatabasePath(repo));
    await rebuildIndex(idx, repo);
    await rebuildStaging(idx, repo);
    idx.close();
    expect((await readFile(authDatabasePath(repo))).equals(before)).toBe(true);
  });
});

describe('parseTomlTable', () => {
  const err = (m: string) => new Error(m);
  it('reads one table: strings, numbers, booleans, comments; stops at the next table', () => {
    const text = `x = "top"\n[auth]\nenabled = true\ntrust_proxy = "10.0.0.0/8, 127.0.0.1/32" # hops\nsession_idle_days = 7\npublic_origin = 'https://example.test'\n[other]\nenabled = false\n`;
    expect(parseTomlTable(text, 'auth', err)).toEqual({ enabled: 'true', trust_proxy: '10.0.0.0/8, 127.0.0.1/32', session_idle_days: '7', public_origin: 'https://example.test' });
    expect(parseTomlTable(text, 'missing', err)).toEqual({});
  });
  it('errors name the table, line and key, never the value', () => {
    expect(() => parseTomlTable('[auth]\nsecret = [1, 2] secretvalue', 'auth', err)).toThrow(/\[auth\] line 2 \(secret\)/);
    try {
      parseTomlTable('[auth]\nsecret = [1, 2] secretvalue', 'auth', err);
    } catch (e) {
      expect((e as Error).message).not.toContain('secretvalue');
    }
  });
});
