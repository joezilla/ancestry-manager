import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { branchOfRoot } from './branch-roots.js';
import { lockHolderAlive, parseServerLock, type ServerLockHolder } from './server-lock.js';

/**
 * Where settings and app state live (ADR-P5 decisions 3–5,
 * server-deployment-spec §5).
 *
 * - `configDir()` is the folder holding `.otlet.toml` and the
 *   app-written `server-settings.json` / `secrets.json`.
 *   `OTLET_CONFIG_DIR`, else the caller's fallback (today: the start folder).
 * - `stateDir()` is the folder holding `index.db`, `auth.db`, the blob cache
 *   and outbox, and the other local state.
 *   `OTLET_STATE_DIR`, else `<data repo>/.otlet-state` (today).
 * - `serverLockPath()` is always in the repo's own state folder, whatever
 *   `OTLET_STATE_DIR` says, so every process (server, CLI) finds it
 *   regardless of its environment.
 *
 * With neither variable set, every path is exactly what it was before 28.2.
 * This module is the only place that may name the state folder (a grep test
 * enforces it).
 *
 * Before the rename to Otlet the two names were `.ancestry-manager.toml` and
 * `.ancestry-manager-state/`. The old settings file is still read when there
 * is no new one; the old state folder is renamed once (see
 * `migrateStateFolderName`). Both fallbacks go after one release.
 */

export const CONFIG_FILE_NAME = '.otlet.toml';
export const LEGACY_STATE_DIR_NAME = '.otlet-state';
/** The settings file's name before the rename to Otlet (read as a fallback). */
export const PRE_OTLET_CONFIG_FILE_NAME = '.ancestry-manager.toml';
/** The repo's state folder's name before the rename to Otlet (renamed once on start). */
export const PRE_OTLET_STATE_DIR_NAME = '.ancestry-manager-state';
/** Written into an OTLET_STATE_DIR folder: the data repo it belongs to. */
export const STATE_OWNER_FILE = 'state-owner.json';

type Env = Record<string, string | undefined>;

export class ConfigPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigPathError';
  }
}

export class StatePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatePathError';
  }
}

function envValue(env: Env, key: string): string | undefined {
  const v = env[key];
  return v === undefined || v.trim() === '' ? undefined : v.trim();
}

/** The settings folder: `OTLET_CONFIG_DIR` (absolute) or `fallback`. */
export function configDir(env: Env = process.env, fallback: string = process.cwd()): string {
  const v = envValue(env, 'OTLET_CONFIG_DIR');
  if (v === undefined) return fallback;
  if (!path.isAbsolute(v)) throw new ConfigPathError('OTLET_CONFIG_DIR must be an absolute path');
  return path.resolve(v);
}

const warnedOldConfig = new Set<string>();

/**
 * `<configDir>/.otlet.toml`. When only the file's old name
 * (`.ancestry-manager.toml`) is there, that one is read instead, with one
 * warning per folder; with both, the settings are ambiguous and this throws.
 * The file is never renamed: an older version started on the same folder
 * still finds its settings.
 */
export function configFilePath(env: Env = process.env, fallback: string = process.cwd()): string {
  const dir = configDir(env, fallback);
  const current = path.join(dir, CONFIG_FILE_NAME);
  const old = path.join(dir, PRE_OTLET_CONFIG_FILE_NAME);
  if (!existsSync(old)) return current;
  if (existsSync(current)) {
    throw new ConfigPathError(`both ${CONFIG_FILE_NAME} and ${PRE_OTLET_CONFIG_FILE_NAME} are in the settings folder; keep one (${CONFIG_FILE_NAME} is the current name) and remove the other`);
  }
  if (!warnedOldConfig.has(dir)) {
    warnedOldConfig.add(dir);
    process.stderr.write(`warning: reading ${PRE_OTLET_CONFIG_FILE_NAME}, the settings file's old name; rename it to ${CONFIG_FILE_NAME} (the old name is read for one more release)\n`);
  }
  return old;
}

const CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32';

