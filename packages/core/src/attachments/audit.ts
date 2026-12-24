import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { readEntity } from '../canonical-store/read.js';
import type { BlobListing, BlobStore } from '../blobs/types.js';
import type { IndexDatabase } from '../index-db/database.js';
import { newRequestId } from '../ids/index.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { parseStagingFile } from '../staging/serialize.js';
import { withTransaction } from '../transaction/with-transaction.js';

/**
 * Story 26.4 — blob audit and garbage collection (spec §4, ADR-P1 h; absorbs
 * 15-4 and 15-5). Audit and listing are read-only. Deletion is explicit,
 * confirmed, re-checked at deletion time, and leaves a committed report.
 *
 * References = Attachment records at HEAD (any storage: a v1 file's bytes may
 * also be in the store) ∪ open staged `create_attachment` proposals ∪ blobs
 * queued in the outbox (a cached store), which exist only on this machine.
 */

export interface AuditContext {
  dataRepoRoot: string;
  blobStore: BlobStore;
}

export interface BlobAuditReport {
  /** Blob records whose blob is not in the store. */
  missing_blobs: Array<{ attachment_id: string; sha256: string }>;
  /** Stored blobs nothing references. */
  unreferenced_blobs: Array<{ sha256: string; size: number; modified?: string | undefined }>;
  /** Records whose stored blob has a different size. */
  size_mismatches: Array<{ attachment_id: string; sha256: string; record_size: number; stored_size: number }>;
  /** Blobs used by more than one record (stored once). */
  shared_blobs: Array<{ sha256: string; attachment_ids: string[] }>;
  /** With `verify`: stored blobs whose bytes don't hash to their key. */
  corrupt_blobs?: Array<{ sha256: string; actual_sha256: string }>;
  totals: { records: number; blob_records: number; stored_blobs: number; stored_bytes: number; staged_references: number; queued: number };
}

interface RecordRef {
  id: string;
  sha256: string;
  size: number;
  storage: 'blob' | 'git';
}

/** Every Attachment record's content reference. */
async function attachmentRecords(dataRepoRoot: string): Promise<RecordRef[]> {
  const dir = path.join(dataRepoRoot, ENTITY_DIRECTORIES.attachment);
  const out: RecordRef[] = [];
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!/^AT-[0-9A-HJKMNP-TV-Z]{26}\.md$/.test(name)) continue;
    const fm = (await readEntity(dataRepoRoot, 'attachment', name.slice(0, -3))).frontmatter as Record<string, unknown>;
    if (typeof fm['sha256'] !== 'string' || typeof fm['size_bytes'] !== 'number') continue;
    out.push({ id: name.slice(0, -3), sha256: fm['sha256'], size: fm['size_bytes'], storage: fm['storage'] === 'blob' ? 'blob' : 'git' });
  }
  return out;
}

/**
 * sha256s of open (proposed) create_attachment proposals, read from the
 * staging files on disk (not the index, which could be stale). A staging file
 * that can't be read throws: better no audit than a GC that misses a reference.
 */
async function stagedReferences(dataRepoRoot: string): Promise<Set<string>> {
  const out = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.md')) {
        const { frontmatter } = parseStagingFile(await readFile(p, 'utf8'));
        if (frontmatter.operation !== 'create_attachment' || frontmatter.status !== 'proposed') continue;
        const sha = (frontmatter.payload as Record<string, unknown> | null)?.['sha256'];
        if (typeof sha === 'string') out.add(sha);
      }
    }
  };
  await walk(path.join(dataRepoRoot, 'staging'));
  return out;
}

async function queuedReferences(store: BlobStore): Promise<Set<string>> {
  const out = new Set<string>();
  const queued = (store as Partial<{ listQueued: () => AsyncIterable<BlobListing> }>).listQueued;
  if (typeof queued === 'function') for await (const b of queued.call(store)) out.add(b.sha256);
  return out;
}

async function storedBlobs(store: BlobStore): Promise<Map<string, BlobListing>> {
  const out = new Map<string, BlobListing>();
  for await (const b of store.list()) out.set(b.sha256, b);
  return out;
}

