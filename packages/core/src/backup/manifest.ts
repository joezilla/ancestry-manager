import { blobKey as storeBlobKey } from '../blobs/keys.js';

/**
 * Story 26.8 — the export manifest: what a full export contains, with
 * checksums, so an import can prove the archive is complete before it
 * writes anything.
 */

export const EXPORT_FORMAT = 'ancestry-manager-export';
export const EXPORT_FORMAT_VERSION = 1;
export const MANIFEST_FILE = 'manifest.json';
export const BUNDLE_FILE = 'repo.bundle';
export const BLOBS_DIR = 'blobs';

export interface ExportManifest {
  format: typeof EXPORT_FORMAT;
  format_version: number;
  created_at: string;
  app_version: string;
  git_version: string;
  /** `{ ref: 'refs/heads/main' }` for a branch, `{ detached: '<sha>' }` otherwise. */
  head: { ref: string; sha: string } | { detached: string };
  /** Every ref in the bundle (local branches and tags) → object SHA. */
  refs: Record<string, string>;
  bundle: { file: string; sha256: string; size: number };
  /** Blob-store blobs (Epic 26), sorted by sha256. Empty in a data-only export. */
  blobs: Array<{ sha256: string; size: number }>;
  /**
   * Story 26.7 T10a — `full`: every blob in the store was copied (and every blob
   * an attachment record at HEAD needs is among them); `data-only`: git only.
   * Missing in exports made before T10a (they held git only).
   */
  blobs_mode?: 'full' | 'data-only';
  /** Distinct blobs the attachment records at HEAD need (`storage: blob`). Missing before T10a. */
  blobs_referenced?: number;
  /** Entity files per type at HEAD, by the counting rule `rebuildIndex` uses (flat and Story 26.6 bucket folders; each id once). */
  entity_counts: Record<string, number>;
  /** Files under `staging/` at HEAD. */
  staging_count: number;
  /** All tracked files at HEAD. */
  tracked_files: number;
  /** Remote names only — URLs can embed credentials and are never exported. */
  remotes: string[];
  /** The repository's object format (missing in early exports means sha1). */
  object_format?: 'sha1' | 'sha256';
  /** Present when the export was taken with uncommitted changes (not exported). */
  dirty_at_export?: { count: number };
}

/** A backup failure with a stable code for callers and the CLI. */
export class BackupError extends Error {
  constructor(
    readonly code:
      | 'not_a_repo'
      | 'no_commits'
      | 'shallow'
      | 'dirty'
      | 'out_exists'
      | 'no_space'
      | 'bad_manifest'
      | 'checksum'
      | 'bundle_invalid'
      | 'target_not_empty'
      | 'no_blob_sink'
      | 'blobs_incomplete'
      | 'refs_mismatch'
      | 'verification_failed'
      | 'io'
      | 'usage',
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const GIT_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** The blob's path inside an export (the blob-store key, `blobs/<aa>/<bb>/<sha256>`); a bad hash is a bad manifest. */
export function exportBlobPath(sha256: string): string {
  try {
    return storeBlobKey(sha256);
  } catch {
    throw new BackupError('bad_manifest', `not a sha256: ${sha256}`);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Validate a parsed manifest; throws `BackupError('bad_manifest')` naming the first problem. */
export function parseManifest(raw: unknown): ExportManifest {
  const bad = (what: string): never => {
    throw new BackupError('bad_manifest', `manifest.json: ${what}`);
  };
  if (!isRecord(raw)) return bad('not an object');
  if (raw.format !== EXPORT_FORMAT) return bad(`unknown format ${JSON.stringify(raw.format)}`);
  if (!isCount(raw.format_version) || raw.format_version < 1) return bad('format_version missing');
  if (raw.format_version > EXPORT_FORMAT_VERSION) {
    return bad(`format_version ${raw.format_version} is newer than this app supports (${EXPORT_FORMAT_VERSION})`);
  }
  for (const k of ['created_at', 'app_version', 'git_version'] as const) {
    if (typeof raw[k] !== 'string') bad(`${k} missing`);
  }
  const head = raw.head;
  if (!isRecord(head)) return bad('head missing');
  if ('detached' in head) {
    if (typeof head.detached !== 'string' || !GIT_SHA.test(head.detached)) bad('head.detached is not a SHA');
  } else if (typeof head.ref !== 'string' || !head.ref.startsWith('refs/heads/') || typeof head.sha !== 'string' || !GIT_SHA.test(head.sha)) {
    bad('head must be { ref: refs/heads/…, sha } or { detached }');
  }
  if (!isRecord(raw.refs) || Object.keys(raw.refs).length === 0) return bad('refs missing or empty');
  for (const [name, sha] of Object.entries(raw.refs)) {
    if (!/^refs\/(heads|tags)\/\S+$/.test(name) || typeof sha !== 'string' || !GIT_SHA.test(sha)) bad(`bad ref ${name}`);
  }
  // The head must agree with the refs it names.
  if (typeof head.ref === 'string' && raw.refs[head.ref] !== head.sha) bad(`head ${head.ref} does not match refs`);
  if (raw.object_format !== undefined && raw.object_format !== 'sha1' && raw.object_format !== 'sha256') {
    bad('object_format must be sha1 or sha256');
  }
  const bundle = raw.bundle;
  if (!isRecord(bundle) || bundle.file !== BUNDLE_FILE || typeof bundle.sha256 !== 'string' || !SHA256.test(bundle.sha256) || !isCount(bundle.size)) {
    return bad('bundle entry invalid');
  }
  if (!Array.isArray(raw.blobs)) return bad('blobs missing');
  for (const b of raw.blobs) {
    if (!isRecord(b) || typeof b.sha256 !== 'string' || !SHA256.test(b.sha256) || !isCount(b.size)) bad('bad blob entry');
  }
  if (raw.blobs_mode !== undefined && raw.blobs_mode !== 'full' && raw.blobs_mode !== 'data-only') bad('blobs_mode must be full or data-only');
  if (raw.blobs_mode === 'data-only' && raw.blobs.length > 0) bad('a data-only export lists blobs');
  if (raw.blobs_referenced !== undefined && !isCount(raw.blobs_referenced)) bad('blobs_referenced invalid');
  if (!isRecord(raw.entity_counts)) return bad('entity_counts missing');
  for (const [k, v] of Object.entries(raw.entity_counts)) if (!isCount(v)) bad(`entity_counts.${k} invalid`);
  if (!isCount(raw.staging_count) || !isCount(raw.tracked_files)) return bad('staging_count / tracked_files invalid');
  if (!Array.isArray(raw.remotes) || !raw.remotes.every((r) => typeof r === 'string')) return bad('remotes invalid');
  return raw as unknown as ExportManifest;
}