/** `realpath` of the deepest existing ancestor, with the rest appended (symlinks resolved). */
export function realpathDeepSync(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

function norm(p: string): string {
  return CASE_INSENSITIVE ? p.toLowerCase() : p;
}

/** True when `child` is `parent` or inside it (segment-wise; `..name` is a normal child). */
export function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const ownerChecked = new Map<string, string>();
const renameChecked = new Set<string>();

function present(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Rename `<repo>/.ancestry-manager-state` (the folder's name before the
 * rename to Otlet) to `<repo>/.otlet-state`, once per repo and process.
 *
 * - Only the old folder: it is renamed in one step (same parent folder, so
 *   the rename is atomic), and the branch worktrees inside it are told their
 *   new place (`git worktree repair`).
 * - Both folders: refused. The app cannot tell which one holds the current
 *   users, tokens and index, so it asks the operator to keep one.
 * - An older version still running on the repo (a live pid in the old
 *   folder's `server.lock`): refused, so the two never write at once.
 *
 * Called by every state path below, so no process can start on an empty new
 * folder while the old one still holds the data.
 */
export function migrateStateFolderName(repo: string): void {
  if (renameChecked.has(repo)) return;
  const oldDir = path.join(repo, PRE_OTLET_STATE_DIR_NAME);
  const newDir = path.join(repo, LEGACY_STATE_DIR_NAME);
  if (present(oldDir)) {
    if (present(newDir)) {
      throw new StatePathError(
        `the data repo holds both ${PRE_OTLET_STATE_DIR_NAME}/ (the old name) and ${LEGACY_STATE_DIR_NAME}/; the app cannot tell which one is current. ` +
          `Keep the one with the users, tokens and index in use, move the other out of the data repo, then start again`,
      );
    }
    let holder: ServerLockHolder | null = null;
    try {
      holder = parseServerLock(readFileSync(path.join(oldDir, 'server.lock'), 'utf8'));
    } catch {
      holder = null;
    }
    if (holder && holder.pid !== process.pid && lockHolderAlive(holder)) {
      throw new StatePathError(
        `an older version of the app (pid ${holder.pid}) is running on this data repo with ${PRE_OTLET_STATE_DIR_NAME}/; stop it, then start this version (it renames the folder to ${LEGACY_STATE_DIR_NAME}/)`,
      );
    }
    try {
      renameSync(oldDir, newDir);
    } catch (err) {
      // Another process starting at the same moment may have renamed it first.
      if (!(present(newDir) && !present(oldDir))) {
        throw new StatePathError(`${PRE_OTLET_STATE_DIR_NAME}/ could not be renamed to ${LEGACY_STATE_DIR_NAME}/ (${(err as NodeJS.ErrnoException).code ?? 'error'}); rename it by hand while the app is stopped`);
      }
    }
    repairMovedWorktrees(repo, newDir);
    process.stderr.write(`renamed the state folder ${PRE_OTLET_STATE_DIR_NAME}/ to ${LEGACY_STATE_DIR_NAME}/\n`);
  }
  renameChecked.add(repo);
}

/** Branch worktrees live in `<state>/worktrees/<key>/tree`: point git at their new place (best effort). */
function repairMovedWorktrees(repo: string, stateFolder: string): void {
  const base = path.join(stateFolder, 'worktrees');
  let keys: string[];
  try {
    keys = readdirSync(base);
  } catch {
    return;
  }
  const trees = keys.map((k) => path.join(base, k, 'tree')).filter((t) => present(path.join(t, '.git')));
  if (trees.length === 0) return;
  const r = spawnSync('git', ['worktree', 'repair', ...trees], { cwd: repo, stdio: 'ignore' });
  if (r.status !== 0) process.stderr.write('warning: git worktree repair failed after the state folder was renamed; an open branch may need reopening\n');
}

/**
 * Tie an OTLET_STATE_DIR folder to one data repo: the first use records the
 * repo's real path; a later use with another repo is refused (a
 * CLI run on a clone must never rebuild the live server's index).
 */
function checkStateOwner(dir: string, repoReal: string, readOnly = false): void {
  if (ownerChecked.get(dir) === repoReal) return;
  if (!existsSync(dir)) return; // nothing to protect yet; the next call after creation records it
  const file = path.join(dir, STATE_OWNER_FILE);
  let recorded: string | undefined;
  try {
    recorded = (JSON.parse(readFileSync(file, 'utf8')) as { data_repo_root?: string }).data_repo_root;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new StatePathError(`${file} cannot be read; fix or remove it`);
  }
  if (recorded === undefined) {
    if (readOnly) return; // a reader records nothing
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${JSON.stringify({ data_repo_root: repoReal }, null, 2)}\n`, { mode: 0o644 });
    } catch {
      return; // read-only state folder: the server will report it when it tries to write
    }
  } else if (norm(recorded) !== norm(repoReal)) {
    throw new StatePathError(`OTLET_STATE_DIR (${dir}) belongs to the data repo ${recorded}, not ${repoReal}; unset it for this repo or use another folder`);
  }
  ownerChecked.set(dir, repoReal);
}

/**
 * The state folder for `dataRepoRoot`. Throws `StatePathError` when
 * `OTLET_STATE_DIR` breaks a rule: not absolute; the repo itself or a
 * folder containing it; inside the repo but outside its ignored state folder
 * (it would be committed); recorded for another repo. Symlinks are resolved
 * before comparing.
 */
export function stateDir(dataRepoRoot: string, env: Env = process.env, o: { readOnly?: boolean } = {}): string {
  // An open branch worktree uses main's state folder.
  const repo = branchOfRoot(dataRepoRoot)?.mainRoot ?? path.resolve(dataRepoRoot);
  // A reader (the backup export) renames nothing: it reads the folder under whichever name it still has.
  if (!o.readOnly) migrateStateFolderName(repo);
  const legacy = path.join(repo, LEGACY_STATE_DIR_NAME);
  const v = envValue(env, 'OTLET_STATE_DIR');
  if (v === undefined) {
    if (o.readOnly && !renameChecked.has(repo) && !present(legacy) && present(path.join(repo, PRE_OTLET_STATE_DIR_NAME))) return path.join(repo, PRE_OTLET_STATE_DIR_NAME);
    return legacy;
  }
  if (!path.isAbsolute(v)) throw new StatePathError('OTLET_STATE_DIR must be an absolute path');
  const dir = path.resolve(v);
  const repoReal = realpathDeepSync(repo);
  const dirReal = realpathDeepSync(dir);
  if (isInsideOrEqual(repoReal, dirReal)) {
    throw new StatePathError('OTLET_STATE_DIR must not be the data repo or a folder that contains it');
  }
  if (isInsideOrEqual(dirReal, repoReal) && !isInsideOrEqual(dirReal, path.join(repoReal, LEGACY_STATE_DIR_NAME))) {
    throw new StatePathError(`OTLET_STATE_DIR inside the data repo must be under ${LEGACY_STATE_DIR_NAME}/ (anything else would be committed)`);
  }
  checkStateOwner(dir, repoReal, o.readOnly);
  return dir;
}

/** The repo's own ignored state folder, whatever OTLET_STATE_DIR says. */
export function repoStateDir(dataRepoRoot: string): string {
  const repo = branchOfRoot(dataRepoRoot)?.mainRoot ?? path.resolve(dataRepoRoot);
  migrateStateFolderName(repo);
  return path.join(repo, LEGACY_STATE_DIR_NAME);
}

/** The single-writer lock: always in the repo's own state folder (one lock per repo). */
export function serverLockPath(dataRepoRoot: string): string {
  return path.join(repoStateDir(dataRepoRoot), 'server.lock');
}

/** A path inside the state folder, e.g. `statePath(repo, 'index.db')`. */
export function statePath(dataRepoRoot: string, ...parts: string[]): string {
  return path.join(stateDir(dataRepoRoot), ...parts);
}

/** Test hook: forget which state folders were checked. */
export function resetStateOwnerCacheForTests(): void {
  ownerChecked.clear();
  renameChecked.clear();
  warnedOldConfig.clear();
}
