/**
 * Shared helpers for the acceptance-gate scripts.
 *
 * These are CLI tools: console.log/console.error are the user interface.
 * The "no console.*" project rule applies to server/library code, not here.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type ScriptExit = 0 | 1 | 2;

/**
 * Resolve the data repo root in the same precedence order the server uses:
 *   1. `--data-repo <path>` CLI flag
 *   2. `ANCESTRY_DATA_REPO_ROOT` env var
 *   3. `.ancestry-manager.toml` `data_repo_root` key (cwd-relative)
 *
 * Returns the resolved path or null if not configured.
 */
export async function resolveDataRepoRoot(args: string[]): Promise<string | null> {
  const flagIdx = args.indexOf('--data-repo');
  if (flagIdx !== -1 && args[flagIdx + 1]) {
    return args[flagIdx + 1] ?? null;
  }
  if (process.env.ANCESTRY_DATA_REPO_ROOT) {
    return process.env.ANCESTRY_DATA_REPO_ROOT;
  }
  return readTomlString('data_repo_root');
}

async function readTomlString(key: string): Promise<string | null> {
  const filePath = path.join(process.cwd(), '.ancestry-manager.toml');
  try {
    const raw = await readFile(filePath, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"$/);
      if (m && m[1] === key && m[2] !== undefined) return m[2];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Print a clear "data repo not configured" error to stderr and return exit
 * code 1 (script error — distinct from exit 2 which means "gate failed").
 */
export function printNoDataRepoError(): ScriptExit {
  console.error(
    'Error: data repo root is not configured.\n' +
      '\n' +
      'Set one of:\n' +
      '  - ANCESTRY_DATA_REPO_ROOT environment variable\n' +
      '  - data_repo_root = "/path/to/repo" in .ancestry-manager.toml (cwd-relative)\n' +
      '  - --data-repo <path> CLI flag',
  );
  return 1;
}

/**
 * Parse `--flag value` or `--flag=value` from argv. Returns the value or null.
 *
 * Defends against two common argv-parser bugs:
 *   - `--gedcom --batch foo` was silently consuming `--batch` as the gedcom
 *     value. We reject any value that starts with `--`.
 *   - `--gedcom=/path/to/file.ged` (POSIX `=` form) wasn't matched. Now handled.
 */
export function parseFlag(args: string[], name: string): string | null {
  // `--flag=value` form
  const eqForm = args.find((a) => a.startsWith(`${name}=`));
  if (eqForm !== undefined) {
    const value = eqForm.slice(name.length + 1);
    if (value.length === 0 || value.startsWith('--')) return null;
    return value;
  }
  // `--flag value` form
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return null;
  const next = args[idx + 1];
  if (next === undefined || next.startsWith('--')) return null;
  return next;
}

/** Detect presence of a boolean `--flag`. */
export function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

/**
 * Extract the first POSITIONAL argument from argv (skipping `--flag` AND its
 * value when the value form is space-separated). Used by Path A (`<gedcom-file>`)
 * and Path B verifier (`<batch-id>`).
 *
 * Examples:
 *   `--data-repo /tmp foo.ged` → `foo.ged`     (NOT `/tmp` — that's the flag's value)
 *   `--data-repo=/tmp foo.ged` → `foo.ged`     (= form leaves no positional gap)
 *   `foo.ged --data-repo /tmp` → `foo.ged`
 */
export function findPositional(
  args: string[],
  flagsWithValues: readonly string[],
): string | null {
  let skipNext = false;
  for (const a of args) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (a.startsWith('--')) {
      // `--flag=value` self-contained; `--flag` (no =) consumes next arg.
      if (!a.includes('=') && flagsWithValues.includes(a)) {
        skipNext = true;
      }
      continue;
    }
    return a;
  }
  return null;
}
