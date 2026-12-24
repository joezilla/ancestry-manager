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