/** Read-only audit of records against the store. */
export async function auditBlobs(ctx: AuditContext, opts: { verify?: boolean } = {}): Promise<BlobAuditReport> {
  const [records, staged, queued, stored] = await Promise.all([
    attachmentRecords(ctx.dataRepoRoot),
    stagedReferences(ctx.dataRepoRoot),
    queuedReferences(ctx.blobStore),
    storedBlobs(ctx.blobStore),
  ]);
  const bySha = new Map<string, RecordRef[]>();
  for (const r of records) bySha.set(r.sha256, [...(bySha.get(r.sha256) ?? []), r]);

  const report: BlobAuditReport = {
    missing_blobs: records.filter((r) => r.storage === 'blob' && !stored.has(r.sha256)).map((r) => ({ attachment_id: r.id, sha256: r.sha256 })),
    unreferenced_blobs: [...stored.values()]
      .filter((b) => !bySha.has(b.sha256) && !staged.has(b.sha256) && !queued.has(b.sha256))
      .map((b) => ({ sha256: b.sha256, size: b.size, ...(b.modified ? { modified: b.modified } : {}) })),
    size_mismatches: records
      .filter((r) => stored.has(r.sha256) && stored.get(r.sha256)!.size !== r.size)
      .map((r) => ({ attachment_id: r.id, sha256: r.sha256, record_size: r.size, stored_size: stored.get(r.sha256)!.size })),
    shared_blobs: [...bySha.entries()].filter(([, rs]) => rs.length > 1).map(([sha256, rs]) => ({ sha256, attachment_ids: rs.map((r) => r.id).sort() })),
    totals: {
      records: records.length,
      blob_records: records.filter((r) => r.storage === 'blob').length,
      stored_blobs: stored.size,
      stored_bytes: [...stored.values()].reduce((s, b) => s + b.size, 0),
      staged_references: staged.size,
      queued: queued.size,
    },
  };
  if (opts.verify) {
    report.corrupt_blobs = [];
    for (const b of stored.values()) {
      const hash = createHash('sha256');
      for await (const chunk of await ctx.blobStore.get(b.sha256)) hash.update(chunk as Buffer);
      const actual = hash.digest('hex');
      if (actual !== b.sha256) report.corrupt_blobs.push({ sha256: b.sha256, actual_sha256: actual });
    }
  }
  return report;
}

export interface UnreferencedBlob {
  sha256: string;
  size: number;
  modified?: string | undefined;
  age_days?: number | undefined;
}

