import type { Logger } from 'pino';
import type { GitSyncScheduler } from './git-sync/scheduler.js';
import type { ServerSetupState } from './server-setup/runtime.js';
import { createServerLogger } from './log-redaction.js';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import path from 'node:path';
import {
  BatchCommitBuffer,
  type BlobStore,
  type BlobStoreConfig,
  type CachedBlobStore,
  IndexDatabase,
  loadBlobStoreConfig,
  loadSettingsSnapshot,
  resolveBranchPoolSettings,
  describeWizardFields,
  type SettingsSnapshot,
  resolveDataRepoRoot,
  resolveGitIdentity,
  blobStoreAppLayer,
  stateDir,
  registerRedactionRoot,
  serverLockPath,
  backfillCollectionTables,
  backfillAttachmentNames,
  serverLockContent,
  parseServerLock,
  lockHolderAlive,
  type ServerLockHolder,
  STATE_DIR_GITIGNORE,
  openConfiguredBlobStore,
  indexDatabasePath,
  type KindRule,
  type AttachmentKind,
  SchemaValidator,
  repoLayout,
  StagedWritesEventHub,
  BranchPool,
  countShadowedSnapshotBranches,
  ensureMainCheckout,
  migrateDiscardedRefs,
  isGitWorkTree,
} from '@ancestry-manager/core';
import { actingBranch, installBranchAccessors, runInBranch, type MainHandles } from './branch/acting-branch.js';

/**
 * Per-process server context. Built once at startup, shared by every route
 * handler and MCP tool. Owns the data-repo handle, the SQLite index, the
 * schema validator, and the structured logger.
 *
 * `identity` is optional — if present, it is used as the git author/committer
 * for commits the server originates (i.e., all of them). If absent, commits
 * defer to the data repo's local `git config`.
 */
export type LifecycleStatus = 'starting' | 'setup-required' | 'ready';

/** Story 28.3 — a named step run at shutdown after the write queue drains, before the index closes. */
export interface ShutdownHookContext {
  /** Aborted when the shutdown time budget runs out; hooks must stop then. */
  signal: AbortSignal;
  /** False when the write queue did not go idle in time (a final push should be skipped). */
  queueIdle: boolean;
}

export interface ShutdownHook {
  name: string;
  run: (ctx: ShutdownHookContext) => Promise<void>;
}

/** Story 28.3 — pino redaction by key; Story 35.6 moved it to log-redaction.ts (re-exported here). */
export { LOG_REDACT_PATHS } from './log-redaction.js';

/** Story 28.3 — the source of each setting for the startup summary. */
export function settingsSources(settings: SettingsSnapshot, dataRepoRoot: string, fromOptions = false): Record<string, string> {
  const fields = describeWizardFields(settings);
  const out: Record<string, string> = {
    config_dir: settings.configDir,
    state_dir: stateDir(dataRepoRoot),
    data_repo_root: fromOptions ? 'options' : fields.data_repo_root.source,
  };
  for (const [k, v] of Object.entries(fields)) if (k !== 'data_repo_root') out[k] = v.source;
  return out;
}

