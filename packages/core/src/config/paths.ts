import path from 'node:path';

/**
 * Story 28.2 — where settings and app state live (ADR-P5 decisions 3–5,
 * server-deployment-spec §5).
 *
 * - `configDir()` is the folder holding `.ancestry-manager.toml` and the
 *   app-written `server-settings.json` / `secrets.json`.
 *   `ANCESTRY_CONFIG_DIR`, else the caller's fallback (today: the start folder).
 * - `stateDir()` is the folder holding `index.db`, `auth.db`, `server.lock`,
 *   the blob cache and outbox, and the other local state.
 *   `ANCESTRY_STATE_DIR`, else `<data repo>/.ancestry-manager-state` (today).
 *
 * With neither variable set, every path is exactly what it was before 28.2.
 * This module is the only place that may name the state folder (a grep test
 * enforces it).
 */

export const CONFIG_FILE_NAME = '.ancestry-manager.toml';
export const LEGACY_STATE_DIR_NAME = '.ancestry-manager-state';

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

function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The state folder for `dataRepoRoot`. Throws `StatePathError` when
 * `ANCESTRY_STATE_DIR` breaks a rule: not absolute; the repo itself or a
 * folder containing it; inside the repo but outside its ignored state folder
 * (it would be committed).
 */
export function stateDir(dataRepoRoot: string, env: Env = process.env): string {
  const repo = path.resolve(dataRepoRoot);
  const legacy = path.join(repo, LEGACY_STATE_DIR_NAME);
  const v = envValue(env, 'ANCESTRY_STATE_DIR');
  if (v === undefined) return legacy;
  if (!path.isAbsolute(v)) throw new StatePathError('ANCESTRY_STATE_DIR must be an absolute path');
  const dir = path.resolve(v);
  if (isInsideOrEqual(repo, dir)) {
    throw new StatePathError('ANCESTRY_STATE_DIR must not be the data repo or a folder that contains it');
  }
  if (isInsideOrEqual(dir, repo) && !isInsideOrEqual(dir, legacy)) {
    throw new StatePathError(`ANCESTRY_STATE_DIR inside the data repo must be under ${LEGACY_STATE_DIR_NAME}/ (anything else would be committed)`);
  }
  return dir;
}

/** A path inside the state folder, e.g. `statePath(repo, 'index.db')`. */
export function statePath(dataRepoRoot: string, ...parts: string[]): string {
  return path.join(stateDir(dataRepoRoot), ...parts);
}
