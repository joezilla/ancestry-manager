import { apiGet, type ApiOptions, type ApiResult } from './client';

/**
 * `GET /api/health`: the blob store and its upload queue.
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
  /** Sending right now; stuck files being retried count as stuck (absent on older servers). */
  in_flight?: number;
  /** Backing off after a failed send, not stuck (absent on older servers). */
  retrying?: number;
  /** Refused for good or failing again and again; still queued and retried. */
  stuck?: number;
  /** Why the oldest stuck file is stuck. */
  stuck_reason?: string;
  sent_last_10_min?: number;
  /** Free space on the state volume. */
  free_bytes?: number;
}

export interface HealthResponse {
  ok: true;
  version: string;
  /** The server's build (absent on older servers). */
  build?: { revision: string | null; built_at: string | null; started_at: string };
  /** The data repo branch the app works on. */
  branch?: string | null;
  /** `starting` | setup-required | ready (absent on older servers = ready). */
  status?: 'starting' | 'setup-required' | 'ready';
  /** True in server mode (the Docker container). */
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

/** One file waiting in the outbox. */
export interface BlobQueueItem {
  sha256: string;
  size: number;
  since?: string;
  /** Absent on older servers. */
  state?: 'waiting' | 'sending' | 'stuck';
  attempts?: number;
  last_error?: string;
  /** With `names`: the attachment using a stuck file, and its name, when known. */
  attachment_id?: string;
  name?: string;
}

/** `GET /api/blob_queue`: the blobs waiting in the outbox. */
export interface BlobQueueResponse {
  configured: boolean;
  queued: BlobQueueItem[];
  truncated?: boolean;
  /** With `names`: the stuck files from the whole queue (at most 50), named where known. */
  stuck?: BlobQueueItem[];
}

/** `names`: stuck files come with their attachment and name (the Storage card). */
export function getBlobQueue(opts?: ApiOptions & { names?: boolean }): Promise<ApiResult<BlobQueueResponse>> {
  const { names, ...rest } = opts ?? {};
  return apiGet<BlobQueueResponse>(names ? '/api/blob_queue?names=1' : '/api/blob_queue', rest);
}
