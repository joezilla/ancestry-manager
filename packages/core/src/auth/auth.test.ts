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
  effectiveWorkspace,
  usernameFitsRef,
  workspaceBranchName,
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  PasswordPolicyError,
  TEMP_PASSWORD_ALPHABET,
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

  it('temporary passwords use all 57 characters of the alphabet', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) for (const c of generateTemporaryPassword()) seen.add(c);
    expect(seen.size).toBe(TEMP_PASSWORD_ALPHABET.length);
    expect(TEMP_PASSWORD_ALPHABET.length).toBe(57);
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
    expect(store.schemaVersion()).toBe(4);
    const tables = store.db.prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['users', 'sessions', 'tokens', 'share_links', 'audit_log', 'login_failures', 'schema_meta', 'user_preferences']));
  });

  it('preferences: none at first, a change keeps the other keys, null clears one, they go with the user', () => {
    const anna = mk('anna');
    const emil = mk('emil');
    expect(store.getPreferences(anna.id)).toEqual({});
    expect(store.patchPreferences(anna.id, { color_mode: 'dark' })).toEqual({ color_mode: 'dark' });
    expect(store.patchPreferences(anna.id, { show_branch_markers: false })).toEqual({ color_mode: 'dark', show_branch_markers: false });
    expect(store.getPreferences(emil.id)).toEqual({});
    expect(store.patchPreferences(anna.id, { color_mode: null })).toEqual({ show_branch_markers: false });
    expect(() => store.patchPreferences('U-nobody', { color_mode: 'dark' })).toThrow(/no such user/);
    // A stored value this code doesn't know is dropped, never trusted.
    store.db.prepare('UPDATE user_preferences SET prefs = ? WHERE user_id = ?').run(JSON.stringify({ color_mode: 'purple', show_branch_markers: true, x: 1 }), anna.id);
    expect(store.getPreferences(anna.id)).toEqual({ show_branch_markers: true });
    store.deleteUser(anna.id);
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM user_preferences').get()).toEqual({ n: 0 });
  });

  it('Story 29.9: default_branch is off by default, takes work/<username>/main for editors only, and acts only for editors', () => {
    const anna = mk('anna', 'editor');
    expect(anna.default_branch).toBeNull();
    expect(store.publicUser(anna).default_branch).toBeNull();
    const on = store.updateUser(anna.id, { default_branch: 'work/anna/main' });
    expect(on.default_branch).toBe('work/anna/main');
    expect(effectiveWorkspace(on)).toBe('work/anna/main');
    expect(() => store.updateUser(anna.id, { default_branch: 'work/other/main' })).toThrow(AuthStoreError);
    expect(() => store.updateUser(anna.id, { default_branch: 'dev' })).toThrow(/work\/anna\/main/);
    // a role change keeps the value, inert unless editor
    const viewer = store.updateUser(anna.id, { role: 'viewer' });
    expect(viewer.default_branch).toBe('work/anna/main');
    expect(effectiveWorkspace(viewer)).toBeNull();
    expect(() => store.updateUser(anna.id, { default_branch: 'work/anna/main' })).toThrow(/editors/);
    expect(store.updateUser(anna.id, { default_branch: null }).default_branch).toBeNull();
    const owner = mk('hartmut', 'owner');
    expect(() => store.updateUser(owner.id, { default_branch: 'work/hartmut/main' })).toThrow(/editors/);
    const odd = mk('x..y', 'editor');
    expect(() => store.updateUser(odd.id, { default_branch: 'work/x..y/main' })).toThrow(/can’t name a branch/);
    expect(usernameFitsRef('anna.keller')).toBe(true);
    expect(usernameFitsRef('a.lock')).toBe(false);
    expect(workspaceBranchName('anna')).toBe('work/anna/main');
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

  it('login failures lock the user from ONE address after the limit; other addresses are unaffected', () => {
    const u = mk('carol');
    const W = 15 * 60_000;
    for (let i = 0; i < 4; i++) expect(store.recordLoginFailure(u.id, '203.0.113.9', 5, W, W)).toBe(false);
    expect(store.recordLoginFailure(u.id, '203.0.113.9', 5, W, W)).toBe(true);
    expect(store.isLockedFor(u.id, '203.0.113.9')).toBe(true);
    expect(store.isLockedFor(u.id, '198.51.100.1')).toBe(false);
    expect(store.isLockedAnywhere(u.id)).toBe(true);
    expect(store.publicUser(store.getUser(u.id)!).locked).toBe(true);
    clock = new Date(clock.getTime() + W + 1);
    expect(store.isLockedFor(u.id, '203.0.113.9')).toBe(false);
    store.recordLoginFailure(u.id, '203.0.113.9', 5, W, W);
    store.unlock(u.id);
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM login_failures').get()).toEqual({ n: 0 });
  });

  it('failures older than the window no longer count', () => {
    const u = mk('cleo');
    const W = 15 * 60_000;
    for (let i = 0; i < 4; i++) store.recordLoginFailure(u.id, 'a', 5, W, W);
    clock = new Date(clock.getTime() + W + 1);
    expect(store.recordLoginFailure(u.id, 'a', 5, W, W)).toBe(false); // count restarts at 1
    store.recordLoginSuccess(u.id, 'a');
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM login_failures').get()).toEqual({ n: 0 });
    store.recordLoginFailure(u.id, 'b', 5, W, W);
    clock = new Date(clock.getTime() + W + 1);
    expect(store.pruneLoginFailures(W)).toBe(1);
  });

  it('createFirstOwner works while there is no ACTIVE owner, even if other users exist', () => {
    mk('early-editor', 'editor');
    expect(store.countActiveOwners()).toBe(0);
    expect(store.createFirstOwner({ username: 'boss', display_name: 'B', password_hash: 'h' }).role).toBe('owner');
    expect(store.countActiveOwners()).toBe(1);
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

  it('tokens: create, list, active lookup, limit, expiry, revoke, touch, cascade', () => {
    const u = mk('tess', 'editor');
    const t1 = store.createToken({ userId: u.id, name: 'agent', scopes: ['write', 'read', 'read'], sha256: 'a'.repeat(64), hint: 'abcd', expiresAt: null });
    expect(t1.id).toMatch(/^TK-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(AuthStore.parseScopes(t1.scopes)).toEqual(['read', 'write']);
    expect(store.getActiveTokenByHash('a'.repeat(64))?.user.id).toBe(u.id);
    expect(store.getActiveTokenByHash('b'.repeat(64))).toBeUndefined();
    expect(() => store.createToken({ userId: u.id, name: 'dup', scopes: ['read'], sha256: 'a'.repeat(64), hint: 'x', expiresAt: null })).toThrow(AuthStoreError);
    // expiry: exactly now is expired
    store.createToken({ userId: u.id, name: 'soon', scopes: ['read'], sha256: 'c'.repeat(64), hint: 'cccc', expiresAt: new Date(clock.getTime() + 1000).toISOString() });
    expect(store.getActiveTokenByHash('c'.repeat(64))).toBeDefined();
    clock = new Date(clock.getTime() + 1000);
    expect(store.getActiveTokenByHash('c'.repeat(64))).toBeUndefined();
    expect(store.countActiveTokens(u.id)).toBe(1);
    // limit (in the same transaction as the insert)
    for (let i = 0; i < 2; i++) store.createToken({ userId: u.id, name: `n${i}`, scopes: ['read'], sha256: String(i).repeat(64), hint: 'h', expiresAt: null }, 3);
    expect(() => store.createToken({ userId: u.id, name: 'over', scopes: ['read'], sha256: 'd'.repeat(64), hint: 'h', expiresAt: null }, 3)).toThrow(/at most 3/);
    // touch at most once a minute
    store.touchTokenLastUsed(t1.id);
    const first = store.getToken(t1.id)!.last_used_at;
    clock = new Date(clock.getTime() + 30_000);
    store.touchTokenLastUsed(t1.id);
    expect(store.getToken(t1.id)!.last_used_at).toBe(first);
    clock = new Date(clock.getTime() + 31_000);
    store.touchTokenLastUsed(t1.id);
    expect(store.getToken(t1.id)!.last_used_at).not.toBe(first);
    // revoke
    expect(store.revokeToken(t1.id)).toBe(true);
    expect(store.revokeToken(t1.id)).toBe(false);
    expect(store.getActiveTokenByHash('a'.repeat(64))).toBeUndefined();
    // disabled user → no active token; cascade on delete
    const v = mk('vic2', 'viewer');
    store.createToken({ userId: v.id, name: 'v', scopes: ['read'], sha256: 'e'.repeat(64), hint: 'eeee', expiresAt: null });
    store.updateUser(v.id, { status: 'disabled' });
    expect(store.getActiveTokenByHash('e'.repeat(64))).toBeUndefined();
    store.deleteUser(v.id);
    expect(store.listTokens(v.id)).toEqual([]);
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

  it('refuses a newer schema version; two opens of a new file both succeed', async () => {
    const a = AuthStore.open(repo);
    const b = AuthStore.open(repo); // second process-style open: migrations already applied
    expect(b.schemaVersion()).toBe(4);
    a.db.prepare("UPDATE schema_meta SET value = '99' WHERE key = 'version'").run();
    a.close();
    b.close();
    expect(() => AuthStore.open(repo)).toThrow(/newer than this app understands/);
  });

  it('the -wal and -shm files are 0600 too', async () => {
    const s = AuthStore.open(repo);
    s.createUser({ username: 'gwen', display_name: 'G', role: 'owner', password_hash: 'h' });
    s.close();
    const s2 = AuthStore.open(repo); // chmod happens on open
    for (const ext of ['-wal', '-shm']) {
      const st = await stat(authDatabasePath(repo) + ext).catch(() => null);
      if (st) expect(st.mode & 0o777, ext).toBe(0o600);
    }
    s2.close();
  });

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
    expect(await readFile(path.join(repo, '.otlet-state', '.gitignore'), 'utf8')).toContain('*');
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