export interface UnreferencedReport {
  /** Past the grace period: may be deleted (with confirmation). */
  deletable: UnreferencedBlob[];
  /** Unreferenced but younger than the grace period (an upload whose record may still come). */
  within_grace: UnreferencedBlob[];
  /** Unreferenced, store time unknown: never proposed for deletion. */
  age_unknown: UnreferencedBlob[];
  grace_days: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function classify(blobs: BlobAuditReport['unreferenced_blobs'], graceDays: number, nowMs: number): UnreferencedReport {
  const out: UnreferencedReport = { deletable: [], within_grace: [], age_unknown: [], grace_days: graceDays };
  for (const b of blobs) {
    const t = b.modified ? Date.parse(b.modified) : Number.NaN;
    if (Number.isNaN(t)) {
      out.age_unknown.push({ ...b, age_unknown: true } as UnreferencedBlob);
      continue;
    }
    const age_days = Math.floor((nowMs - t) / DAY_MS);
    (nowMs - t >= graceDays * DAY_MS ? out.deletable : out.within_grace).push({ ...b, age_days });
  }
  return out;
}

/** Read-only: unreferenced blobs, split by the grace period (default 7 days). */
export async function findUnreferencedBlobs(ctx: AuditContext, opts: { graceDays?: number; now?: () => number } = {}): Promise<UnreferencedReport> {
  const graceDays = opts.graceDays ?? 7;
  if (!Number.isFinite(graceDays) || graceDays < 0) throw new RangeError(`graceDays must be ≥ 0, got ${graceDays}`);
  const report = await auditBlobs(ctx);
  return classify(report.unreferenced_blobs, graceDays, (opts.now ?? Date.now)());
}

export interface DeleteUnreferencedResult {
  deleted: Array<{ sha256: string; size: number }>;
  skipped: Array<{ sha256: string; reason: 'referenced' | 'not_stored' | 'within_grace' | 'age_unknown' | 'invalid' }>;
  reclaimed_bytes: number;
  /** The committed maintenance report (relative to the data repo), when anything was deleted. */
  report_path?: string;
}

/**
 * Delete unreferenced blobs, human-confirmed (`confirmed` must be literally
 * `true`). Every sha is re-checked NOW (a proposal may have been staged since
 * the list was made); anything referenced, too young, of unknown age or not
 * stored is skipped and reported. Deletion removes derived files too. A
 * maintenance report is committed to the data repo.
 */
export async function deleteUnreferencedBlobs(
  ctx: AuditContext & { index: IndexDatabase; validator: SchemaValidator; identity?: { name: string; email: string } | undefined },
  opts: { sha256s: string[]; confirmed: boolean; graceDays?: number; now?: () => number },
): Promise<DeleteUnreferencedResult> {
  if (opts.confirmed !== true) throw new Error('deleteUnreferencedBlobs: refused — deletion needs confirmed: true');
  const graceDays = opts.graceDays ?? 7;
  const now = opts.now ?? Date.now;
  const fresh = classify((await auditBlobs(ctx)).unreferenced_blobs, graceDays, now());
  const deletable = new Map(fresh.deletable.map((b) => [b.sha256, b]));
  const young = new Set(fresh.within_grace.map((b) => b.sha256));
  const unknown = new Set(fresh.age_unknown.map((b) => b.sha256));
  const stored = await storedBlobs(ctx.blobStore);

  const result: DeleteUnreferencedResult = { deleted: [], skipped: [], reclaimed_bytes: 0 };
  for (const sha256 of [...new Set(opts.sha256s)]) {
    if (!/^[0-9a-f]{64}$/.test(sha256)) result.skipped.push({ sha256, reason: 'invalid' });
    else if (deletable.has(sha256)) {
      const size = deletable.get(sha256)!.size;
      await ctx.blobStore.delete(sha256);
      result.deleted.push({ sha256, size });
      result.reclaimed_bytes += size;
    } else if (young.has(sha256)) result.skipped.push({ sha256, reason: 'within_grace' });
    else if (unknown.has(sha256)) result.skipped.push({ sha256, reason: 'age_unknown' });
    else if (!stored.has(sha256)) result.skipped.push({ sha256, reason: 'not_stored' });
    else result.skipped.push({ sha256, reason: 'referenced' });
  }

  if (result.deleted.length > 0) {
    const iso = new Date(now()).toISOString();
    const requestId = newRequestId();
    const mb = (result.reclaimed_bytes / (1024 * 1024)).toFixed(1);
    const reportPath = `reports/maintenance/${iso.slice(0, 10)}-blob-gc-${requestId}.md`;
    const body = [
      `# Blob clean-up ${iso}`,
      '',
      `Deleted ${result.deleted.length} unreferenced blob(s), reclaiming ${result.reclaimed_bytes} bytes (${mb} MB). Grace period: ${graceDays} days.`,
      '',
      '| sha256 | bytes |',
      '|---|---|',
      ...result.deleted.map((d) => `| ${d.sha256} | ${d.size} |`),
      '',
      ...(result.skipped.length > 0 ? ['Skipped:', '', ...result.skipped.map((s) => `- ${s.sha256}: ${s.reason}`), ''] : []),
    ].join('\n');
    await withTransaction(
      {
        dataRepoRoot: ctx.dataRepoRoot,
        index: ctx.index,
        validator: ctx.validator,
        ...(ctx.identity ? { identity: ctx.identity } : {}),
        meta: {
          operation: 'maintenance',
          scope: 'blob-gc',
          summary: `deleted ${result.deleted.length} unreferenced blobs, reclaimed ${mb} MB`,
          requestId,
          provenance: { kind: 'human' },
        },
      },
      (tx) => tx.writeFile(reportPath, body),
    );
    result.report_path = reportPath;
  }
  return result;
}