export interface ServerContext {
  /** Story 28.3 — server mode (ADR-P5); false or absent in local mode. */
  serverMode?: boolean;
  /** Story 28.3 — what /api/health reports; absent means ready. */
  lifecycle?: { status: LifecycleStatus };
  /** Story 28.3 — run by the ordered shutdown (28.5 adds the final push). */
  shutdownHooks?: ShutdownHook[];
  /** Story 28.5 — the push scheduler (server mode with an origin remote only). */
  gitSync?: GitSyncScheduler;
  /** Story 28.6 — first-run setup state (server mode only). */
  serverSetup?: ServerSetupState;
  /** Story 28.6 — record an audit event (auth mode), e.g. git.sync.conflict, server.setup.finished. */
  audit?: (action: string, detail: Record<string, unknown>) => void;
  /**
   * Story 29.4 — the acting branch's checkout and index (accessors over the
   * request's branch context, see branch/acting-branch.ts); main's outside any
   * branch. For app state use `ctx.main.root` (or core's `stateDir`, which maps
   * a worktree to main).
   */
  dataRepoRoot: string;
  index: IndexDatabase;
  /** Story 29.4 — main's checkout, index and state folder (set by buildServerContext). */
  main?: MainHandles;
  /** Story 29.4 — open branch contexts (worktrees beside main). */
  branches?: BranchPool;
  validator: SchemaValidator;
  logger: Logger;
  identity?: { name: string; email: string };
  port: number;
  now: () => string;
  /**
   * Story 7.1 — in-process event hub for batch lifecycle and staged-write
   * notifications. Story 7.6 will subscribe a `text/event-stream` writer
   * to deliver these events to the SPA's review queue.
   */
  eventHub: StagedWritesEventHub;
  /**
   * Story 7.2 — per-batch in-memory commit buffer for chunked git commits.
   * Stages against an OPEN lifecycle-managed batch defer their git commit
   * to a periodic flush (every CHUNK_SIZE writes) or on `end_batch`. The
   * batches table is the gate — free-form `_batch_id` ids keep
   * commit-per-write behavior.
   */
  batchCommitBuffer: BatchCommitBuffer;
  /**
   * Single-writer enforcement — releases the per-process PID lockfile at
   * `<data_repo_root>/.ancestry-manager-state/server.lock`. Wired into the
   * graceful-shutdown handler in `index.ts`. Tests that build a context
   * via `buildServerContext` get this auto-populated; tests that
   * construct a `ServerContext` literal can omit it (treated as no-op).
   *
   * The lockfile prevents two MCP server processes from opening the same
   * canonical store simultaneously — better-sqlite3 in WAL mode allows
   * multi-reader / single-writer, so a second writer would silently hang
   * on the SQLite reserved lock (the Claude Desktop `start_batch` timeout
   * symptom this fix addresses).
   */
  releaseLock?: () => void;
  /**
   * Story 13.3 — test-only override for per-kind validation rules in the
   * `upload_attachment` route. Production always uses `KIND_RULES` from
   * `@ancestry-manager/core`. Tests inject a shrunken table here (e.g.,
   * `doc.hard_max = 200` bytes) so they can exercise the per-kind size-cap
   * + practical-cap-warning paths without uploading megabytes.
   *
   * Undefined in production. Mirrors the `now()` override pattern.
   */
  kindRulesOverride?: { readonly [K in AttachmentKind]: KindRule };
  /**
   * Story 14.3 — in-process FIFO queue for PDFs deferred from the synchronous
   * extraction path (size > 10 MiB OR page_count > 50). Concurrency 1, no
   * external job system. Populated by `buildServerContext`; tests that
   * construct a ServerContext literal can omit this — `create_attachment`
   * will skip the enqueue when undefined (no extraction queued; entity stays
   * `extraction_status: 'pending'` until the next clean startup).
   */
  extractionQueue?: import('./attachments/extraction-queue.js').ExtractionQueue;
  /**
   * Story 14.4 — one-shot `ffprobe`-in-PATH probe result, cached at server
   * startup. `create_attachment.apply()` consults this to decide whether to
   * invoke `extractAvMetadata` for audio/video kinds. Absent on test
   * contexts that build a ctx literal — treated as "not available".
   */
  ffprobeStatus?: import('./attachments/ffprobe-availability.js').FfprobeStatus;
  /**
   * Story 26.3 — the configured blob store (`[blob_store]` / `ANCESTRY_BLOB_*`),
   * or undefined when none is configured (binaries stay in git). Nothing
   * reads or writes through it until Story 26.4.
   */
  blobStore?: BlobStore;
  /** Story 26.3 — for S3: the cache + outbox around it (drainer, `outboxStatus()`). */
  blobCache?: CachedBlobStore;
  /** Story 26.5 — signed URL lifetime in seconds (default 900). */
  signedUrlSeconds?: number;
  /** Story 26.5 review — signed URL lifetime for audio, video and PDF (default 21600 = 6 h). */
  signedUrlMediaSeconds?: number;
  /** Story 26.5 — serve S3 blobs by 302 to a signed URL (default true; `ANCESTRY_BLOB_REDIRECT=off` streams). */
  blobRedirect?: boolean;
}

