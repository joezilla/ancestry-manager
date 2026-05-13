import type { Logger } from 'pino';
import pino from 'pino';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  BatchCommitBuffer,
  IndexDatabase,
  indexDatabasePath,
  SchemaValidator,
  StagedWritesEventHub,
} from '@ancestry-manager/core';

/**
 * Per-process server context. Built once at startup, shared by every route
 * handler and MCP tool. Owns the data-repo handle, the SQLite index, the
 * schema validator, and the structured logger.
 *
 * `identity` is optional — if present, it is used as the git author/committer
 * for commits the server originates (i.e., all of them). If absent, commits
 * defer to the data repo's local `git config`.
 */
export interface ServerContext {
  dataRepoRoot: string;
  index: IndexDatabase;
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
  const dataRepoRoot =
    options.dataRepoRoot ??
    process.env.ANCESTRY_DATA_REPO_ROOT ??
    (await readDataRepoRootFromConfig());
  if (!dataRepoRoot || dataRepoRoot.length === 0) {
    throw new Error(
      'data_repo_root is not configured. Set ANCESTRY_DATA_REPO_ROOT env var or add data_repo_root="<path>" to .ancestry-manager.toml.',
    );
  }

  const identity = await readIdentityFromConfig();
  const port = options.port ?? Number.parseInt(process.env.PORT ?? '3000', 10);

  // CRITICAL: write Pino logs to STDERR (fd 2), never stdout (fd 1).
  // The MCP stdio transport uses stdout exclusively for JSON-RPC frames;
  // any non-protocol byte there corrupts the stream and Claude Desktop
  // reports parse errors. Standard rule for stdio MCP servers.
  const logger =
    options.logger ??
    pino(
      {
        level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'development' ? 'debug' : 'info'),
      },
      process.stderr,
    );

  const index = options.useInMemoryIndex
    ? await IndexDatabase.openInMemory()
    : await IndexDatabase.open(indexDatabasePath(dataRepoRoot));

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
      logger,
      ...(identity ? { identity } : {}),
    });
  } catch (err) {
    logger.warn({ err }, 'staging_recovery: deferred-import or run failed');
  }

  return {
    dataRepoRoot,
    index,
    validator,
    logger,
    ...(identity ? { identity } : {}),
    port,
    now: options.now ?? (() => new Date().toISOString()),
    eventHub,
    batchCommitBuffer,
  };
}

/**
 * Tiny single-purpose TOML reader for `.ancestry-manager.toml` — looks up
 * exactly one key. The PRD/architecture says the file is greenfield in v0.1
 * and contains a small flat key=value section; a 20-line parser is enough.
 * If/when the format grows, swap in a real TOML lib (`@iarna/toml`).
 */
async function readDataRepoRootFromConfig(): Promise<string | undefined> {
  return readTomlString('data_repo_root');
}

async function readIdentityFromConfig(): Promise<
  { name: string; email: string } | undefined
> {
  // Convention: `[git_identity] \n name = "..." \n email = "..."`. Optional.
  // For v0.1 we read flat scalars `git_identity_name` and `git_identity_email`
  // — keeps the parser trivial; revisit when adding sections.
  const name = await readTomlString('git_identity_name');
  const email = await readTomlString('git_identity_email');
  if (name && email) return { name, email };
  return undefined;
}

async function readTomlString(key: string): Promise<string | undefined> {
  const filePath = path.join(process.cwd(), '.ancestry-manager.toml');
  try {
    const raw = await readFile(filePath, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"$/);
      if (m && m[1] === key) return m[2];
    }
    return undefined;
  } catch {
    return undefined;
  }
}
