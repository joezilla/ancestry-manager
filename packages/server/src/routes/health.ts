import type { FastifyInstance } from 'fastify';
import { appVersion, type OutboxStatus } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

/**
 * Story 26.3 — `GET /api/health`: liveness plus the blob store and its
 * upload queue (spec §3). Cheap: no network call (`online` is the
 * drainer's last known state). Never secrets or paths.
 */
export interface HealthResponse {
  ok: true;
  version: string;
  blob_store: {
    configured: boolean;
    driver?: 'local' | 's3';
    outbox?: OutboxStatus;
    /** Set when the upload queue couldn't be read (health still answers). */
    outbox_error?: string;
  };
}

export function registerHealthRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const store = ctx.blobStore;
    if (!store) return { ok: true, version: appVersion(), blob_store: { configured: false } };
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
      ok: true,
      version: appVersion(),
      blob_store: {
        configured: true,
        ...(driver === 'local' || driver === 's3' ? { driver } : {}),
        ...(outbox ? { outbox } : {}),
        ...(outboxError ? { outbox_error: outboxError } : {}),
      },
    };
  });
}

/** Story 26.4b — `GET /api/blob_queue`: the blobs waiting in the outbox (the web's "waiting to upload" badge). */
export interface BlobQueueResponse {
  configured: boolean;
  queued: Array<{ sha256: string; size: number; since?: string }>;
  /** True when more blobs are queued than listed. */
  truncated?: boolean;
}

/** Most blobs listed at once; the badge needs only the ones on screen, and the queue is normally short. */
export const BLOB_QUEUE_LIST_MAX = 5000;

export function registerBlobQueueRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/blob_queue', async (): Promise<BlobQueueResponse> => {
    // No store, or the local driver (no outbox): nothing ever waits.
    if (!ctx.blobStore || !ctx.blobCache) return { configured: ctx.blobStore !== undefined, queued: [] };
    const queued: BlobQueueResponse['queued'] = [];
    let truncated = false;
    for await (const b of ctx.blobCache.listQueued()) {
      if (queued.length >= BLOB_QUEUE_LIST_MAX) {
        truncated = true;
        break;
      }
      queued.push({ sha256: b.sha256, size: b.size, ...(b.modified ? { since: b.modified } : {}) });
    }
    return { configured: true, queued, ...(truncated ? { truncated } : {}) };
  });
}
