/**
 * Shared argument handling for `backup:export` / `backup:import`.
 * Flags are strict: an unknown flag or a missing value is a usage error.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackupError, GitError, redactError, redactText, registerRedactionRoot, safeErrorSummary, createBlobStore, describeBlobStoreConfig, loadBlobStoreConfigFromSettings, openBlobExportSource, OutboxUnreadableError, type BlobSource, type BlobStore } from '@otlet/core';
import { overlaps, protectedRepoPaths, resolvePath } from '../perf/safety.js';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export class UsageError extends Error {}

/**
 * The blob store configured in the environment or in
 * `[blob_store]` of the app's `.otlet.toml`, opened directly (no
 * local cache or outbox: an import writes into the store itself). `null`
 * when none is configured.
 */
export async function openConfiguredStore(dataRepoRoot: string): Promise<{ store: BlobStore; describe: string } | null> {
  const config = await loadBlobStoreConfigFromSettings(process.env, APP_ROOT);
  if (!config) return null;
  return { store: await createBlobStore(config, { dataRepoRoot }), describe: describeBlobStoreConfig(config) };
}

/**
 * What an export reads: the configured store, plus (S3) the blobs
 * still waiting in the server's upload queue, read only. `null` when no store is configured.
 */
export async function openConfiguredExportSource(dataRepoRoot: string, o: { allowMissingQueue?: boolean } = {}): Promise<{ source: BlobSource; describe: string } | null> {
  const config = await loadBlobStoreConfigFromSettings(process.env, APP_ROOT);
  if (!config) return null;
  return { source: await openBlobExportSource(config, dataRepoRoot, { allowMissingOutbox: o.allowMissingQueue === true }), describe: describeBlobStoreConfig(config) };
}

export interface FlagSpec {
  values: readonly string[];
  booleans?: readonly string[];
}

/** Parse `--name value`, `--name=value` and `--flag`; throws UsageError on anything else, including a repeated flag. */
export function parseFlags(argv: readonly string[], spec: FlagSpec): { values: Record<string, string>; flags: Set<string> } {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a === '--') continue; // pnpm passes a separator through
    if (!a.startsWith('--')) throw new UsageError(`unexpected argument ${a}`);
    const eq = a.indexOf('=');
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (name in values || flags.has(name)) throw new UsageError(`--${name} given more than once`);
    if (spec.booleans?.includes(name)) {
      if (eq > 0) throw new UsageError(`--${name} takes no value`);
      flags.add(name);
    } else if (spec.values.includes(name)) {
      let v: string | undefined;
      if (eq > 0) v = a.slice(eq + 1);
      else {
        v = argv[i + 1];
        i += 1;
      }
      // A value starting with -- must be written --name=--value.
      if (v === undefined || v === '' || (eq < 0 && v.startsWith('--'))) throw new UsageError(`--${name} needs a value`);
      values[name] = v;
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

export function say(message: string, label = 'backup'): void {
  process.stderr.write(`[${label}] ${message}\n`);
}

/**
 * The data repos a command names (`--repo`, `--data-repo`,
 * `--to`, and `OTLET_DATA_REPO_ROOT`) are redaction roots, so a failure
 * prints their paths as `<data-repo>/…`.
 */
export function registerCliRedactionRoots(argv: readonly string[] = process.argv, env: Record<string, string | undefined> = process.env): void {
  const flags = new Set(['--repo', '--data-repo', '--to']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    const eq = a.indexOf('=');
    if (eq > 0 && flags.has(a.slice(0, eq))) registerRedactionRoot(a.slice(eq + 1));
    else if (flags.has(a) && argv[i + 1] !== undefined) registerRedactionRoot(argv[i + 1]);
  }
  registerRedactionRoot(env.OTLET_DATA_REPO_ROOT);
}

/** Print a failure and set exit code 1 (any failure: usage, verification or unexpected). */
export function fail(err: unknown, usage: string, label = 'backup'): void {
  registerCliRedactionRoots();
  if (err instanceof UsageError) process.stderr.write(`[${label}] ${err.message}\n${usage}\n`);
  // A BackupError can quote a file's parse error or a git message: redacted too.
  else if (err instanceof BackupError) process.stderr.write(`[${label}] ${err.code}: ${redactText(err.message)}\n`);
  else if (err instanceof OutboxUnreadableError) process.stderr.write(`[${label}] refused: ${redactText(err.message)}\n`);
  // An unexpected error may be pasted into a support request: git errors as their
  // safe summary (never argv), anything else as its redacted stack (a YAML or JSON
  // parse error without the quoted file content; record ids, paths, credentials and tokens redacted).
  else if (err instanceof GitError) process.stderr.write(`[${label}] failed: ${safeErrorSummary(err)}\n`);
  else if (err instanceof Error) {
    const r = redactError(err);
    process.stderr.write(`[${label}] failed: ${String(r.stack ?? `${String(r.type)}: ${String(r.message)}`)}\n`);
  } else process.stderr.write(`[${label}] failed: ${redactText(String(err))}\n`);
  process.exitCode = 1;
}
