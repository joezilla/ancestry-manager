import { apiGet, apiPost, type ApiResult } from './client';

/**
 * Story 26.4b — the Storage maintenance screen's API (human-only routes; not
 * MCP tools). Mirrors core's `BlobAuditReport` / `UnreferencedReport` /
 * `DeleteUnreferencedResult` (the web app never imports core).
 */

/** Story 32.7 — a record that uses an attachment, by name. */
export interface UsedBy {
  id: string;
  type: string | null;
  display_name: string | null;
  role: string | null;
}

/** Story 32.7 — an attachment's file name and the records that use it. */
export interface AttachmentInfo {
  name: string | null;
  used_by: UsedBy[];
}

/** Story 32.7 — what history knows about an unused file. */
export interface LastKnown {
  attachment_id: string | null;
  original_filename: string | null;
  mime: string | null;
  kind: string | null;
  unused_since: string | null;
  last_used_by: { id: string; type: string | null; display_name: string | null; deleted: boolean } | null;
  /** The attachment record still exists (its file was replaced): who uses it now. */
  still_used_by?: UsedBy[];
}

export interface BlobAuditReport {
  missing_blobs: Array<{ attachment_id: string; sha256: string }>;
  unreferenced_blobs: Array<{ sha256: string; size: number; modified?: string }>;
  size_mismatches: Array<{ attachment_id: string; sha256: string; record_size: number; stored_size: number }>;
  shared_blobs: Array<{ sha256: string; attachment_ids: string[] }>;
  invalid_records: Array<{ attachment_id: string; problem: string }>;
  totals: { records: number; blob_records: number; stored_blobs: number; stored_bytes: number; staged_references: number; queued: number };
  /** Story 32.7 — names for every attachment listed above. */
  attachments?: Record<string, AttachmentInfo>;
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
  /** Story 32.7 — by sha256: name, type and last use, when history knows them. */
  last_known?: Record<string, LastKnown>;
  /** Story 32.7 — the data repo is on this branch, not main: files used only on main look unused, and deleting is refused. */
  off_main_branch?: string | null;
  /** Story 29.4 — branches other than main: while any exist, deleting is refused (files used only there would look unused). */
  other_branches?: number;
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

/** Story 32.7 — one stored file's bytes (shown inline only for safe types). */
export function blobContentUrl(sha256: string): string {
  return `/api/blobs/content/${sha256}`;
}

export interface VerifyBlobResult {
  sha256: string;
  ok: boolean;
  problem?: 'not_stored' | 'hash_mismatch' | 'unreadable';
  size?: number;
  actual_sha256?: string;
  detail?: string;
}

/** Story 32.7 — read one stored file back and check it against its fingerprint. */
export function verifyBlob(sha256: string): Promise<ApiResult<VerifyBlobResult>> {
  return apiGet<VerifyBlobResult>(`/api/blobs/verify/${sha256}`);
}
