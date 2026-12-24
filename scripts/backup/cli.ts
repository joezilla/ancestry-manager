/**
 * Story 26.8 — shared argument handling for `backup:export` / `backup:import`.
 * Flags are strict: an unknown flag or a missing value is a usage error.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackupError } from '@ancestry-manager/core';
import { overlaps, protectedRepoPaths, resolvePath } from '../perf/safety.js';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export class UsageError extends Error {}

export interface FlagSpec {
  values: readonly string[];
  booleans?: readonly string[];
}

/** Parse `--name value` and `--flag` arguments; throws UsageError on anything else. */
export function parseFlags(argv: readonly string[], spec: FlagSpec): { values: Record<string, string>; flags: Set<string> } {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--') continue; // pnpm passes a separator through
    const name = a.replace(/^--/, '');
    if (!a.startsWith('--')) throw new UsageError(`unexpected argument ${a}`);
    if (spec.booleans?.includes(name)) {
      flags.add(name);
    } else if (spec.values.includes(name)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`--${name} needs a value`);
      values[name] = v;
      i += 1;
    } else {
      throw new UsageError(`unknown flag ${a}`);
    }
  }
  return { values, flags };
}

/** Refuse a restore target that is, contains or sits inside a configured data repo. */
export async function assertSafeImportTarget(
  target: string,
  env: Record<string, string | undefined> = process.env,
  appRoot: string = APP_ROOT,
): Promise<string> {
  const resolved = await resolvePath(target, process.cwd());
  for (const repo of await protectedRepoPaths(appRoot, env)) {
    if (overlaps(resolved, repo)) {
      throw new BackupError('usage', `refusing to restore into ${resolved}: it overlaps the configured data repo ${repo}`);
    }
  }
  return resolved;
}

export function say(message: string): void {
  process.stderr.write(`[backup] ${message}\n`);
}

/** Print a failure and set the exit code (1 for usage and verification errors). */
export function fail(err: unknown, usage: string): void {
  if (err instanceof UsageError) process.stderr.write(`[backup] ${err.message}\n${usage}\n`);
  else if (err instanceof BackupError) process.stderr.write(`[backup] ${err.code}: ${err.message}\n`);
  else process.stderr.write(`[backup] failed: ${(err as Error).stack ?? String(err)}\n`);
  process.exitCode = 1;
}
