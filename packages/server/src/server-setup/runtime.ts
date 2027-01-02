import {
  registerRedactionRoot,
  catchUpIndex,
  configDir,
  git,
  loadBlobStoreConfig,
  blobStoreAppLayer,
  loadSettingsSnapshot,
  openConfiguredBlobStore,
  resolveGitIdentity,
  resolvePushIntervalMinutes,
  type SettingsSnapshot,
} from '@otlet/core';
import type { ServerContext } from '../context.js';
import { GitSyncScheduler } from '../git-sync/scheduler.js';
import { sshCommandFor } from '../git-sync/deploy-key.js';

/**
 * What server mode does at start and when the first-run setup
 * finishes, in one place (ADR-P5 decisions 6–7). Everything here runs in the
 * live process: the setup switches the server to full mode without a restart.
 */

export type SetupPhase = 'needs-config' | 'finishing' | 'ready' | 'failed';

export interface SetupProgress {
  step: 'repo' | 'blobs' | 'index' | 'sync' | 'done';
  message: string;
  done?: number;
  total?: number;
}

export interface ServerSetupState {
  phase: SetupPhase;
  progress?: SetupProgress;
  error?: string;
  /** The repo choice from step 3 (kept in memory until finish). */
  repo?: { mode: 'clone' | 'existing' | 'empty'; remote_url?: string };
  /** The repo step of finish succeeded (a retry doesn't repeat it). */
  repoDone?: boolean;
}

/** True when `dir` is a git work tree with at least one commit. */
export async function hasCommits(dir: string): Promise<boolean> {
  try {
    await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    const { realpath } = await import('node:fs/promises');
    return (await realpath(top)) === (await realpath(dir));
  } catch {
    return false;
  }
}

/**
 * Server mode needs the first-run setup when it was never finished and the
 * data folder isn't already a checkout with commits (an operator who mounts an
 * existing checkout skips the wizard; Settings → Server covers the rest).
 */
export async function setupNeeded(snapshot: SettingsSnapshot, dataRepoRoot: string): Promise<boolean> {
  if (snapshot.app.setup_completed_at) return false;
  return !(await hasCommits(dataRepoRoot));
}

/** Re-read the settings from all sources. */
export function reloadSettings(): Promise<SettingsSnapshot> {
  return loadSettingsSnapshot(process.env);
}

/** Apply the commit identity from the settings (server commits, merges). */
export function applyIdentity(ctx: ServerContext, snapshot: SettingsSnapshot): void {
  const identity = resolveGitIdentity(snapshot);
  if (identity) ctx.identity = identity;
}

/**
 * (Re)open the blob store from the current settings and swap it in. Requests
 * read `ctx.blobStore` per call, so the new store takes effect at once.
 *
 * Two stores never work one outbox and cache at the same time: the new one
 * opens without its drainer (its startup sweep leaves recent files alone),
 * the old one stops sending (sends in progress finish or are aborted, and
 * stay queued), the new one takes over, the old one closes, and the new one
 * merges both folders (uploads that reached the old store during the swap,
 * cache files it added or evicted) before it starts sending. If the new store
 * can't be opened, the old one keeps running.
 */
export async function applyBlobStore(ctx: ServerContext, snapshot: SettingsSnapshot): Promise<{ driver: 'local' | 's3' | null }> {
  const config = loadBlobStoreConfig(process.env, snapshot.tomlText, blobStoreAppLayer(snapshot));
  const old = ctx.blobCache;
  const configured = await openConfiguredBlobStore({ config, dataRepoRoot: ctx.dataRepoRoot, logger: ctx.logger, uploadMode: 'background' });
  if (old) await old.stop();
  if (!configured) {
    delete ctx.blobStore;
    delete ctx.blobCache;
  } else {
    ctx.blobStore = configured.store;
    if (configured.cached) ctx.blobCache = configured.cached;
    else delete ctx.blobCache;
    if (configured.outboxMinFreeBytes !== undefined) ctx.blobOutboxMinFreeBytes = configured.outboxMinFreeBytes;
    else delete ctx.blobOutboxMinFreeBytes;
    ctx.signedUrlSeconds = configured.signedUrlSeconds;
    ctx.signedUrlMediaSeconds = configured.signedUrlMediaSeconds;
    ctx.blobRedirect = configured.redirect;
  }
  if (old) await old.close().catch((err: unknown) => ctx.logger.warn({ err: (err as Error).message }, 'blob store: the previous store did not close cleanly'));
  if (!configured) return { driver: null };
  if (old && configured.cached) {
    await configured.cached.rescan({ cache: true }).catch((err: unknown) => ctx.logger.warn({ err: (err as Error).message }, 'blob store: could not re-read the upload queue after the switch'));
  }
  ctx.blobCache?.start();
  ctx.logger.info({ driver: configured.store.driver }, configured.describe);
  return { driver: config?.driver ?? null };
}

/**
 * Bring the index in line with the checkout and create the push scheduler
 * (it starts when `start()` is called; index.ts does that after listen, the
 * setup finish does it at once). Safe to call once per process.
 */
export async function prepareServerSync(ctx: ServerContext, snapshot: SettingsSnapshot): Promise<GitSyncScheduler> {
  // The repo exists now (setup may just have created or cloned it): its real path is redacted too.
  registerRedactionRoot(ctx.dataRepoRoot);
  const caught = await catchUpIndex(ctx.index, ctx.dataRepoRoot);
  if (caught.action !== 'none') ctx.logger.info({ ...caught }, 'index caught up with the checkout');
  if (ctx.gitSync) return ctx.gitSync;
  const cfgDir = configDir(process.env);
  const scheduler = new GitSyncScheduler({
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    intervalMinutes: resolvePushIntervalMinutes(snapshot).value ?? 15,
    identity: () => ctx.identity,
    sshCommand: () => sshCommandFor(cfgDir),
    logger: ctx.logger,
    ...(ctx.audit ? { audit: ctx.audit } : {}),
  });
  ctx.gitSync = scheduler;
  (ctx.shutdownHooks ??= []).push({ name: 'final-push', run: (c) => scheduler.finalPush(c) });
  return scheduler;
}
