import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { branchOfRoot } from './branch-roots.js';

/**
 * Story 28.2 — where settings and app state live (ADR-P5 decisions 3–5,
 * server-deployment-spec §5).
 *
 * - `configDir()` is the folder holding `.ancestry-manager.toml` and the
 *   app-written `server-settings.json` / `secrets.json`.
 *   `ANCESTRY_CONFIG_DIR`, else the caller's fallback (today: the start folder).
 * - `stateDir()` is the folder holding `index.db`, `auth.db`, the blob cache
 *   and outbox, and the other local state.
 *   `ANCESTRY_STATE_DIR`, else `<data repo>/.ancestry-manager-state` (today).
 * - `serverLockPath()` is always in the repo's own state folder, whatever
 *   `ANCESTRY_STATE_DIR` says, so every process (server, CLI) finds it
 *   regardless of its environment (28.2 review).
 *
 * With neither variable set, every path is exactly what it was before 28.2.
 * This module is the only place that may name the state folder (a grep test
 * enforces it).
 */

export const CONFIG_FILE_NAME = '.ancestry-manager.toml';
export const LEGACY_STATE_DIR_NAME = '.ancestry-manager-state';
/** Written into an ANCESTRY_STATE_DIR folder: the data repo it belongs to. */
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

/** The settings folder: `ANCESTRY_CONFIG_DIR` (absolute) or `fallback`. */
export function configDir(env: Env = process.env, fallback: string = process.cwd()): string {
  const v = envValue(env, 'ANCESTRY_CONFIG_DIR');
  if (v === undefined) return fallback;
  if (!path.isAbsolute(v)) throw new ConfigPathError('ANCESTRY_CONFIG_DIR must be an absolute path');
  return path.resolve(v);
}

/** `<configDir>/.ancestry-manager.toml`. */
export function configFilePath(env: Env = process.env, fallback: string = process.cwd()): string {
  return path.join(configDir(env, fallback), CONFIG_FILE_NAME);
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

/**
 * Tie an ANCESTRY_STATE_DIR folder to one data repo: the first use records the
 * repo's real path; a later use with another repo is refused (28.2 review — a
 * CLI run on a clone must never rebuild the live server's index).
 */
function checkStateOwner(dir: string, repoReal: string): void {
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
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${JSON.stringify({ data_repo_root: repoReal }, null, 2)}\n`, { mode: 0o644 });
    } catch {
      return; // read-only state folder: the server will report it when it tries to write
    }
  } else if (norm(recorded) !== norm(repoReal)) {
    throw new StatePathError(`ANCESTRY_STATE_DIR (${dir}) belongs to the data repo ${recorded}, not ${repoReal}; unset it for this repo or use another folder`);
  }
  ownerChecked.set(dir, repoReal);
}

/**
 * The state folder for `dataRepoRoot`. Throws `StatePathError` when
 * `ANCESTRY_STATE_DIR` breaks a rule: not absolute; the repo itself or a
 * folder containing it; inside the repo but outside its ignored state folder
 * (it would be committed); recorded for another repo. Symlinks are resolved
 * before comparing.
 */
export function stateDir(dataRepoRoot: string, env: Env = process.env): string {
  // Story 29.4 — an open branch worktree uses main's state folder.
  const repo = branchOfRoot(dataRepoRoot)?.mainRoot ?? path.resolve(dataRepoRoot);
  const legacy = path.join(repo, LEGACY_STATE_DIR_NAME);
  const v = envValue(env, 'ANCESTRY_STATE_DIR');
  if (v === undefined) return legacy;
  if (!path.isAbsolute(v)) throw new StatePathError('ANCESTRY_STATE_DIR must be an absolute path');
  const dir = path.resolve(v);
  const repoReal = realpathDeepSync(repo);
  const dirReal = realpathDeepSync(dir);
  if (isInsideOrEqual(repoReal, dirReal)) {
    throw new StatePathError('ANCESTRY_STATE_DIR must not be the data repo or a folder that contains it');
  }
  if (isInsideOrEqual(dirReal, repoReal) && !isInsideOrEqual(dirReal, path.join(repoReal, LEGACY_STATE_DIR_NAME))) {
    throw new StatePathError(`ANCESTRY_STATE_DIR inside the data repo must be under ${LEGACY_STATE_DIR_NAME}/ (anything else would be committed)`);
  }
  checkStateOwner(dir, repoReal);
  return dir;
}

/** The repo's own ignored state folder, whatever ANCESTRY_STATE_DIR says. */
export function repoStateDir(dataRepoRoot: string): string {
  return path.join(branchOfRoot(dataRepoRoot)?.mainRoot ?? path.resolve(dataRepoRoot), LEGACY_STATE_DIR_NAME);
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
}
