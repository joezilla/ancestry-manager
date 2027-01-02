import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ENTITY_DIRECTORIES, scanEntityFiles } from '../canonical-store/paths.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { readEntity } from '../canonical-store/read.js';
import { isSha256 } from '../blobs/keys.js';
import type { BlobListing, BlobStore } from '../blobs/types.js';
import { git } from '../git/exec.js';
import type { IndexDatabase } from '../index-db/database.js';
import { newRequestId } from '../ids/index.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { parseStagingFile } from '../staging/serialize.js';
import { withTransaction } from '../transaction/with-transaction.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { pruneBlobUploads, recentBlobUploads } from './upload-ledger.js';
import { stateDir } from '../config/paths.js';

/**
 * Blob audit and garbage collection (spec §4, ADR-P1 h; absorbs
 * 15-4 and 15-5). Audit and listing are read-only. Deletion is explicit,
 * confirmed, re-checked at deletion time, and leaves a committed report.
 *
 * References = Attachment records in the working tree (any storage: a v1
 * file's bytes may also be in the store; the working tree, not HEAD, so an
 * uncommitted record still counts) ∪ open staged `create_attachment`
 * proposals ∪ blobs queued in the outbox (a cached store), which exist only on
 * this machine.
 *
 * The grace period also protects RECENT USE, not only a blob's
 * stored age — a blob a record referenced within the grace period (git history
 * of `attachment-records/`) or that was uploaded within it (the upload ledger)
 * is never deletable, however old the blob is.
 *
 * Any error reading the records or staging folders other than "missing" is
 * fatal and names the file: better no audit than a GC that misses a reference.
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
  /** With `verify`: stored blobs whose bytes don't hash to their key, or that could not be read back. */
  corrupt_blobs?: Array<{ sha256: string; problem: 'hash_mismatch' | 'unreadable'; actual_sha256?: string | undefined; detail?: string | undefined }>;
  /** Attachment records whose content reference is unusable (a blob record without a valid sha256). */
  invalid_records: Array<{ attachment_id: string; problem: string }>;
  totals: { records: number; blob_records: number; stored_blobs: number; stored_bytes: number; staged_references: number; queued: number };
}

interface RecordRef {
  id: string;
  sha256: string;
  /** Undefined when the record's size_bytes is unusable (still a reference). */
  size: number | undefined;
  storage: 'blob' | 'git';
}

