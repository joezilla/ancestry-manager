// @ancestry-manager/server
//
// Entry point. Bootstraps the Fastify HTTP server (localhost-only per FR65 +
// NFR16) and the co-resident Anthropic MCP server. Both share the
// @ancestry-manager/core data-access library by direct import.
//
// Story 1.9 wires (Story 11.4 adds Streamable HTTP at /mcp, see transport/http-exposure.ts):
//   - Fastify app (plugins: request-id, logging, error-handler)
//   - HTTP routes (one per operation, POST + idempotent GET)
//   - MCP server (raw Server class; stdio transport in native mode)
//   - MCP tool handlers (mcp-tools/register.ts)
//   - AI-provenance validation (provenance/validate.ts)
//   - OperationRegistry (operations/registry.ts)

import { spawnSync } from 'node:child_process';
import { buildApp } from './app.js';
import { buildServerContext } from './context.js';
import { buildMcpServer } from './mcp.js';
import { buildDefaultRegistry } from './operations/index.js';
import { closeAllStreams } from './routes/staged-writes-stream.js';
import { attachStdioTransport } from './transport/stdio.js';
import { assertNetworkBindHasToken, HttpExposureError, resolveHttpExposure, type HttpExposure } from './transport/http-exposure.js';
import { McpHttpSettings } from './settings/mcp-http-settings.js';
import { readConfigToml, registerRedactionRoot } from '@ancestry-manager/core';
import { crashLine } from './log-redaction.js';
import { assertServerModeAuth, resolveServerMode } from './server-mode.js';
import { runShutdownHooks } from './shutdown-hooks.js';
import { AuthModeError, assertNoSharedMcpTokenInAuthMode, resolveAuthMode, type AuthMode } from './auth/mode.js';
import { wireLegacyTokenImport } from './auth/tokens.js';
import { startAuth, type AuthStartup } from './auth/startup.js';

export const SERVER_VERSION = '2.0.2' as const;

/**
 * Story 25.3 — decide git's speed settings. The built-in fsmonitor daemon
 * exists only on macOS and Windows; the untracked cache works everywhere.
 * Default: OFF — measured in the 25.3 report: with both settings on,
 * `staging.flush` p50 was unchanged and `git commit` only ~8 % faster
 * (below the 20 % bar). ANCESTRY_GIT_FSMONITOR=1 turns both on.
 */
export function resolveGitPerformance(
  env: string | undefined,
  platform: NodeJS.Platform,
): { fsmonitor: boolean; untrackedCache: boolean } {
  const supported = platform === 'darwin' || platform === 'win32';
  const on = env === '1' ? true : env === '0' ? false : DEFAULT_GIT_PERFORMANCE;
  return { fsmonitor: supported && on, untrackedCache: on };
}
const DEFAULT_GIT_PERFORMANCE = false;

/** git >= 2.36 with the built-in fsmonitor daemon available. */
export async function fsmonitorUsable(cwd: string): Promise<boolean> {
  const { git } = await import('@ancestry-manager/core');
  try {
    const m = /git version (\d+)\.(\d+)/.exec(await git(cwd, ['version']));
    if (!m || Number(m[1]) < 2 || (Number(m[1]) === 2 && Number(m[2]) < 36)) return false;
    const status = await git(cwd, ['fsmonitor--daemon', 'status']).catch((e: Error) => e.message);
    return !/not supported|unsupported|unknown/i.test(status);
  } catch {
    return false;
  }
}

// Re-export the public surface so downstream packages (and tests) can import
// from `@ancestry-manager/server` without deep paths.
export { buildApp } from './app.js';
export { buildServerContext } from './context.js';
export { buildMcpServer } from './mcp.js';
export { buildDefaultRegistry, OperationRegistry } from './operations/index.js';
export type { ServerContext } from './context.js';
export type { ProblemDetails } from './problem-details.js';
export { ERROR_TYPES, problem } from './problem-details.js';