/**
 * Story 29.4 — `ctx.dataRepoRoot` / `ctx.index` follow the request's branch,
 * and `ctx.branches` opens branches beside main. Call once, on main's handles.
 */
export function enableBranches(ctx: ServerContext, opts: { maxOpen?: number; idleMinutes?: number } = {}): void {
  const folder = stateDir(ctx.dataRepoRoot);
  const main = installBranchAccessors(ctx, folder);
  // Story 29.4 review — every live event says its branch (spec §5): events
  // published while a request acts on a branch of this repo get `branch`.
  const hub = ctx.eventHub;
  const publish = hub.publish.bind(hub);
  hub.publish = (event) => {
    const bc = actingBranch();
    if (event.branch !== undefined || !bc || bc.isMain || path.resolve(bc.mainRoot) !== path.resolve(main.root)) return publish(event);
    return publish({ ...event, branch: bc.name });
  };
  ctx.branches = new BranchPool({
    mainRoot: ctx.dataRepoRoot,
    mainIndex: ctx.index,
    mainStateFolder: folder,
    ...(opts.maxOpen !== undefined ? { maxOpen: opts.maxOpen } : {}),
    ...(opts.idleMinutes !== undefined ? { idleMs: opts.idleMinutes * 60_000 } : {}),
    // Story 29.4 review — a crash can leave staging files uncommitted in a
    // worktree too: commit them (as at start on main) before anyone uses it.
    recover: async (bc) => {
      const { recoverOrphanStagingFiles } = await import('./recovery.js');
      await recoverOrphanStagingFiles({ dataRepoRoot: bc.root, index: bc.index, logger: ctx.logger, ...(ctx.identity ? { identity: ctx.identity } : {}) });
    },
    // …and attachments still waiting for extraction on that branch are queued again.
    opened: (bc) => {
      const queue = ctx.extractionQueue;
      if (!queue) return;
      void import('./attachments/extraction-resume.js')
        .then(({ resumePendingExtractions }) => runInBranch(bc, () => resumePendingExtractions(ctx, queue)))
        .catch((err: unknown) => ctx.logger.warn({ err }, 'extraction_resume: branch scan failed'));
      // Story 35.8 — the branch index's PDF text (seeded from main's; restored if missing).
      void import('./attachments/text-restore.js')
        .then(({ restoreAttachmentTextOnOpen, errorCode }) =>
          runInBranch(bc, () => restoreAttachmentTextOnOpen(ctx, queue, { where: 'branch' })).catch((err: unknown) =>
            ctx.logger.warn({ err_code: errorCode(err) }, 'attachment_text_restore: branch restore failed'),
          ),
        )
        .catch(() => undefined);
    },
    log: (msg, fields) => ctx.logger.info(fields, msg),
  });
}

export interface BuildServerContextOptions {
  /** Override the data repo root (otherwise read from env/config). */
  dataRepoRoot?: string;
  /** Override the port (otherwise PORT env or 3000). */
  port?: number;
  /** Custom logger (test injection). */
  logger?: Logger;
  /** Use an in-memory index (test injection). */
  useInMemoryIndex?: boolean;
  /** Custom now() for deterministic tests. */
  now?: () => string;
  /**
   * Story 26.3 — blob-store settings (test injection). Default: read from the
   * environment and `[blob_store]` in `.ancestry-manager.toml`. `null` = none.
   */
  blobStoreConfig?: BlobStoreConfig | null;
}

/**
 * Bootstrap a ServerContext.
 *
 * Resolution order for `dataRepoRoot`:
 *   1. `options.dataRepoRoot`
 *   2. `ANCESTRY_DATA_REPO_ROOT` env var
 *   3. `.ancestry-manager.toml` `data_repo_root` key (cwd-relative)
 *
 * If none of those produce a valid directory, throws — the bootstrap script
 * is expected to log a clear message and exit.
 */
