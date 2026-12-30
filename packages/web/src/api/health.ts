import { apiGet, type ApiOptions, type ApiResult } from './client';

/**
 * Story 26.3 — `GET /api/health`: the blob store and its upload queue.
 * Mirrors the server's `HealthResponse` (the web app never imports core).
 */
export interface OutboxStatus {
  pending: number;
  bytes: number;
  oldest?: string;
  failed: number;
  last_error?: string;
  next_attempt?: string;
  online: boolean;
}

export interface HealthResponse {
  ok: true;
  version: string;
  /** The server's build (absent on older servers). */
  build?: { revision: string | null; built_at: string | null; started_at: string };
  /** Story 31.2 — the data repo branch the app works on. */
  branch?: string | null;
  /** Story 28.3 — starting | setup-required | ready (absent on older servers = ready). */
  status?: 'starting' | 'setup-required' | 'ready';
  /** Story 28.3 — true in server mode (the Docker container). */
  server_mode?: boolean;
  blob_store: {
    configured: boolean;
    driver?: 'local' | 's3';
    outbox?: OutboxStatus;
    outbox_error?: string;
  };
}

export function getHealth(opts?: ApiOptions): Promise<ApiResult<HealthResponse>> {
  return apiGet<HealthResponse>('/api/health', opts);
}

/** Story 26.4b — `GET /api/blob_queue`: the blobs waiting in the outbox. */
export interface BlobQueueResponse {
  configured: boolean;
  queued: Array<{ sha256: string; size: number; since?: string }>;
  truncated?: boolean;
}

export function getBlobQueue(opts?: ApiOptions): Promise<ApiResult<BlobQueueResponse>> {
  return apiGet<BlobQueueResponse>('/api/blob_queue', opts);
}
