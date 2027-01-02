import type { FastifyInstance } from 'fastify';
import { currentBranch, describeBlobsFromHistory, readEntity, type OutboxStatus } from '@otlet/core';
import { canReadAttachment } from '../attachments/serving-policy.js';
import { buildInfo } from '../build-info.js';
import type { ServerContext } from '../context.js';

/**
 * `GET /api/health`: liveness plus the blob store and its
 * upload queue (spec §3). Cheap: no network call (`online` is the
 * drainer's last known state). Never secrets or paths.
 */
export interface HealthResponse {
  ok: true;
  version: string;
  /** The server's build: commit, build time, and when this process started (About dialog). */
  build: { revision: string | null; built_at: string | null; started_at: string };
  /** The data repo branch the app works on (null: detached or no commits yet). */
  branch: string | null;
  /** Branch contexts open beside main now. */
  open_branches: number;
  /** `starting` (503), setup-required or ready (ADR-P5 decision 10). */
  status: 'starting' | 'setup-required' | 'ready';
  /** True in server mode (the Docker container). */
  server_mode: boolean;
  blob_store: {
    configured: boolean;
    driver?: 'local' | 's3';
    outbox?: OutboxStatus;
    /** Set when the upload queue couldn't be read (health still answers). */
    outbox_error?: string;
  };
}

export function registerHealthRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/health', async (_req, reply): Promise<HealthResponse> => {
    const status = ctx.lifecycle?.status ?? 'ready';
    const b = buildInfo();
    const branch = await currentBranch(ctx.main?.root ?? ctx.dataRepoRoot).catch(() => null);
    const base = { ok: true as const, version: b.version, build: { revision: b.revision, built_at: b.built_at, started_at: b.started_at }, branch, open_branches: ctx.branches?.openNames().length ?? 0, status, server_mode: ctx.serverMode === true };
    // Not ready yet → 503, so the container healthcheck waits.
    if (status === 'starting') reply.code(503);
    const store = ctx.blobStore;
    if (!store) return { ...base, blob_store: { configured: false } };
    const driver = store.driver === 'cached' ? ctx.blobCache?.remoteDriver : store.driver;
    let outbox: OutboxStatus | undefined;
    let outboxError: string | undefined;
    if (ctx.blobCache) {
      try {
        outbox = await ctx.blobCache.outboxStatus();
      } catch (err) {
        // Liveness must not fail because the queue folder is unreadable; say so instead.
        ctx.logger.warn({ err: (err as Error).message }, 'health: could not read the blob upload queue');
        outboxError = 'the upload queue could not be read';
      }
    }
    return {
      ...base,
      blob_store: {
        configured: true,
        ...(driver === 'local' || driver === 's3' ? { driver } : {}),
        ...(outbox ? { outbox } : {}),
        ...(outboxError ? { outbox_error: outboxError } : {}),
      },
    };
  });
}

/** `GET /api/blob_queue`: the blobs waiting in the outbox (the web's "waiting to upload" badge, the Storage card's stuck list). */
export interface BlobQueueItem {
  sha256: string;
  size: number;
  /** When it was queued (ISO). */
  since?: string;
  /** `sending` now, `stuck` (refused for good or failing again and again; still retried), else `waiting`. */
  state: 'waiting' | 'sending' | 'stuck';
  /** Failed sends in a row. */
  attempts: number;
  /** The last failure (no secrets or paths). */
  last_error?: string;
  /** With `?names=1`, for stuck files: the attachment that uses the file and its name, when known. */
  attachment_id?: string;
  name?: string;
}

export interface BlobQueueResponse {
  configured: boolean;
  queued: BlobQueueItem[];
  /** With `?names=1`: the stuck files (from the whole queue, at most 50), named where known and readable. */
  stuck?: BlobQueueItem[];
  /** True when more blobs are queued than listed. */
  truncated?: boolean;
}

/** Most blobs listed at once; the badge needs only the ones on screen, and the queue is normally short. */
export const BLOB_QUEUE_LIST_MAX = 5000;
/** Most stuck files named at once (`?names=1`, the Storage card). */
export const BLOB_QUEUE_NAMES_MAX = 50;

export function registerBlobQueueRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get<{ Querystring: { names?: string } }>('/api/blob_queue', async (req): Promise<BlobQueueResponse> => {
    // No store, or the local driver (no outbox): nothing ever waits.
    if (!ctx.blobStore || !ctx.blobCache) return { configured: ctx.blobStore !== undefined, queued: [] };
    // The drainer's in-memory queue (no folder scan per poll), oldest first.
    const all = ctx.blobCache.queueSnapshot();
    const truncated = all.length > BLOB_QUEUE_LIST_MAX;
    const queued: BlobQueueItem[] = all.slice(0, BLOB_QUEUE_LIST_MAX).map((b) => ({
      sha256: b.sha256,
      size: b.size,
      since: b.since,
      state: b.state,
      attempts: b.attempts,
      ...(b.last_error ? { last_error: b.last_error } : {}),
    }));
    // Stuck files by name (the Storage card): what the data repo knows about each file.
    // From the whole queue (a stuck file may sit past the listed part), named only where the read hook allows.
    let stuckNamed: BlobQueueItem[] | undefined;
    if (req.query?.names === '1') {
      const stuckAll = all.filter((b) => b.state === 'stuck');
      const stuck: BlobQueueItem[] = stuckAll.slice(0, BLOB_QUEUE_NAMES_MAX).map((b) => ({
        sha256: b.sha256,
        size: b.size,
        since: b.since,
        state: b.state,
        attempts: b.attempts,
        ...(b.last_error ? { last_error: b.last_error } : {}),
      }));
      if (stuck.length > 0) {
        const root = ctx.main?.root ?? ctx.dataRepoRoot;
        const known = await describeBlobsFromHistory(root, stuck.map((q) => q.sha256)).catch((err: unknown) => {
          ctx.logger.warn({ err: (err as Error).message }, 'blob_queue: could not look up the names of stuck files');
          return new Map<string, { attachment_id: string | null; original_filename: string | null }>();
        });
        for (const q of stuck) {
          const k = known.get(q.sha256);
          if (!k) continue;
          try {
            if (k.attachment_id) {
              const record = (await readEntity(root, 'attachment', k.attachment_id).catch(() => null))?.frontmatter as Record<string, unknown> | undefined;
              // A record the caller may not read: no name, no id.
              if (record && !canReadAttachment(ctx, record, req)) continue;
              if (record) q.attachment_id = k.attachment_id;
            }
            let name: string | null | undefined = k.original_filename;
            if (q.attachment_id) {
              try {
                name = ctx.index.db.prepare<[string], { display_name: string | null }>('SELECT display_name FROM entities WHERE id = ?').get(q.attachment_id)?.display_name ?? name;
              } catch {
                // The index is busy or not built yet: the file name will do.
              }
            }
            if (name) q.name = name;
          } catch (err) {
            ctx.logger.warn({ err: (err as Error).message }, 'blob_queue: could not name a stuck file');
          }
        }
      }
      stuckNamed = stuck;
      // The listed items carry the same names.
      const byId = new Map(stuck.map((q) => [q.sha256, q]));
      for (let i = 0; i < queued.length; i++) {
        const named = byId.get(queued[i]!.sha256);
        if (named) queued[i] = named;
      }
    }
    return { configured: true, queued, ...(truncated ? { truncated } : {}), ...(stuckNamed ? { stuck: stuckNamed } : {}) };
  });
}
