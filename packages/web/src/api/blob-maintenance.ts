import { apiGet, apiPost, type ApiResult } from './client';

/**
 * Story 26.4b — the Storage maintenance screen's API (human-only routes; not
 * MCP tools). Mirrors core's `BlobAuditReport` / `UnreferencedReport` /
 * `DeleteUnreferencedResult` (the web app never imports core).
 */

export interface BlobAuditReport {
  missing_blobs: Array<{ attachment_id: string; sha256: string }>;
  unreferenced_blobs: Array<{ sha256: string; size: number; modified?: string }>;
  size_mismatches: Array<{ attachment_id: string; sha256: string; record_size: number; stored_size: number }>;
  shared_blobs: Array<{ sha256: string; attachment_ids: string[] }>;
  invalid_records: Array<{ attachment_id: string; problem: string }>;
  totals: { records: number; blob_records: number; stored_blobs: number; stored_bytes: number; staged_references: number; queued: number };
}

export interface UnreferencedBlob {
  sha256: string;
  size: number;
  modified?: string;
  age_days?: number;
  recently_used?: boolean;
}

export interface UnreferencedReport {
  deletable: UnreferencedBlob[];
  within_grace: UnreferencedBlob[];
  age_unknown: UnreferencedBlob[];
  grace_days: number;
}

export interface DeleteUnreferencedResult {
  deleted: Array<{ sha256: string; size: number }>;
  skipped: Array<{ sha256: string; reason: string }>;
  reclaimed_bytes: number;
  report_path?: string;
  /** The upstream the clone was checked against; null when it has none. */
  upstream: string | null;
}

export const blobMaintenanceKeys = {
  audit: ['blob-maintenance', 'audit'] as const,
  unreferenced: ['blob-maintenance', 'unreferenced'] as const,
};

export function getBlobAudit(): Promise<ApiResult<BlobAuditReport>> {
  return apiGet<BlobAuditReport>('/api/blobs/audit');
}

export function getUnreferencedBlobs(): Promise<ApiResult<UnreferencedReport>> {
  return apiGet<UnreferencedReport>('/api/blobs/unreferenced');
}

export function deleteUnreferencedBlobs(sha256s: string[]): Promise<ApiResult<DeleteUnreferencedResult>> {
  return apiPost<{ sha256s: string[]; confirmed: true }, DeleteUnreferencedResult>('/api/blobs/delete_unreferenced', { sha256s, confirmed: true });
}