export async function buildServerContext(
  options: BuildServerContextOptions = {},
): Promise<ServerContext> {
  // Story 28.2 — settings from env > .ancestry-manager.toml > app-written files (ADR-P5 decision 4).
  const settings = await loadSettingsSnapshot(process.env);
  const dataRepoRoot = options.dataRepoRoot ?? resolveDataRepoRoot(settings).value;
  if (!dataRepoRoot || dataRepoRoot.length === 0) {
    throw new Error(
      'data_repo_root is not configured. Set ANCESTRY_DATA_REPO_ROOT env var or add data_repo_root="<path>" to .ancestry-manager.toml.',
    );
  }

  // Story 35.6 — paths under the data repo (and its state folder, which holds
  // branch worktrees) are printed as <data-repo>/… in every log line.
  // registerRedactionRoot adds the real path too when the folder exists (server setup registers again once it does).
  registerRedactionRoot(dataRepoRoot);
  registerRedactionRoot(stateDir(dataRepoRoot), '<state>');

  // Story 26.6 — read the entity folder layout marker now: an unknown value
  // or broken JSON stops startup with its message (never a silent guess).
  repoLayout(dataRepoRoot);

  const identity = resolveGitIdentity(settings);
  // Story 26.3 — blob-store settings. Read (and validated) before anything is
  // opened: a BlobConfigError fails startup with its message (never secrets).
  const blobConfig =
    options.blobStoreConfig !== undefined ? options.blobStoreConfig : loadBlobStoreConfig(process.env, settings.tomlText, blobStoreAppLayer(settings));
  const port = options.port ?? Number.parseInt(process.env.PORT ?? '3000', 10);

  // CRITICAL: write Pino logs to STDERR (fd 2), never stdout (fd 1).
  // The MCP stdio transport uses stdout exclusively for JSON-RPC frames;
  // any non-protocol byte there corrupts the stream and Claude Desktop
  // reports parse errors. Standard rule for stdio MCP servers.
  const logger =
    options.logger ??
    // Story 28.3 — secrets never reach the log, whatever object carries them;
    // Story 35.6 — nor record ids, data-repo paths, URL credentials or git argv (child bindings too).
    createServerLogger(process.env.LOG_LEVEL || (process.env.NODE_ENV === 'development' ? 'debug' : 'info'), process.stderr);

  // Single-writer enforcement via PID lockfile. Two MCP servers opening
  // the same data repo would silently deadlock on the next write (WAL
  // single-writer); fail fast at bootstrap with a clear remediation
  // message instead. In-memory test mode bypasses (each test has its
  // own context). Returns a release function the caller wires into the
  // shutdown path.
  // Story 28.3 review: validate the state folder on purpose (not as a side effect of a log line).
  stateDir(dataRepoRoot);
  // Story 28.3 — where each setting came from (never a value of a secret).
  try {
    logger.info({ settings: settingsSources(settings, dataRepoRoot, options.dataRepoRoot !== undefined) }, 'settings');
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'settings summary unavailable');
  }

  let releaseLock: () => void = () => {};
  if (!options.useInMemoryIndex) {
    releaseLock = await acquireServerLock(dataRepoRoot);
  }

  // Story 29.4 — the checkout stays on main; other branches open beside it.
  if (await isGitWorkTree(dataRepoRoot)) {
    try {
      const moved = await ensureMainCheckout(dataRepoRoot);
      if (moved.action === 'moved-to-main') logger.warn({ previous_branch_key: moved.previous_branch_key }, 'branches: the data repo was on another branch and is now on main; open that branch from the branch switcher');
      const migrated = await migrateDiscardedRefs(dataRepoRoot);
      if (migrated > 0) logger.info({ count: migrated }, 'branches: kept discarded branch tips as tags');
      // Review 29.2 — `snap/…` always means a snapshot: older branches of that name are shadowed (count only, no names).
      const shadowed = await countShadowedSnapshotBranches(dataRepoRoot);
      if (shadowed > 0) logger.warn({ count: shadowed }, 'branches: some local branches are named snap/… and cannot be opened (the name means a snapshot); rename them with git');
    } catch (err) {
      releaseLock();
      throw err;
    }
  }

  const index = options.useInMemoryIndex
    ? await IndexDatabase.openInMemory()
    : await IndexDatabase.open(indexDatabasePath(dataRepoRoot));

  // Collections: fill the new collection tables of an index built before they
  // existed, once (a copy of index.db is kept next to it first). The data repo
  // is only read.
  if (!options.useInMemoryIndex) {
    try {
      const filled = await backfillCollectionTables(index, dataRepoRoot, { indexPath: indexDatabasePath(dataRepoRoot) });
      if (filled.ran) logger.info({ sources: filled.sources, collections: filled.collections, backup: filled.backup }, 'index: filled the collection tables (one-time)');
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'index: could not fill the collection tables; run pnpm index:rebuild');
    }
    // Story 32.7 — attachments named by their file name (indexes built before had none).
    try {
      const named = await backfillAttachmentNames(index, dataRepoRoot);
      if (named.ran) logger.info({ attachments: named.attachments }, 'index: named the attachments by file name (one-time)');
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'index: could not name the attachments; run pnpm index:rebuild');
    }
  }

  const validator = new SchemaValidator();
  await validator.init();

  // Story 7.1: in-process event hub. Listener errors flow to the logger
  // at warn-level so a broken downstream subscriber (e.g., a slow SSE
  // consumer in Story 7.6) doesn't disrupt the write path.
  const eventHub = new StagedWritesEventHub({
    onListenerError: (err, event) => {
      logger.warn(
        { err, event_type: event.type, batch_id: 'batch_id' in event ? event.batch_id : undefined },
        'staged-writes hub: listener threw',
      );
    },
  });

  // Story 7.2: per-batch chunked-commit buffer. Default chunk size 10;
  // overridable via env var for operations tuning.
  const chunkSizeEnv = process.env.ANCESTRY_BATCH_CHUNK_SIZE;
  const chunkSize = chunkSizeEnv ? Number.parseInt(chunkSizeEnv, 10) : 10;
  const batchCommitBuffer = new BatchCommitBuffer({
    chunkSize: Number.isInteger(chunkSize) && chunkSize > 0 ? chunkSize : 10,
  });

  // Story 7.2: startup-recovery for orphaned uncommitted staging files.
  // If the previous server process crashed mid-batch (chunked-commit
  // pending), the staging files are on disk but uncommitted. Rollup-
  // commit them now so subsequent stages don't accidentally bundle them
  // into an unrelated chunk.
  try {
    const { recoverOrphanStagingFiles } = await import('./recovery.js');
    await recoverOrphanStagingFiles({
      dataRepoRoot,
      index,
      logger,
      ...(identity ? { identity } : {}),
    });
  } catch (err) {
    logger.warn({ err }, 'staging_recovery: deferred-import or run failed');
  }

  const ctx: ServerContext = {
    dataRepoRoot,
    index,
    validator,
    logger,
    ...(identity ? { identity } : {}),
    port,
    now: options.now ?? (() => new Date().toISOString()),
    eventHub,
    batchCommitBuffer,
    releaseLock,
  };
  enableBranches(ctx, resolveBranchPoolSettings(settings));

  // Story 26.4 — remove attachment temp files a crash left behind (upload spools, accessor copies).
  try {
    const { sweepAttachmentTemp } = await import('@ancestry-manager/core');
    const removed = await sweepAttachmentTemp(dataRepoRoot);
    if (removed > 0) logger.info({ removed }, 'removed stale attachment temp files');
  } catch (err) {
    logger.warn({ err }, 'attachment temp sweep failed; continuing');
  }

  // Story 26.3 — open the configured blob store (S3 behind the cache + outbox).
  // The drainer is started by index.ts once the server listens.
  try {
    const configured = await openConfiguredBlobStore({ config: blobConfig, dataRepoRoot, logger });
    if (configured) {
      ctx.blobStore = configured.store;
      if (configured.cached) ctx.blobCache = configured.cached;
      ctx.signedUrlSeconds = configured.signedUrlSeconds;
      ctx.signedUrlMediaSeconds = configured.signedUrlMediaSeconds;
      ctx.blobRedirect = configured.redirect;
      // Story 26.5 — thumbnails now live in the store (derived blobs); the old
      // folder is derived state nobody reads any more. Remove it once.
      // Once (a marker records it): records without a usable sha256 still use the folder afterwards.
      const marker = path.join(stateDir(dataRepoRoot), 'thumbs-retired');
      if (!(await readFile(marker, 'utf8').then(() => true, () => false))) {
        try {
          await rm(path.join(stateDir(dataRepoRoot), 'thumbs'), { recursive: true, force: true });
          await writeFile(marker, `thumbnails moved to the blob store on ${new Date().toISOString()}\n`, 'utf8');
        } catch (err) {
          logger.warn({ err: (err as Error).message }, 'could not remove the retired thumbnail folder; it can be deleted by hand');
        }
      }
      logger.info({ driver: configured.store.driver }, configured.describe);
    }
  } catch (err) {
    releaseLock();
    index.close();
    throw err;
  }

  // Story 14.3 — instantiate the extraction queue + scan for pending PDFs
  // left over from a previous crash. Resume is non-fatal; the server starts
  // either way.
  const { ExtractionQueue } = await import('./attachments/extraction-queue.js');
  const { resumePendingExtractions } = await import('./attachments/extraction-resume.js');
  ctx.extractionQueue = new ExtractionQueue(ctx);
  try {
    await resumePendingExtractions(ctx, ctx.extractionQueue);
  } catch (err) {
    logger.warn({ err }, 'extraction_resume: top-level error — continuing startup');
  }
  // Story 35.8 — PDF text of an index built anew: from the text cache, and the
  // PDFs still missing read again, all in the background (the server does not
  // wait for it; the restore yields between chunks). Counts-only log; an
  // error is logged by its code only (a message can carry a path, 35.6).
  {
    const { restoreAttachmentTextOnOpen, errorCode } = await import('./attachments/text-restore.js');
    void restoreAttachmentTextOnOpen(ctx, ctx.extractionQueue, { where: 'start' }).catch((err: unknown) => {
      logger.warn({ err_code: errorCode(err) }, 'attachment_text_restore: failed — continuing; run pnpm index:rebuild');
    });
  }

  // Story 14.4 — one-shot ffprobe-availability probe. Result attached to
  // ctx; never re-probed (server restart picks up newly-installed binaries).
  const { probeFfprobeAvailability } = await import('./attachments/ffprobe-availability.js');
  try {
    ctx.ffprobeStatus = await probeFfprobeAvailability();
    logger.info(
      {
        msg: 'ffprobe_probe',
        available: ctx.ffprobeStatus.available,
        // P15 — include binary_path on success for operator visibility.
        ...(ctx.ffprobeStatus.available
          ? { binary_path: ctx.ffprobeStatus.binary_path }
          : { reason: ctx.ffprobeStatus.reason }),
      },
      'ffprobe_probe',
    );
    // Review patch P2 (H1) — pin fluent-ffmpeg's runtime binary to the probed
    // one. Without this, fluent-ffmpeg re-searches PATH on each invocation;
    // PATH mutation or FFPROBE_PATH appearing post-probe would resolve to a
    // DIFFERENT binary than was probed. Also closes the Windows `.bat`-in-
    // PATHEXT surface (review L12) since we now ignore PATH entirely at
    // runtime.
    if (ctx.ffprobeStatus.available) {
      const ffmpegModule = await import('fluent-ffmpeg');
      (ffmpegModule.default as unknown as {
        setFfprobePath: (p: string) => void;
      }).setFfprobePath(ctx.ffprobeStatus.binary_path);
    }
  } catch (err) {
    logger.warn({ err }, 'ffprobe_probe: top-level error — assuming not_in_path');
    ctx.ffprobeStatus = { available: false, reason: 'spawn_error' };
  }

  return ctx;
}