async function main(): Promise<void> {
  // Story 28.3 — server mode is checked before anything opens or writes state.
  const serverMode = resolveServerMode(process.env, await readConfigToml(process.env));
  const ctx = await buildServerContext();
  ctx.serverMode = serverMode.enabled;
  ctx.shutdownHooks ??= [];
  // Story 25.3 — git speed settings, per command (the data repo's config is
  // never changed). ANCESTRY_GIT_FSMONITOR=1|0 overrides the default.
  const gitPerf = resolveGitPerformance(process.env.ANCESTRY_GIT_FSMONITOR, process.platform);
  if (gitPerf.fsmonitor && !(await fsmonitorUsable(ctx.dataRepoRoot))) {
    // 25.3 review: on git < 2.36 `core.fsmonitor=true` would run `true` as a
    // hook that reports "nothing changed" — never enable it there.
    ctx.logger.warn({}, 'git fsmonitor requested but unavailable (needs git >= 2.36 with the built-in daemon); leaving it off');
    gitPerf.fsmonitor = false;
  }
  const { configureGitPerformance } = await import('@ancestry-manager/core');
  configureGitPerformance(gitPerf);
  if (gitPerf.fsmonitor) {
    // 25.3 review: stop the daemon on every exit path, not only SIGINT/SIGTERM.
    const stopDaemon = (): void => {
      try {
        spawnSync('git', ['fsmonitor--daemon', 'stop'], { cwd: ctx.dataRepoRoot, timeout: 3000, stdio: 'ignore' });
      } catch {
        // best effort
      }
    };
    process.once('exit', stopDaemon);
    process.once('uncaughtException', (err) => {
      ctx.logger.error({ err }, 'uncaught exception');
      stopDaemon();
      process.exit(1);
    });
  }
  ctx.logger.info({ git_fsmonitor: gitPerf.fsmonitor, git_untracked_cache: gitPerf.untrackedCache }, 'git performance settings');
  // Story 11.4 — MCP_TRANSPORT / HOST / MCP_HTTP_TOKEN (transport/http-exposure.ts).
  let exposure: HttpExposure;
  let mcpSettings: McpHttpSettings;
  let authMode: AuthMode;
  let authStartup: AuthStartup | null = null;
  try {
    exposure = resolveHttpExposure(process.env);
    // Story 27.2 — ANCESTRY_AUTH / [auth] (auth/mode.ts).
    const tomlText = await readConfigToml(process.env);
    authMode = resolveAuthMode(serverMode.authEnv, tomlText);
    // Story 28.3 review: the guarantee holds whatever the strings were.
    assertServerModeAuth(serverMode, authMode);
    assertNoSharedMcpTokenInAuthMode(authMode, process.env);
    // Settings screen (stored in .ancestry-manager-state/, never committed).
    mcpSettings = await McpHttpSettings.load({ dataRepoRoot: ctx.dataRepoRoot, exposure, port: ctx.port, now: ctx.now });
    // In auth mode the app itself is gated by login, so a network bind no
    // longer needs an MCP token (/mcp keeps its own token check).
    if (!authMode.enabled) assertNetworkBindHasToken(exposure, mcpSettings.hasToken);
    if (authMode.enabled) {
      authStartup = startAuth({
        dataRepoRoot: ctx.dataRepoRoot,
        mode: authMode,
        logger: ctx.logger,
        ...(ctx.identity?.email ? { ownerCommitEmail: ctx.identity.email } : {}),
      });
      // Story 27.4: the Story 11.4 Settings token becomes the owner's personal
      // token (now, after setup, or when an owner is re-enabled); never fatal.
      await wireLegacyTokenImport(authStartup.runtime, mcpSettings, ctx.logger)();
      await warnIfGitTooOldForTrailers(ctx.dataRepoRoot, ctx.logger);
      if (exposure.networkExposed && !authMode.publicOrigin?.startsWith('https:')) {
        ctx.logger.warn(
          { host: exposure.host },
          'auth mode on a network bind without https: passwords and session cookies cross the network unencrypted; put a TLS proxy in front (ANCESTRY_TRUST_PROXY, ANCESTRY_PUBLIC_ORIGIN)',
        );
      }
    }
  } catch (err) {
    authStartup?.close();
    await ctx.blobCache?.close().catch(() => undefined);
    ctx.releaseLock?.();
    ctx.index.close();
    if (err instanceof AuthModeError) {
      ctx.logger.error({ err: err.message }, 'invalid auth configuration');
      process.exit(1);
    }
    if (err instanceof HttpExposureError) {
      ctx.logger.error({ err: err.message }, 'invalid network/MCP configuration');
      process.exit(1);
    }
    throw err;
  }
  // Story 28.5/28.6 — server mode: either the first-run setup (nothing configured yet) or
  // index catch-up plus the push scheduler (it starts once the server listens).
  if (serverMode.enabled) {
    const runtime = await import('./server-setup/runtime.js');
    if (authStartup) {
      const store = authStartup.runtime.store;
      ctx.audit = (action, detail) => store.audit({ action, actor: 'system', detail });
    }
    // Story 28.7 — SQLite on Unraid's user share (/mnt/user, FUSE) risks corruption: say so loudly.
    const { fuseFolders, readMounts } = await import('./server-setup/mount-check.js');
    const { stateDir } = await import('@ancestry-manager/core');
    for (const f of fuseFolders(await readMounts(), { state: stateDir(ctx.dataRepoRoot), data: ctx.dataRepoRoot })) {
      ctx.logger.warn(
        { folder: f.label, path: f.path, fs: f.fsType },
        `the ${f.label} folder is on a FUSE user share (${f.fsType}); on Unraid use a pool path such as /mnt/cache/appdata/ancestry-manager/${f.label} instead of /mnt/user/... (SQLite and git need it)`,
      );
    }
    const snapshot = await runtime.reloadSettings();
    if (await runtime.setupNeeded(snapshot, ctx.dataRepoRoot)) {
      ctx.serverSetup = { phase: 'needs-config' };
      ctx.lifecycle = { status: 'setup-required' };
      ctx.logger.info({ server_setup: 'required' }, 'server setup: open the app in a browser, sign in as the owner and finish the setup');
    } else {
      if (!snapshot.app.setup_completed_at) {
        // A checkout set up by hand (or a setup that stopped after the repo step): record it, best effort.
        const { configDir, writeAppSettings } = await import('@ancestry-manager/core');
        await writeAppSettings(configDir(process.env), { setup_completed_at: new Date().toISOString() }).catch(() => undefined);
      }
      await runtime.prepareServerSync(ctx, snapshot);
    }
  } else {
    // Story 31.2 — local mode: if the data repo's HEAD moved while the app was
    // stopped (another branch checked out by hand), bring the index in line.
    try {
      const { catchUpLocalIndex } = await import('@ancestry-manager/core');
      const caught = await catchUpLocalIndex(ctx.dataRepoRoot, ctx.index);
      if (caught.action === 'refreshed') ctx.logger.info({ paths: caught.paths }, 'index: caught up with the checked-out branch');
    } catch (err) {
      ctx.logger.warn({ err: (err as Error).message }, 'index: could not check the checked-out commit; run pnpm index:rebuild if records look stale');
    }
  }
  const registry = buildDefaultRegistry();
  const app = await buildApp({ ctx, registry, exposure, mcpSettings, ...(authStartup ? { auth: authStartup.runtime } : {}) });
  const mcp = await buildMcpServer({ ctx, registry });

  try {
    await app.listen({ port: ctx.port, host: exposure.host });
  } catch (err) {
    // Port-bind failure (or any other listen failure) — release the
    // single-writer lock before propagating so a second bootstrap
    // attempt isn't blocked by a stale lockfile.
    await ctx.blobCache?.close().catch(() => undefined);
    authStartup?.close();
    ctx.releaseLock?.();
    ctx.index.close();
    throw err;
  }
  if (ctx.lifecycle?.status !== 'setup-required') ctx.lifecycle = { status: 'ready' };
  // Story 29.4 — close branch contexts nobody used for a while (30 min idle).
  const branchSweep = setInterval(() => {
    ctx.branches?.closeIdle().catch((err: unknown) => ctx.logger.warn({ err: (err as Error).message }, 'branches: idle close failed'));
  }, 60_000);
  branchSweep.unref();
  await ctx.gitSync?.start();
  if (serverMode.enabled) ctx.logger.info({ server_mode: true, auth: 'on' }, 'server mode');
  ctx.logger.info(
    { port: ctx.port, host: exposure.host, network_exposed: exposure.networkExposed },
    `http server listening on ${exposure.host}`,
  );

  // Story 26.3 — upload what the outbox holds (now and whenever more is queued).
  ctx.blobCache?.start();

  if (exposure.mcpStdio) {
    await attachStdioTransport(mcp);
    ctx.logger.info({ transport: 'stdio' }, 'mcp server attached');
  }
  if (mcpSettings.isEnabled()) {
    ctx.logger.info(
      {
        transport: 'streamable-http',
        url: `http://${exposure.host.includes(':') ? `[${exposure.host}]` : exposure.host}:${ctx.port}/mcp`,
        auth: mcpSettings.hasToken ? 'bearer' : 'none (loopback + Host check)',
      },
      'mcp server attached',
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    // Story 28.3 review: a second signal must not start a second, concurrent shutdown.
    if (shuttingDown) {
      ctx.logger.info({ signal }, 'already shutting down');
      return;
    }
    shuttingDown = true;
    ctx.logger.info({ signal }, 'shutting down');
    // Story 29.4 review — no idle close while shutdown flushes and waits.
    clearInterval(branchSweep);
    // Story 25.2 review: bounded wait helper for each shutdown step.
    const within = <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
      Promise.race([p, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms).unref())]);
    try {
      // Story 25.2 review — order matters:
      //   1. stop accepting new work (SSE streams, HTTP, MCP) and let
      //      in-flight requests finish;
      //   2. flush the batch buffers (each flush takes the write lock);
      //   3. wait for the write queue to go idle;
      //   4. only then close the index and release the PID lock.
      // Story 7.6 AC5: end all live SSE streams BEFORE app.close() so
      // long-lived `/api/staged-writes/stream` connections don't block
      // shutdown.
      closeAllStreams();
      if ((await within(app.close(), 30_000)) === 'timeout') {
        ctx.logger.warn({ signal }, 'shutdown: HTTP requests still running after 30 s; continuing');
      }
      await within(mcp.close(), 5_000);
      // Story 26.3 — stop the blob drainer now (no new uploads start); the uploads
      // themselves are waited for only after the tree data is safe (below).
      const blobStop = ctx.blobCache?.stop();
      // Story 7.2 P9: drain any pending chunked-commit buffers BEFORE
      // closing the index. AC2 mandates shutdown as the third
      // flush trigger. The recovery hook would catch missed ones on
      // next boot, but draining now keeps the working tree clean.
      const pendingBatches = ctx.batchCommitBuffer.batchesWithPending();
      if (pendingBatches.length > 0) {
        ctx.logger.info(
          { signal, pending_batches: pendingBatches.length },
          'shutdown: draining batched-commit buffer',
        );
        // Story 29.4 — each batch flushes in the branch it was started on.
        const { flushBatch } = await import('./operations/flush-batch.js');
        for (const batchId of pendingBatches) {
          try {
            // Entries carry the identity they were staged with; only entries
            // without one fall back to the configured identity (27.3).
            await flushBatch(ctx, batchId, 'shutdown');
          } catch (err) {
            // Best-effort — log and continue. Recovery hook picks up
            // anything left on next start.
            ctx.logger.warn(
              { err, batch_id: batchId },
              'shutdown: flush failed for one batch; will be recovered on next start',
            );
          }
        }
      }
      // Story 25.2: nothing new can arrive now — wait for queued writes
      // (e.g. background extraction) to finish before closing the index.
      const { whenRepoIdle } = await import('@ancestry-manager/core');
      // Every open checkout, asked again after each wait: a flush or a job may have opened another.
      const openRoots = () => [ctx.main?.root ?? ctx.dataRepoRoot, ...(ctx.branches?.openNames() ?? []).map((n) => ctx.branches!.get(n)?.root).filter((r): r is string => !!r)];
      const allIdle = async (): Promise<void> => {
        let roots = openRoots();
        for (let round = 0; round < 5; round++) {
          await Promise.all(roots.map((r) => whenRepoIdle(r)));
          const now = openRoots();
          if (now.every((r) => roots.includes(r))) return;
          roots = now;
        }
      };
      const queueIdle = (await within(allIdle(), 30_000)) !== 'timeout';
      if (!queueIdle) {
        ctx.logger.warn({ signal }, 'shutdown: write queue still busy after 30 s; closing anyway');
      }
      // Story 26.3 — tree data is flushed; now let blob uploads settle (bounded) and save the cache index.
      // Anything unfinished stays in the outbox and resumes on the next start.
      if (ctx.blobCache && (await within(Promise.all([blobStop, ctx.blobCache.close()]), 12_000)) === 'timeout') {
        ctx.logger.warn({ signal }, 'shutdown: blob uploads still running after 12 s; they resume on next start');
      }
      // Story 28.3 — hooks after the queue is idle and before the index closes (28.5: final push).
      await runShutdownHooks(ctx.shutdownHooks ?? [], ctx.logger, { queueIdle });
      if (gitPerf.fsmonitor) {
        // Don't leave the built-in fsmonitor daemon running against the repo.
        const { git } = await import('@ancestry-manager/core');
        await within(git(ctx.dataRepoRoot, ['fsmonitor--daemon', 'stop']).catch(() => ''), 5_000);
      }
      // Story 29.4 — branch indexes close first (worktrees stay for the next start).
      ctx.branches?.closeAll();
      ctx.index.close();
      authStartup?.close();
      ctx.releaseLock?.();
      process.exit(0);
    } catch (err) {
      ctx.logger.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

// Boot only when executed directly (not when imported by tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  // Review 35.6 — before settings load, the data repo from the environment is redacted already.
  registerRedactionRoot(process.env.ANCESTRY_DATA_REPO_ROOT);
  // Review 35.6 — a crash (an uncaught throw, an unhandled rejection) prints the redacted error,
  // not Node's raw stack with paths, ids and git stderr; the exit code stays 1.
  process.on('uncaughtException', (err) => {
    process.stderr.write(`${crashLine('uncaught exception', err)}\n`);
    process.exit(1);
  });
  main().catch((err) => {
    // Pino may not be initialized yet, so use console.error here as the
    // last-ditch path. This is the ONE permitted `console.*` call in the
    // server — bootstrap failure before logger init.
     
    // Story 28.3 review: a configuration error is one plain line, not a stack trace.
    const known = err instanceof Error && ['ServerModeError', 'StatePathError', 'ConfigPathError', 'SettingsError', 'AppSettingsError', 'AuthModeError', 'HttpExposureError', 'BlobConfigError'].includes(err.name);
    // Review 35.6 — redacted either way (a git failure, a YAML error in a backfill, a path in the data repo).
    console.error(crashLine('bootstrap failed', err, { plain: known }));
    process.exit(1);
  });
}

/** Story 27.4 review: `git commit --trailer` (Via-Token) needs git 2.32+. */
async function warnIfGitTooOldForTrailers(cwd: string, logger: { warn(o: Record<string, unknown>, m?: string): void }): Promise<void> {
  try {
    const { git } = await import('@ancestry-manager/core');
    const m = /git version (\d+)\.(\d+)/.exec(await git(cwd, ['version']));
    if (m && (Number(m[1]) < 2 || (Number(m[1]) === 2 && Number(m[2]) < 32))) {
      logger.warn({ git: `${m[1]}.${m[2]}` }, 'auth mode: git 2.32 or newer is needed for commits made with personal tokens (Via-Token trailer); upgrade git');
    }
  } catch {
    // best effort
  }
}
