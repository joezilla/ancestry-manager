import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import Database, { type Database as DatabaseType } from 'better-sqlite3';
import { ulid } from 'ulid';
import { STATE_DIR_GITIGNORE } from '../index-db/database.js';
import { stateDir } from '../config/paths.js';
import { applyPreferencesPatch, cleanPreferences, type Preferences, type PreferencesPatch } from './preferences.js';

/**
 * The identity store `auth.db` (ADR-P4 decision 2, spec §2).
 *
 * It lives in `<data repo>/.otlet-state/auth.db` (mode 0600), is
 * never committed (the state dir's .gitignore is `*`), and is separate from
 * `index.db`: index rebuilds, recovery and backup imports never touch it. It
 * has its own better-sqlite3 connection, outside the git write lock. Used by
 * the server and by the `auth:*` CLI (WAL lets both open it at once).
 */

export type Role = 'owner' | 'editor' | 'viewer';
export type UserStatus = 'active' | 'disabled';
export const ROLES: readonly Role[] = ['owner', 'editor', 'viewer'];
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  commit_email: string;
  role: Role;
  status: UserStatus;
  password_hash: string;
  must_change_password: number;
  failed_logins: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  /** The user's workspace (`work/<username>/main`), or null (off, the default). */
  default_branch: string | null;
}

/** A user without secrets, safe to return from the API. */
export interface PublicUser {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  commit_email: string;
  role: Role;
  status: UserStatus;
  must_change_password: boolean;
  locked: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  /** The stored workspace branch (acts only for editors; see `effectiveWorkspace`). */
  default_branch: string | null;
}

export interface SessionRow {
  id_sha256: string;
  user_id: string;
  csrf_token: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
}

export type Scope = 'read' | 'write' | 'approve';
export type TokenSource = 'user' | 'imported_11_4' | 'oauth';

export interface TokenRow {
  id: string;
  user_id: string;
  name: string;
  token_sha256: string;
  hint: string;
  scopes: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  source: TokenSource;
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string | null;
  action: string;
  target: string | null;
  ip: string | null;
  user_agent: string | null;
  detail: string | null;
}

export class AuthStoreError extends Error {
  constructor(
    message: string,
    readonly code: 'last_owner' | 'username_taken' | 'invalid' | 'not_found' | 'not_empty',
  ) {
    super(message);
    this.name = 'AuthStoreError';
  }
}