/**
 * Acquire the per-process PID lockfile under
 * `<data_repo_root>/.ancestry-manager-state/server.lock`.
 *
 * Behavior:
 *   - If the lockfile doesn't exist: create it exclusively (O_EXCL) with
 *     the current PID and return a release function that unlinks it on
 *     shutdown.
 *   - If the lockfile exists AND the recorded PID is alive: throw a
 *     typed error with the offending PID, the data_repo_root, and the
 *     remediation. This is the fast-fail path that turns a 30-second
 *     opaque MCP timeout into an immediate "stop the other process"
 *     diagnostic.
 *   - If the lockfile exists but the recorded PID is dead (process.kill
 *     throws ESRCH) OR the lockfile is unparseable: auto-recover —
 *     overwrite with the current PID and continue. Standard Unix idiom
 *     (pidfile after a crash). The rare false-positive (PID recycled to
 *     an unrelated process between check and overwrite) is acceptable
 *     vs. the worst-after-every-crash UX of requiring manual cleanup.
 *
 * Exported for direct testing.
 */
/** Lock files this process holds (so our own pid in a lock can be told apart from a leftover). */
const heldLocks = new Set<string>();

export async function acquireServerLock(dataRepoRoot: string): Promise<() => void> {
  // Story 28.2 review: one lock per repo, always in the repo's own (ignored) state
  // folder, so a server and a CLI with different ANCESTRY_STATE_DIR still see each other.
  const lockPath = serverLockPath(dataRepoRoot);
  const lockDir = path.dirname(lockPath);
  await mkdir(lockDir, { recursive: true });
  await writeFile(path.join(lockDir, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
  const myPid = process.pid;

  while (true) {
    try {
      await writeFile(lockPath, serverLockContent(myPid), { flag: 'wx' });
      heldLocks.add(lockPath);
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      // Lockfile exists — read it and decide.
      let holder: ServerLockHolder | null;
      try {
        holder = parseServerLock(await readFile(lockPath, 'utf8'));
      } catch {
        holder = null;
      }
      if (holder === null) {
        // Unreadable or unparseable lockfile → treat as stale; unlink + retry.
        try {
          unlinkSync(lockPath);
        } catch {
          // ignore — concurrent unlink race; retry the wx-create.
        }
        continue;
      }
      const existingPid = holder.pid;
      // Story 28.4: our own pid in a lock this process doesn't hold is a leftover from a killed
      // earlier run that had the same pid (containers number processes from 1 on every start).
      if (existingPid === myPid && !heldLocks.has(lockPath)) {
        try {
          unlinkSync(lockPath);
        } catch {
          // ignore — retry the wx-create
        }
        continue;
      }
      // Alive = the pid exists AND (where /proc records it) has the start time the lock
      // recorded; a recycled pid in a recreated container doesn't count (core/config/server-lock.ts).
      const alive = lockHolderAlive(holder);
      if (alive) {
        throw new Error(
          `ancestry-manager server is already running (pid ${existingPid}) against data_repo_root=${dataRepoRoot}. Stop the other process or point this one at a different data_repo_root.`,
        );
      }
      // Stale: silently overwrite and continue (standard Unix pidfile
      // recovery after a crash).
      try {
        unlinkSync(lockPath);
      } catch {
        // Concurrent removal — retry the wx-create.
      }
      // loop back to retry
    }
  }

  // Register process-exit cleanup. Using sync unlink because exit
  // handlers can't await; the tests' release function below performs
  // the same operation deterministically.
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    heldLocks.delete(lockPath);
    try {
      unlinkSync(lockPath);
    } catch {
      // Already gone — fine.
    }
  };
  // process.on returns the EventEmitter; attach once-style guards.
  const onExit = (): void => release();
  const onSignal = (sig: NodeJS.Signals): void => {
    release();
    // Re-raise the default behavior so the parent's exit signal isn't
    // swallowed. Using process.kill(process.pid, sig) restores the
    // default disposition.
    process.kill(process.pid, sig);
  };
  process.once('exit', onExit);
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  return release;
}

