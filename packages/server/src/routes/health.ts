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
  };
}

export function registerHealthRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const store = ctx.blobStore;
    if (!store) return { ok: true, version: appVersion(), blob_store: { configured: false } };
    const driver = store.driver === 'cached' ? ctx.blobCache?.remoteDriver : store.driver;
    return {
      ok: true,
      version: appVersion(),
      blob_store: {
        configured: true,
        ...(driver === 'local' || driver === 's3' ? { driver } : {}),
        ...(ctx.blobCache ? { outbox: await ctx.blobCache.outboxStatus() } : {}),
      },
    };
  });
}