export const AUTH_DB_FILE = 'auth.db';
export function authDatabasePath(dataRepoRoot: string): string {
  return path.join(stateDir(dataRepoRoot), AUTH_DB_FILE);
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Numbered migrations; never edit a shipped one, add the next. */
const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    display_name  TEXT NOT NULL,
    email         TEXT,
    commit_email  TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until  TEXT,
    last_login_at TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE sessions (
    id_sha256     TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    ip            TEXT,
    user_agent    TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE tokens (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    token_sha256  TEXT NOT NULL UNIQUE,
    hint          TEXT NOT NULL,
    scopes        TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    last_used_at  TEXT,
    expires_at    TEXT,
    revoked_at    TEXT,
    source        TEXT NOT NULL DEFAULT 'user'
  );
  CREATE TABLE share_links (
    id            TEXT PRIMARY KEY,
    token_sha256  TEXT NOT NULL UNIQUE,
    created_by    TEXT NOT NULL REFERENCES users(id),
    label         TEXT NOT NULL,
    scope_kind    TEXT NOT NULL CHECK (scope_kind IN ('person','branch','saved_view')),
    scope_target  TEXT NOT NULL,
    ancestors     INTEGER NOT NULL DEFAULT 0,
    descendants   INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    revoked_at    TEXT,
    last_used_at  TEXT,
    use_count     INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE audit_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        TEXT NOT NULL,
    actor     TEXT,
    action    TEXT NOT NULL,
    target    TEXT,
    ip        TEXT,
    user_agent TEXT,
    detail    TEXT
  );
  CREATE INDEX audit_at ON audit_log(at);
  `,
  /* 2 (27.2 review) — failed logins per user AND client address, so a stranger
     can only lock themselves out (owner's decision, 2026-12-25). */ `
  CREATE TABLE login_failures (
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addr           TEXT NOT NULL,
    failures       INTEGER NOT NULL DEFAULT 0,
    last_failed_at TEXT NOT NULL,
    locked_until   TEXT,
    PRIMARY KEY (user_id, addr)
  );
  `,
  /* 3 — a per-user workspace: that user's web writes go to
     work/<username>/main. Nullable, no default: off for everyone. */ `
  ALTER TABLE users ADD COLUMN default_branch TEXT;
  `,
  /* 4 — display preferences per person (dark mode, branch markers), so they
     follow the person to every device: a JSON object of known keys. */ `
  CREATE TABLE IF NOT EXISTS user_preferences (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    prefs      TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
];

/** The one workspace branch a user may be given: `work/<username>/main`. */
export function workspaceBranchName(username: string): string {
  return `work/${username}/main`;
}

/**
 * Can git use this username as one path part of a ref? Usernames
 * are lower case `[a-z0-9._-]`; git refuses `..` and a part ending `.lock`.
 */
export function usernameFitsRef(username: string): boolean {
  return !username.includes('..') && !username.endsWith('.lock') && !username.endsWith('.');
}

/**
 * The workspace that acts for a user: the stored one, for editors
 * only (an owner's changes are not reviewed; a viewer changes nothing).
 */
export function effectiveWorkspace(u: { role: Role; default_branch?: string | null }): string | null {
  return u.role === 'editor' && typeof u.default_branch === 'string' && u.default_branch ? u.default_branch : null;
}

export interface AuthStoreOptions {
  /** Clock, for tests. */
  now?: () => Date;
}

export interface NewUser {
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  email?: string | null;
  commit_email?: string | null;
  must_change_password?: boolean;
}

export interface UserPatch {
  display_name?: string;
  email?: string | null;
  commit_email?: string;
  role?: Role;
  status?: UserStatus;
  /** `work/<username>/main` (only for an editor) or null. */
  default_branch?: string | null;
}

export class AuthStore {
  private constructor(
    readonly db: DatabaseType,
    private readonly clock: () => Date,
  ) {}

  /** Open (creating if needed) `auth.db` in the data repo's state dir, mode 0600. */
  static open(dataRepoRoot: string, opts: AuthStoreOptions = {}): AuthStore {
    const file = authDatabasePath(dataRepoRoot);
    const dir = path.dirname(file);
    mkdirSync(dir, { recursive: true });
    const gi = path.join(dir, '.gitignore');
    if (!existsSync(gi)) writeFileSync(gi, STATE_DIR_GITIGNORE, { mode: 0o644 });
    if (!existsSync(file)) writeFileSync(file, '', { mode: 0o600 });
    if ((statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600);
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    const store = new AuthStore(db, opts.now ?? (() => new Date()));
    store.migrate();
    // SQLite creates the -wal and -shm files with the umask default; they hold
    // recent pages (hashes, CSRF tokens), so restrict them like the database.
    for (const extra of [`${file}-wal`, `${file}-shm`]) {
      if (existsSync(extra) && (statSync(extra).mode & 0o077) !== 0) chmodSync(extra, 0o600);
    }
    return store;
  }

  /** In-memory store, for tests. */
  static openInMemory(opts: AuthStoreOptions = {}): AuthStore {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const store = new AuthStore(db, opts.now ?? (() => new Date()));
    store.migrate();
    return store;
  }

  close(): void {
    this.db.close();
  }

  now(): Date {
    return this.clock();
  }
  private iso(): string {
    return this.clock().toISOString();
  }

  /**
   * Apply pending migrations. Each runs in an IMMEDIATE transaction that re-reads
   * the version first, so the server and an `auth:*` command opening a new
   * auth.db at the same moment don't both apply it. A version newer than this
   * code knows is refused (a downgrade would run against an unknown schema).
   */
  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const readVersion = (): number => {
      const row = this.db.prepare<[], { value: string }>("SELECT value FROM schema_meta WHERE key = 'version'").get();
      return row ? Number(row.value) : 0;
    };
    const check = (v: number): void => {
      if (v > MIGRATIONS.length) throw new Error(`auth.db has schema version ${v}, newer than this app understands (${MIGRATIONS.length}); upgrade the app`);
    };
    check(readVersion());
    for (;;) {
      const done = this.db.transaction((): boolean => {
        const version = readVersion();
        check(version);
        if (version >= MIGRATIONS.length) return true;
        this.db.exec(MIGRATIONS[version]!);
        this.db.prepare("INSERT INTO schema_meta (key, value) VALUES ('version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(version + 1));
        return false;
      }).immediate();
      if (done) break;
    }
  }

  schemaVersion(): number {
    const row = this.db.prepare<[], { value: string }>("SELECT value FROM schema_meta WHERE key = 'version'").get();
    return row ? Number(row.value) : 0;
  }

  /* ---------------- users ---------------- */

  static toPublic(u: UserRow, now: Date, lockedAnywhere = false): PublicUser {
    return {
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      email: u.email,
      commit_email: u.commit_email,
      role: u.role,
      status: u.status,
      must_change_password: u.must_change_password === 1,
      locked: lockedAnywhere || (u.locked_until !== null && u.locked_until > now.toISOString()),
      last_login_at: u.last_login_at,
      created_at: u.created_at,
      updated_at: u.updated_at,
      default_branch: u.default_branch ?? null,
    };
  }
  publicUser(u: UserRow): PublicUser {
    return AuthStore.toPublic(u, this.clock(), this.isLockedAnywhere(u.id));
  }

  countUsers(): number {
    return this.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM users').get()!.n;
  }

  /** Active owners; setup is open while this is 0. */
  countActiveOwners(): number {
    return this.activeOwnerCount();
  }

  private activeOwnerCount(): number {
    return this.db.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND status = 'active'").get()!.n;
  }

  private validateNew(u: NewUser): { username: string } {
    const username = String(u.username ?? '').toLowerCase();
    if (!USERNAME_RE.test(username)) throw new AuthStoreError('username must be 2–32 characters: a–z, 0–9, dot, dash or underscore, starting with a letter or digit', 'invalid');
    if (!ROLES.includes(u.role)) throw new AuthStoreError('role must be owner, editor or viewer', 'invalid');
    if (typeof u.display_name !== 'string' || u.display_name.trim() === '' || u.display_name.length > 100) throw new AuthStoreError('display name must be 1–100 characters', 'invalid');
    return { username };
  }

  createUser(u: NewUser): UserRow {
    const { username } = this.validateNew(u);
    const now = this.iso();
    const id = `U-${ulid()}`;
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, username, display_name, email, commit_email, role, status, password_hash, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .run(id, username, u.display_name.trim(), u.email ?? null, u.commit_email || `${username}@users.noreply.invalid`, u.role, u.password_hash, u.must_change_password ? 1 : 0, now, now);
    } catch (err) {
      if (/UNIQUE constraint failed: users.username/.test(String(err))) throw new AuthStoreError(`username "${username}" is already taken`, 'username_taken');
      throw err;
    }
    return this.getUser(id)!;
  }

  /** Create the first owner, only while no active owner exists (atomic: two racing setups → one owner). */
  createFirstOwner(u: Omit<NewUser, 'role'>): UserRow {
    return this.db.transaction(() => {
      if (this.activeOwnerCount() !== 0) throw new AuthStoreError('setup is already done', 'not_empty');
      return this.createUser({ ...u, role: 'owner' });
    }).immediate();
  }

  getUser(id: string): UserRow | undefined {
    return this.db.prepare<[string], UserRow>('SELECT * FROM users WHERE id = ?').get(id);
  }

  getUserByUsername(username: string): UserRow | undefined {
    return this.db.prepare<[string], UserRow>('SELECT * FROM users WHERE username = ?').get(String(username).toLowerCase());
  }

  listUsers(): UserRow[] {
    return this.db.prepare<[], UserRow>('SELECT * FROM users ORDER BY username').all();
  }

  /** Apply a patch; refuses a change that would remove the last active owner. Returns the updated user. */
  updateUser(id: string, patch: UserPatch): UserRow {
    return this.db.transaction(() => {
      const u = this.getUser(id);
      if (!u) throw new AuthStoreError('no such user', 'not_found');
      const ownersBefore = this.activeOwnerCount();
      if (patch.role !== undefined && !ROLES.includes(patch.role)) throw new AuthStoreError('role must be owner, editor or viewer', 'invalid');
      if (patch.status !== undefined && patch.status !== 'active' && patch.status !== 'disabled') throw new AuthStoreError('status must be active or disabled', 'invalid');
      if (patch.display_name !== undefined && (patch.display_name.trim() === '' || patch.display_name.length > 100)) throw new AuthStoreError('display name must be 1–100 characters', 'invalid');
      const next = {
        display_name: patch.display_name?.trim() ?? u.display_name,
        email: patch.email !== undefined ? patch.email : u.email,
        commit_email: patch.commit_email ?? u.commit_email,
        role: patch.role ?? u.role,
        status: patch.status ?? u.status,
        default_branch: patch.default_branch !== undefined ? patch.default_branch : (u.default_branch ?? null),
      };
      // A workspace is `work/<username>/main`, given to an editor only.
      if (patch.default_branch !== undefined && patch.default_branch !== null) {
        if (patch.default_branch !== workspaceBranchName(u.username)) throw new AuthStoreError(`the workspace must be ${workspaceBranchName(u.username)}`, 'invalid');
        if (next.role !== 'editor') throw new AuthStoreError('workspaces are for editors: an owner’s changes are not reviewed, a viewer changes nothing', 'invalid');
        if (!usernameFitsRef(u.username)) throw new AuthStoreError('this username can’t name a branch (it holds “..” or ends with “.lock”); this user can’t have a workspace', 'invalid');
      }
      this.db
        .prepare('UPDATE users SET display_name = ?, email = ?, commit_email = ?, role = ?, status = ?, default_branch = ?, updated_at = ? WHERE id = ?')
        .run(next.display_name, next.email, next.commit_email, next.role, next.status, next.default_branch, this.iso(), id);
      if (ownersBefore > 0 && this.activeOwnerCount() === 0) throw new AuthStoreError('there must always be at least one active owner', 'last_owner');
      return this.getUser(id)!;
    }).immediate();
  }

  deleteUser(id: string): void {
    this.db.transaction(() => {
      const u = this.getUser(id);
      if (!u) throw new AuthStoreError('no such user', 'not_found');
      const ownersBefore = this.activeOwnerCount();
      this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
      if (ownersBefore > 0 && this.activeOwnerCount() === 0) throw new AuthStoreError('there must always be at least one active owner', 'last_owner');
    }).immediate();
  }

  /* ---------------- preferences ---------------- */

  /** A user's stored preferences (only what they set; no row is none). */
  getPreferences(userId: string): Preferences {
    const row = this.db.prepare<[string], { prefs: string }>('SELECT prefs FROM user_preferences WHERE user_id = ?').get(userId);
    if (!row) return {};
    try {
      return cleanPreferences(JSON.parse(row.prefs));
    } catch {
      return {};
    }
  }

  /** Apply a validated change (null clears a key) and return the result. */
  patchPreferences(userId: string, patch: PreferencesPatch): Preferences {
    return this.db.transaction((): Preferences => {
      if (!this.getUser(userId)) throw new AuthStoreError('no such user', 'not_found');
      const next = applyPreferencesPatch(this.getPreferences(userId), patch);
      this.db
        .prepare('INSERT INTO user_preferences (user_id, prefs, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at')
        .run(userId, JSON.stringify(next), this.iso());
      return next;
    }).immediate();
  }

  setPassword(id: string, passwordHash: string, mustChange: boolean): void {
    const r = this.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .run(passwordHash, mustChange ? 1 : 0, this.iso(), id);
    if (r.changes === 0) throw new AuthStoreError('no such user', 'not_found');
    this.db.prepare('DELETE FROM login_failures WHERE user_id = ?').run(id);
  }

  /**
   * Count a failed login for this user FROM this client address
   * (per user + address, so a stranger can only lock themselves out). Failures
   * older than `windowMs` no longer count. At `limit` the pair is locked for
   * `lockMs`. Returns true when this failure locked it.
   */
  recordLoginFailure(id: string, addr: string, limit: number, lockMs: number, windowMs: number): boolean {
    return this.db.transaction(() => {
      if (!this.getUser(id)) return false;
      const now = this.clock().getTime();
      const row = this.db.prepare<[string, string], { failures: number; last_failed_at: string }>('SELECT failures, last_failed_at FROM login_failures WHERE user_id = ? AND addr = ?').get(id, addr);
      const recent = row && Date.parse(row.last_failed_at) > now - windowMs ? row.failures : 0;
      const failures = recent + 1;
      const locked = failures >= limit;
      this.db
        .prepare(
          `INSERT INTO login_failures (user_id, addr, failures, last_failed_at, locked_until) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, addr) DO UPDATE SET failures = excluded.failures, last_failed_at = excluded.last_failed_at, locked_until = excluded.locked_until`,
        )
        .run(id, addr, locked ? 0 : failures, new Date(now).toISOString(), locked ? new Date(now + lockMs).toISOString() : null);
      return locked;
    })();
  }

  /** Is this user locked for logins from this address? */
  isLockedFor(id: string, addr: string): boolean {
    const row = this.db.prepare<[string, string], { locked_until: string | null }>('SELECT locked_until FROM login_failures WHERE user_id = ? AND addr = ?').get(id, addr);
    return row?.locked_until != null && row.locked_until > this.iso();
  }

  /** Locked from at least one address (shown to the owner and in auth:list-users). */
  isLockedAnywhere(id: string): boolean {
    const row = this.db.prepare<[string, string], { n: number }>('SELECT COUNT(*) AS n FROM login_failures WHERE user_id = ? AND locked_until > ?').get(id, this.iso());
    return (row?.n ?? 0) > 0;
  }

  recordLoginSuccess(id: string, addr: string): void {
    this.db.prepare('DELETE FROM login_failures WHERE user_id = ? AND addr = ?').run(id, addr);
    this.db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(this.iso(), id);
  }

  /** Clear every lock and failure count for the user (owner unlock, CLI). */
  unlock(id: string): void {
    const r = this.db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(id);
    if (r.changes === 0) throw new AuthStoreError('no such user', 'not_found');
    this.db.prepare('DELETE FROM login_failures WHERE user_id = ?').run(id);
  }

  /** Drop failure rows that no longer count and aren't locked. */
  pruneLoginFailures(windowMs: number): number {
    const now = this.clock().getTime();
    return this.db
      .prepare('DELETE FROM login_failures WHERE (locked_until IS NULL OR locked_until <= ?) AND last_failed_at <= ?')
      .run(new Date(now).toISOString(), new Date(now - windowMs).toISOString()).changes;
  }

  /* ---------------- sessions ---------------- */

  createSession(s: { id_sha256: string; user_id: string; csrf_token: string; expires_at: string; ip?: string | null; user_agent?: string | null }): SessionRow {
    const now = this.iso();
    this.db
      .prepare('INSERT INTO sessions (id_sha256, user_id, csrf_token, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(s.id_sha256, s.user_id, s.csrf_token, now, now, s.expires_at, s.ip ?? null, s.user_agent ?? null);
    return this.getSession(s.id_sha256)!;
  }

  getSession(idSha256: string): SessionRow | undefined {
    return this.db.prepare<[string], SessionRow>('SELECT * FROM sessions WHERE id_sha256 = ?').get(idSha256);
  }

  touchSession(idSha256: string, lastSeen: string, expiresAt: string): void {
    this.db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_sha256 = ?').run(lastSeen, expiresAt, idSha256);
  }

  deleteSession(idSha256: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id_sha256 = ?').run(idSha256);
  }

  deleteSessionsForUser(userId: string, exceptIdSha256?: string): number {
    if (exceptIdSha256) return this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_sha256 <> ?').run(userId, exceptIdSha256).changes;
    return this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes;
  }

  pruneExpiredSessions(): number {
    return this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(this.iso()).changes;
  }

  /* ---------------- personal tokens ---------------- */

  /** Create a token row (the caller hashes the plain token). Enforces `maxActive` in the same transaction. */
  createToken(r: { userId: string; name: string; scopes: Scope[]; sha256: string; hint: string; expiresAt: string | null; source?: TokenSource; createdAt?: string }, maxActive = 20): TokenRow {
    return this.db.transaction(() => {
      if (!this.getUser(r.userId)) throw new AuthStoreError('no such user', 'not_found');
      if (this.countActiveTokens(r.userId) >= maxActive) throw new AuthStoreError(`a user can have at most ${maxActive} active tokens; revoke one first`, 'invalid');
      const id = `TK-${ulid()}`;
      const scopes = [...new Set(r.scopes)].sort();
      try {
        this.db
          .prepare('INSERT INTO tokens (id, user_id, name, token_sha256, hint, scopes, created_at, expires_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, r.userId, r.name, r.sha256, r.hint, JSON.stringify(scopes), r.createdAt ?? this.iso(), r.expiresAt, r.source ?? 'user');
      } catch (err) {
        if (/UNIQUE constraint failed: tokens.token_sha256/.test(String(err))) throw new AuthStoreError('this token already exists', 'username_taken');
        throw err;
      }
      return this.getToken(id)!;
    }).immediate(); // IMMEDIATE, so a CLI and the server racing at the limit wait instead of failing
  }

  getToken(id: string): TokenRow | undefined {
    return this.db.prepare<[string], TokenRow>('SELECT * FROM tokens WHERE id = ?').get(id);
  }

  /** A usable token by its hash: not revoked, not expired, user active. */
  getActiveTokenByHash(sha256: string): { token: TokenRow; user: UserRow } | undefined {
    const tok = this.db.prepare<[string], TokenRow>('SELECT * FROM tokens WHERE token_sha256 = ?').get(sha256);
    if (!tok || tok.revoked_at !== null) return undefined;
    if (tok.expires_at !== null && tok.expires_at <= this.iso()) return undefined;
    const user = this.getUser(tok.user_id);
    if (!user || user.status !== 'active') return undefined;
    return { token: tok, user };
  }

  listTokens(userId: string): TokenRow[] {
    return this.db.prepare<[string], TokenRow>('SELECT * FROM tokens WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId);
  }

  listAllTokens(): TokenRow[] {
    return this.db.prepare<[], TokenRow>('SELECT * FROM tokens ORDER BY created_at DESC, id DESC').all();
  }

  /** Active = not revoked and not expired. */
  countActiveTokens(userId: string): number {
    return this.db
      .prepare<[string, string], { n: number }>('SELECT COUNT(*) AS n FROM tokens WHERE user_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)')
      .get(userId, this.iso())!.n;
  }

  /** Revoke every active token of a user (on a password reset). Returns how many. */
  revokeAllTokens(userId: string): number {
    return this.db.prepare('UPDATE tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(this.iso(), userId).changes;
  }

  /** Revoke now; false when it doesn't exist or was already revoked. */
  revokeToken(id: string): boolean {
    return this.db.prepare('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(this.iso(), id).changes > 0;
  }

  /** Record use, at most once a minute (avoids a write per request). */
  touchTokenLastUsed(id: string): void {
    const cutoff = new Date(this.clock().getTime() - 60_000).toISOString();
    this.db.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)').run(this.iso(), id, cutoff);
  }

  static parseScopes(raw: string): Scope[] {
    try {
      const v = JSON.parse(raw) as unknown;
      return Array.isArray(v) ? (v.filter((s) => s === 'read' || s === 'write' || s === 'approve') as Scope[]) : [];
    } catch {
      return [];
    }
  }

  /* ---------------- audit ---------------- */

  audit(e: { action: string; actor?: string | null; target?: string | null; ip?: string | null; user_agent?: string | null; detail?: Record<string, unknown> | null }): void {
    this.db
      .prepare('INSERT INTO audit_log (at, actor, action, target, ip, user_agent, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(this.iso(), e.actor ?? null, e.action, e.target ?? null, e.ip ?? null, e.user_agent ?? null, e.detail ? JSON.stringify(e.detail) : null);
  }

  listAudit(opts: { before?: number; limit?: number } = {}): AuditRow[] {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    if (opts.before !== undefined) return this.db.prepare<[number, number], AuditRow>('SELECT * FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?').all(opts.before, limit);
    return this.db.prepare<[number], AuditRow>('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
  }

  pruneAudit(days = 365): number {
    const cutoff = new Date(this.clock().getTime() - days * 86_400_000).toISOString();
    return this.db.prepare('DELETE FROM audit_log WHERE at < ?').run(cutoff).changes;
  }
}
