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
  /** What a delete would be checked against (looked up locally, no fetch). */
  upstream?: { name: string | null; remotes: boolean; problem?: string };
}

/** Most blobs one delete request may name (the server's cap); larger lists are sent in batches. */
export const DELETE_BATCH_MAX = 10_000;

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

/** Delete in batches of the server's cap, one after another; the results are merged. Stops at the first failing batch. */
export async function deleteUnreferencedBlobsInBatches(sha256s: readonly string[]): Promise<DeleteUnreferencedResult> {
  const merged: DeleteUnreferencedResult = { deleted: [], skipped: [], reclaimed_bytes: 0, upstream: null };
  const reports: string[] = [];
  for (let i = 0; i < sha256s.length; i += DELETE_BATCH_MAX) {
    const r = (await deleteUnreferencedBlobs(sha256s.slice(i, i + DELETE_BATCH_MAX))).data;
    merged.deleted.push(...r.deleted);
    merged.skipped.push(...r.skipped);
    merged.reclaimed_bytes += r.reclaimed_bytes;
    merged.upstream = r.upstream;
    if (r.report_path) reports.push(r.report_path);
  }
  if (reports.length > 0) merged.report_path = reports.join(', ');
  return merged;
}