function withFile<T>(rel: string, fn: () => Promise<T>): Promise<T> {
  return fn().catch((err: unknown) => {
    throw new Error(`blob audit: cannot read ${rel}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  });
}

/**
 * True when `dir` is a git checkout (a plain folder has no refs or worktrees
 * to read). Decided by the `.git` entry on disk, not by running git, so a
 * failing git command is never mistaken for "no repository".
 */
async function isGitRepo(dir: string): Promise<boolean> {
  const { stat } = await import('node:fs/promises');
  return stat(path.join(dir, '.git')).then(() => true, () => false);
}

/** Every Attachment record's content reference. A sha256 alone makes a reference. */
async function attachmentRecords(dataRepoRoot: string): Promise<{ records: RecordRef[]; invalid: BlobAuditReport['invalid_records']; extraRefs: RecordRef[] }> {
  const records: RecordRef[] = [];
  /** Blob references from a second copy of an id already listed (protect the blob; not a separate record). */
  const extraRefs: RecordRef[] = [];
  const invalid: BlobAuditReport['invalid_records'] = [];
  // Both folder layouts (the resolver's scan). A record in the
  // wrong bucket folder, or the ignored copy of an id found in both layouts,
  // can't be opened by id, but its file still references a blob: it is read
  // directly, kept as a reference (so GC never deletes its blob) and
  // reported. Each id counts once in the totals.
  const scan = await scanEntityFiles(dataRepoRoot, 'attachment');
  const entries: Array<{ id: string; rel: string; direct: string | null }> = [
    ...scan.files.map((f) => ({ id: f.id, rel: f.relPath, direct: null })),
    ...scan.misplaced.map((rel) => ({ id: path.posix.basename(rel, '.md'), rel, direct: `record file is in the wrong bucket folder (${rel})` })),
    ...scan.duplicates.map((d) => ({ id: d.id, rel: d.ignored, direct: `record exists in both folder layouts (${d.kept} is used, ${d.ignored} is ignored)` })),
  ];
  const seen = new Set<string>();
  for (const { id, rel, direct } of entries) {
    if (!/^AT-[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) continue;
    const fm = (
      await withFile(rel, async () =>
        direct !== null ? parseFrontmatter(await readFile(path.join(dataRepoRoot, ...rel.split('/')), 'utf8')) : readEntity(dataRepoRoot, 'attachment', id),
      )
    ).frontmatter as Record<string, unknown>;
    if (direct !== null) invalid.push({ attachment_id: id, problem: direct });
    const storage = fm['storage'] === 'blob' ? 'blob' : 'git';
    const sha = typeof fm['sha256'] === 'string' ? fm['sha256'].toLowerCase() : undefined;
    if (!sha || !isSha256(sha)) {
      if (storage === 'blob') invalid.push({ attachment_id: id, problem: 'blob record without a valid sha256' });
      continue;
    }
    const size = typeof fm['size_bytes'] === 'number' && Number.isSafeInteger(fm['size_bytes']) ? fm['size_bytes'] : undefined;
    if (size === undefined && storage === 'blob') invalid.push({ attachment_id: id, problem: 'blob record without a valid size_bytes' });
    if (seen.has(id)) {
      // A second copy of an id already listed: its blob is protected, but it
      // is not a separate record (totals count each id once).
      extraRefs.push({ id, sha256: sha, size, storage });
      continue;
    }
    seen.add(id);
    records.push({ id, sha256: sha, size, storage });
  }
  return { records, invalid, extraRefs };
}

/**
 * sha256s of open (proposed) create_attachment proposals, read from the
 * staging files on disk (not the index, which could be stale). A staging file
 * that can't be read throws: better no audit than a GC that misses a reference.
 */
async function stagedReferences(dataRepoRoot: string): Promise<Set<string>> {
  const out = new Set<string>();
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(path.join(dataRepoRoot, rel), { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`blob audit: cannot list ${rel}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    for (const e of entries) {
      const childRel = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(childRel);
      else if (e.name.endsWith('.md')) {
        const { frontmatter } = await withFile(childRel, async () => parseStagingFile(await readFile(path.join(dataRepoRoot, childRel), 'utf8')));
        if (frontmatter.operation !== 'create_attachment' || frontmatter.status !== 'proposed') continue;
        const sha = (frontmatter.payload as Record<string, unknown> | null)?.['sha256'];
        if (typeof sha === 'string') out.add(sha.toLowerCase());
      }
    }
  };
  await walk('staging');
  return out;
}

/**
 * sha256s that an Attachment record referenced in a commit since `sinceMs`
 * (records deleted or re-pointed recently: undoing that must find the blob).
 * Reads `-sha256:` / `+sha256:` lines of the recent history of attachment-records/.
 */
async function recentlyReferenced(dataRepoRoot: string, sinceMs: number): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    await git(dataRepoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  } catch {
    return out; // no commits yet
  }
  // Every local branch's recent history, not only main's.
  const log = await git(dataRepoRoot, [
    'log',
    '--branches',
    `--since=${new Date(sinceMs).toISOString()}`,
    '--no-renames',
    '--format=',
    '-p',
    '-U0',
    '--',
    `${ENTITY_DIRECTORIES.attachment}/`,
  ]);
  for (const m of log.matchAll(/^[-+]\s*sha256:\s*['"]?([0-9a-fA-F]{64})/gm)) out.add(m[1]!.toLowerCase());
  return out;
}

/**
 * Sha256s that Attachment records use in the tips kept as
 * `discarded/*` and `merged/*` tags: bringing such a branch back with git must
 * find its files, so GC treats them as referenced. Snapshots
 * (`snap/*`) too, so viewing one never finds its files gone. Also
 * (spec §10): the tip of every local branch as well, and staging files at
 * those tips (a branch's open `create_attachment` proposal from 31.2).
 * The blob ids come from {@link refBlobIds}; one `cat-file --batch` reads the distinct blobs.
 */
async function refReferences(dataRepoRoot: string, extraTips: readonly string[] = []): Promise<Set<string>> {
  const out = new Set<string>();
  if (!(await isGitRepo(dataRepoRoot))) return out; // not a git repo: nothing tagged
  const blobs = await refBlobIds(dataRepoRoot, extraTips);
  if (blobs.size === 0) return out;
  const text = await git(dataRepoRoot, ['cat-file', '--batch'], { input: [...blobs].join('\n') + '\n' });
  for (const m of text.matchAll(/^\s*sha256:\s*['"]?([0-9a-fA-F]{64})/gm)) out.add(m[1]!.toLowerCase());
  return out;
}

const ZERO_OID = /^0+$/;
/** Modes of entries that are not blobs: a gitlink (submodule) and "no file". Every other mode (legacy 100664 included) is a blob. */
const NOT_BLOB_MODES = new Set(['160000', '000000', '040000']);
/** Trees diffed against the base per `diff-tree --stdin` call, so one call's output stays bounded. */
const DIFF_TREES_PER_CALL = 16;

/**
 * Tests only (exported for them): the ids of every blob under the attachment
 * records and `staging/` folders at the tip of every local branch, remote-tracking
 * ref, `discarded/`, `merged/` and `snap/` tag, and of each remote tip in
 * `extraTips`: the union of one `ls-tree -r` per ref, read with a bounded
 * amount of work (I-14). One tree (main's when it has one) is listed in full;
 * every other distinct tree only for what differs from it (`diff-tree --stdin`,
 * a bounded number of trees per call). A file equal to the listed tree's is
 * in that listing, so the union is the same. A ref that names no commit or
 * tree (made by hand) is skipped; a ref or remote tip whose object, commit or
 * tree is missing fails the audit (skipping it would make its files look unused).
 */
export async function refBlobIds(dataRepoRoot: string, extraTips: readonly string[] = []): Promise<Set<string>> {
  const blobs = new Set<string>();
  // Remote-tracking refs too (another copy's branches, fetched by the upstream check).
  // Storage review (2027-01-01): main's tip too. The checkout on disk may be on
  // another branch, and then files used only on main would look unused. A git
  // error here fails the audit: skipping the refs would make their files look unused.
  const listed = (await git(dataRepoRoot, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/', 'refs/tags/discarded/', 'refs/tags/merged/', 'refs/tags/snap/', 'refs/remotes/']))
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ name: t.slice(0, t.lastIndexOf(' ')), oid: t.slice(t.lastIndexOf(' ') + 1) }));
  const refs = [...new Set(listed.map((r) => r.oid))];
  const tips = [...new Set(extraTips)];
  if (refs.length === 0 && tips.length === 0) return blobs;
  const objects = await resolveObjects(dataRepoRoot, [...new Set([...refs, ...tips])]);
  const distinct = new Set<string>();
  for (const ref of refs) {
    const o = objects.get(ref)!;
    // A missing object (corrupt ref, partial clone, gc race) is an error, never skipped.
    if (o.type === 'missing' || o.peeled === 'missing') throw new Error('blob audit: cannot read a branch or tag tip (its object is missing)');
    if (o.peeled === 'commit' || o.peeled === 'tree') {
      // A commit whose tree can't be read is an error, never skipped.
      if (!o.tree) throw new Error('blob audit: cannot read a branch or tag tip (its tree is missing)');
      distinct.add(o.tree);
    }
    // else: a ref that names a blob (made by hand) can't hold attachments; the audit goes on.
  }
  // The remote's tips (read by the caller): one that can't be read is fatal, never skipped.
  for (const tip of tips) {
    const tree = objects.get(tip)?.tree;
    if (!tree) throw new Error('blob audit: cannot read a branch or tag tip from the remote (the commit is missing)');
    distinct.add(tree);
  }
  if (distinct.size === 0) return blobs;
  const folders = ['--', `${ENTITY_DIRECTORIES.attachment}/`, 'staging/'];
  // Main's tree as the base: most refs differ from it least (branches open from it).
  const mainOid = listed.find((r) => r.name === 'refs/heads/main')?.oid;
  const mainTree = mainOid ? objects.get(mainOid)?.tree : undefined;
  const base = mainTree && distinct.has(mainTree) ? mainTree : [...distinct][0]!;
  const others = [...distinct].filter((t) => t !== base);
  const listing = await git(dataRepoRoot, ['ls-tree', '-r', base, ...folders]);
  for (const line of listing.split('\n')) {
    const m = /^\d+ blob ([0-9a-f]{40,64})\t/.exec(line);
    if (m) blobs.add(m[1]!);
  }
  for (let at = 0; at < others.length; at += DIFF_TREES_PER_CALL) {
    const batch = others.slice(at, at + DIFF_TREES_PER_CALL);
    // `<base> <tree>` per line; raw output, one `:<old mode> <new mode> <old> <new> <status>\t<path>` line per change.
    const diff = await git(dataRepoRoot, ['diff-tree', '--stdin', '-r', '--no-renames', '--no-commit-id', ...folders], { input: batch.map((t) => `${base} ${t}`).join('\n') + '\n' });
    for (const line of diff.split('\n')) {
      const m = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]{40,64}) [A-Z]/.exec(line);
      if (m && !NOT_BLOB_MODES.has(m[1]!) && !ZERO_OID.test(m[2]!)) blobs.add(m[2]!);
    }
  }
  return blobs;
}

/**
 * For each object id, in one `cat-file --batch-check`: its own type, the type
 * it peels to (`^{}`: a tag's target) and its tree (`^{tree}`). `missing` means
 * git can't find that object; a tree is absent when the object peels to no
 * commit or tree, or that tree is missing.
 */
async function resolveObjects(dataRepoRoot: string, oids: readonly string[]): Promise<Map<string, { type: string; peeled: string; tree: string | null }>> {
  const out = new Map<string, { type: string; peeled: string; tree: string | null }>();
  if (oids.length === 0) return out;
  const input = oids.flatMap((o) => [o, `${o}^{}`, `${o}^{tree}`]).join('\n') + '\n';
  const lines = (await git(dataRepoRoot, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input })).split('\n');
  const typeOf = (line: string | undefined): { oid: string; type: string } => {
    const m = /^([0-9a-f]{40,64}) (\w+)$/.exec((line ?? '').trim());
    return m ? { oid: m[1]!, type: m[2]! } : { oid: '', type: 'missing' };
  };
  for (const [i, oid] of oids.entries()) {
    const own = typeOf(lines[i * 3]);
    const peeled = typeOf(lines[i * 3 + 1]);
    const tree = typeOf(lines[i * 3 + 2]);
    out.set(oid, { type: own.type, peeled: peeled.type, tree: tree.type === 'tree' ? tree.oid : null });
  }
  return out;
}

/**
 * Attachment records and open proposals on disk in every open
 * branch worktree other than main's checkout: a worktree left dirty (a crash
 * before the commit) still holds records that use blobs.
 */
async function worktreeReferences(dataRepoRoot: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const real of await otherWorktrees(dataRepoRoot)) {
    const { records, extraRefs } = await attachmentRecords(real);
    for (const r of [...records, ...extraRefs]) out.add(r.sha256);
    for (const sha of await stagedReferences(real)) out.add(sha);
  }
  return out;
}

/** Every registered worktree other than main's checkout that exists on disk (real paths, sorted). */
async function otherWorktrees(dataRepoRoot: string): Promise<string[]> {
  if (!(await isGitRepo(dataRepoRoot))) return []; // not a git repo
  // Storage review: a git error fails the audit (an open branch folder skipped would make its files look unused).
  const listing = await git(dataRepoRoot, ['worktree', 'list', '--porcelain']);
  const { realpath, stat } = await import('node:fs/promises');
  const main = await realpath(dataRepoRoot).catch(() => dataRepoRoot);
  const out: string[] = [];
  for (const line of listing.split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const real = await realpath(line.slice('worktree '.length)).catch(() => null);
    if (real === null || real === main) continue; // gone (prunable), or main's own checkout
    if (await stat(real).then((st) => st.isDirectory(), () => false)) out.push(real);
  }
  return out.sort();
}

/**
 * Hold the write lock of every open branch worktree (after
 * main's, the order branch close and merge use): a branch write that adds a
 * record using a blob can't land between the re-check and the delete.
 */
async function withWorktreeLocks<T>(dataRepoRoot: string, fn: () => Promise<T>): Promise<T> {
  const dirs = await otherWorktrees(dataRepoRoot);
  const run = (i: number): Promise<T> => (i >= dirs.length ? fn() : withRepoWriteLock(dirs[i]!, 'blob-gc', () => run(i + 1)));
  return run(0);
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
export async function auditBlobs(ctx: AuditContext, opts: { verify?: boolean; extraTips?: readonly string[] } = {}): Promise<BlobAuditReport> {
  return (await auditWithListing(ctx, opts)).report;
}

/** {@link auditBlobs}, also returning the store listing it made (so a caller need not list the store again). */
async function auditWithListing(ctx: AuditContext, opts: { verify?: boolean; extraTips?: readonly string[] }): Promise<{ report: BlobAuditReport; stored: Map<string, BlobListing> }> {
  const [{ records, invalid, extraRefs }, staged, queued, stored, onRefs, inWorktrees] = await Promise.all([
    attachmentRecords(ctx.dataRepoRoot),
    stagedReferences(ctx.dataRepoRoot),
    queuedReferences(ctx.blobStore),
    storedBlobs(ctx.blobStore),
    refReferences(ctx.dataRepoRoot, opts.extraTips),
    worktreeReferences(ctx.dataRepoRoot),
  ]);
  const tagged = new Set([...onRefs, ...inWorktrees]);
  const bySha = new Map<string, RecordRef[]>();
  for (const r of records) bySha.set(r.sha256, [...(bySha.get(r.sha256) ?? []), r]);
  const extraShas = new Set(extraRefs.map((r) => r.sha256));

  const report: BlobAuditReport = {
    missing_blobs: records.filter((r) => r.storage === 'blob' && !stored.has(r.sha256)).map((r) => ({ attachment_id: r.id, sha256: r.sha256 })),
    unreferenced_blobs: [...stored.values()]
      .filter((b) => !bySha.has(b.sha256) && !extraShas.has(b.sha256) && !staged.has(b.sha256) && !queued.has(b.sha256) && !tagged.has(b.sha256))
      .map((b) => ({ sha256: b.sha256, size: b.size, ...(b.modified ? { modified: b.modified } : {}) })),
    size_mismatches: records
      .filter((r) => r.size !== undefined && stored.has(r.sha256) && stored.get(r.sha256)!.size !== r.size)
      .map((r) => ({ attachment_id: r.id, sha256: r.sha256, record_size: r.size!, stored_size: stored.get(r.sha256)!.size })),
    shared_blobs: [...bySha.entries()].filter(([, rs]) => rs.length > 1).map(([sha256, rs]) => ({ sha256, attachment_ids: rs.map((r) => r.id).sort() })),
    invalid_records: invalid,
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
    // Read past the read cache (a cached store would otherwise download the
    // whole bucket into it, and its fill would throw on the first bad blob).
    const uncached = (ctx.blobStore as Partial<{ getUncached: (sha: string) => Promise<NodeJS.ReadableStream> }>).getUncached;
    const read = (sha: string) => (typeof uncached === 'function' ? uncached.call(ctx.blobStore, sha) : ctx.blobStore.get(sha));
    report.corrupt_blobs = [];
    for (const b of stored.values()) {
      const hash = createHash('sha256');
      try {
        const stream = await read(b.sha256);
        try {
          for await (const chunk of stream) hash.update(chunk as Buffer);
        } finally {
          (stream as { destroy?: () => void }).destroy?.();
        }
      } catch (err) {
        report.corrupt_blobs.push({ sha256: b.sha256, problem: 'unreadable', detail: err instanceof Error ? err.message : String(err) });
        continue;
      }
      const actual = hash.digest('hex');
      if (actual !== b.sha256) report.corrupt_blobs.push({ sha256: b.sha256, problem: 'hash_mismatch', actual_sha256: actual });
    }
  }
  return { report, stored };
}

export interface UnreferencedBlob {
  sha256: string;
  size: number;
  modified?: string | undefined;
  age_days?: number | undefined;
  /** Referenced by a record or uploaded within the grace period (never deletable yet, however old). */
  recently_used?: boolean | undefined;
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

function checkGraceDays(graceDays: number): number {
  if (!Number.isFinite(graceDays) || graceDays < 0) throw new RangeError(`graceDays must be a number ≥ 0, got ${graceDays}`);
  return graceDays;
}

/** Unreferenced blobs, split by the grace period: by stored age, and never deletable when used recently. */
async function classifyUnreferenced(ctx: AuditContext, graceDays: number, nowMs: number, extraTips?: readonly string[]): Promise<UnreferencedReport & { stored: Map<string, BlobListing> }> {
  const since = nowMs - graceDays * DAY_MS;
  const [{ report, stored }, history, uploads] = await Promise.all([auditWithListing(ctx, extraTips ? { extraTips } : {}), recentlyReferenced(ctx.dataRepoRoot, since), recentBlobUploads(ctx.dataRepoRoot, since)]);
  const out: UnreferencedReport = { deletable: [], within_grace: [], age_unknown: [], grace_days: graceDays };
  for (const b of report.unreferenced_blobs) {
    const t = b.modified ? Date.parse(b.modified) : Number.NaN;
    if (Number.isNaN(t)) {
      out.age_unknown.push({ ...b });
      continue;
    }
    const age_days = Math.floor((nowMs - t) / DAY_MS);
    const recentlyUsed = history.has(b.sha256) || uploads.has(b.sha256);
    (!recentlyUsed && nowMs - t >= graceDays * DAY_MS ? out.deletable : out.within_grace).push({ ...b, age_days, ...(recentlyUsed ? { recently_used: true } : {}) });
  }
  return { ...out, stored };
}

/** Read-only: unreferenced blobs, split by the grace period (default 7 days). */
export async function findUnreferencedBlobs(ctx: AuditContext, opts: { graceDays?: number; now?: () => number; extraTips?: readonly string[] } = {}): Promise<UnreferencedReport> {
  const { stored: _stored, ...report } = await classifyUnreferenced(ctx, checkGraceDays(opts.graceDays ?? 7), (opts.now ?? Date.now)(), opts.extraTips);
  return report;
}

export interface DeleteUnreferencedResult {
  deleted: Array<{ sha256: string; size: number }>;
  skipped: Array<{ sha256: string; reason: 'referenced' | 'not_stored' | 'within_grace' | 'age_unknown' | 'invalid' | 'delete_failed' | 'not_attempted' }>;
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
  opts: {
    sha256s: string[];
    confirmed: boolean;
    graceDays?: number;
    now?: () => number;
    /** Tips of the remote's branches and tags (`remoteTipsForGc`): their files count as used. */
    extraTips?: readonly string[];
  },
): Promise<DeleteUnreferencedResult> {
  if (opts.confirmed !== true) throw new Error('deleteUnreferencedBlobs: refused — deletion needs confirmed: true');
  const graceDays = checkGraceDays(opts.graceDays ?? 7);
  const now = opts.now ?? Date.now;
  const result: DeleteUnreferencedResult = { deleted: [], skipped: [], reclaimed_bytes: 0 };
  // Stop at the first failed delete, but still commit a report of what was deleted.
  let failure: unknown;
  await withWorktreeLocks(ctx.dataRepoRoot, async () => {
    const fresh = await classifyUnreferenced(ctx, graceDays, now(), opts.extraTips);
    const deletable = new Map(fresh.deletable.map((b) => [b.sha256, b]));
    const young = new Set(fresh.within_grace.map((b) => b.sha256));
    const unknown = new Set(fresh.age_unknown.map((b) => b.sha256));
    // The listing the re-check just made (one store listing, not two: a full R2 sweep each, I-14).
    const stored = fresh.stored;

    for (const sha256 of [...new Set(opts.sha256s)]) {
      if (failure !== undefined) result.skipped.push({ sha256, reason: 'not_attempted' });
      else if (!/^[0-9a-f]{64}$/.test(sha256)) result.skipped.push({ sha256, reason: 'invalid' });
      else if (deletable.has(sha256)) {
        const size = deletable.get(sha256)!.size;
        try {
          await ctx.blobStore.delete(sha256);
        } catch (err) {
          failure = err;
          result.skipped.push({ sha256, reason: 'delete_failed' });
          continue;
        }
        result.deleted.push({ sha256, size });
        result.reclaimed_bytes += size;
      } else if (young.has(sha256)) result.skipped.push({ sha256, reason: 'within_grace' });
      else if (unknown.has(sha256)) result.skipped.push({ sha256, reason: 'age_unknown' });
      else if (!stored.has(sha256)) result.skipped.push({ sha256, reason: 'not_stored' });
      else result.skipped.push({ sha256, reason: 'referenced' });
    }
  });

  if (result.deleted.length > 0) {
    const iso = new Date(now()).toISOString();
    const requestId = newRequestId();
    const mb = (result.reclaimed_bytes / (1024 * 1024)).toFixed(1);
    const reportPath = `reports/maintenance/${iso.slice(0, 10)}-blob-gc-${requestId}.md`;
    const body = [
      `# Blob clean-up ${iso}`,
      '',
      `Deleted ${result.deleted.length} unreferenced blob(s), reclaiming ${result.reclaimed_bytes} bytes (${mb} MB). Grace period: ${graceDays} days.`,
      ...(failure !== undefined ? ['', `Stopped early: a delete failed (${failure instanceof Error ? failure.message : String(failure)}).`] : []),
      '',
      '| sha256 | bytes |',
      '|---|---|',
      ...result.deleted.map((d) => `| ${d.sha256} | ${d.size} |`),
      '',
      ...(result.skipped.length > 0 ? ['Skipped:', '', ...result.skipped.map((s) => `- ${s.sha256}: ${s.reason}`), ''] : []),
    ].join('\n');
    try {
      await withTransaction(
        {
          dataRepoRoot: ctx.dataRepoRoot,
          index: ctx.index,
          validator: ctx.validator,
          ...(ctx.identity ? { identity: ctx.identity } : {}),
          meta: {
            operation: 'maintenance',
            summary: `deleted ${result.deleted.length} unreferenced blobs, reclaimed ${mb} MB`,
            requestId,
            provenance: { kind: 'human' },
          },
        },
        (tx) => tx.writeFile(reportPath, body),
      );
      result.report_path = reportPath;
    } catch (err) {
      // The blobs are gone: keep a trace even when the commit fails.
      const fallback = path.join(stateDir(ctx.dataRepoRoot), `blob-gc-${requestId}.md`);
      await mkdir(path.dirname(fallback), { recursive: true });
      await writeFile(fallback, body, 'utf8');
      throw new Error(
        `deleted ${result.deleted.length} blobs, but the report commit failed (${err instanceof Error ? err.message : String(err)}); the report is at ${fallback}`,
        { cause: err },
      );
    }
  }
  // Ledger entries older than the grace period no longer protect anything.
  await pruneBlobUploads(ctx.dataRepoRoot, now() - graceDays * DAY_MS).catch(() => undefined);
  if (failure !== undefined) {
    throw new Error(
      `blob clean-up stopped at a failed delete after deleting ${result.deleted.length} blobs${result.report_path ? ` (report: ${result.report_path})` : ''}: ${failure instanceof Error ? failure.message : String(failure)}`,
      { cause: failure },
    );
  }
  return result;
}

/**
 * Read one stored file back and hash it (the maintenance
 * screen's "check this file"). Reads past a read cache like the full verify.
 */
export async function verifyStoredBlob(
  store: BlobStore,
  sha256: string,
): Promise<{ sha256: string; ok: boolean; problem?: 'not_stored' | 'hash_mismatch' | 'unreadable'; size?: number; actual_sha256?: string; detail?: string }> {
  const ref = await store.stat(sha256);
  if (!ref) return { sha256, ok: false, problem: 'not_stored' };
  const uncached = (store as Partial<{ getUncached: (sha: string) => Promise<NodeJS.ReadableStream> }>).getUncached;
  const hash = createHash('sha256');
  let size = 0;
  try {
    const stream = typeof uncached === 'function' ? await uncached.call(store, sha256) : await store.get(sha256);
    try {
      for await (const chunk of stream) {
        hash.update(chunk as Buffer);
        size += (chunk as Buffer).length;
      }
    } finally {
      (stream as { destroy?: () => void }).destroy?.();
    }
  } catch (err) {
    return { sha256, ok: false, problem: 'unreadable', detail: err instanceof Error ? err.message : String(err) };
  }
  const actual = hash.digest('hex');
  return actual === sha256 ? { sha256, ok: true, size } : { sha256, ok: false, problem: 'hash_mismatch', size, actual_sha256: actual };
}
