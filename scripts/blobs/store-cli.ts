/**
 * Story 26.4 — shared setup for the blob maintenance commands: the data repo
 * (`--repo`), the configured store (environment or `[blob_store]` in the
 * app's `.ancestry-manager.toml`), and the "server running" check.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadBlobStoreConfig, openConfiguredBlobStore, type ConfiguredBlobStore } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { APP_ROOT, UsageError } from '../backup/cli.js';

export async function openStoreForRepo(repoFlag: string | undefined): Promise<{ repo: string; configured: ConfiguredBlobStore }> {
  if (!repoFlag) throw new UsageError('--repo <data repo> is required');
  const repo = path.resolve(expandHome(repoFlag));
  const toml = await readFile(path.join(APP_ROOT, '.ancestry-manager.toml'), 'utf8').catch(() => undefined);
  const configured = await openConfiguredBlobStore({ config: loadBlobStoreConfig(process.env, toml), dataRepoRoot: repo });
  if (!configured) throw new UsageError('no blob store is configured (set ANCESTRY_BLOB_DRIVER or [blob_store]); binaries are in git, nothing to do');
  return { repo, configured };
}

/** True when an app server holds the repo's PID lock (and that process is alive). */
export async function serverRunning(repo: string): Promise<boolean> {
  const text = await readFile(path.join(repo, '.ancestry-manager-state', 'server.lock'), 'utf8').catch(() => '');
  const pid = Number.parseInt(text.trim().split(/\s+/)[0] ?? '', 10);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
