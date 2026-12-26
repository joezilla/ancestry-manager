/**
 * Story 26.7 — the one-time migration to the blob store and the new layout,
 * in four verified stages (docs/design/blob-storage-spec.md §8):
 *
 *   A  upload every non-text binary to the store, verified against its record
 *      and re-read from the store by sha256 (the repo is not changed);
 *   B  records → v2 (`storage: blob`, or `storage: git` for text), legacy path
 *      references (Source `image_local_path`, filename portraits) turned into
 *      attachment entries, and the uploaded binaries removed from git — one
 *      commit;
 *   C  every entity file moved into its bucket, with the layout marker — one
 *      rename-only commit;
 *   D  decided proposals archived out of `staging/` (26.9) — one commit.
 *
 * Safety (26.7 review):
 * - every stage refuses a dirty tree and a detached HEAD, re-verifies the
 *   previous stage's exit state, and runs every check it can **before** its
 *   commit (so a failure after the commit means the migration itself is
 *   wrong, not an unrelated broken file);
 * - while a stage changes files, an in-progress marker sits in the state
 *   folder: an interrupted stage (Ctrl-C, crash) is undone with
 *   `undoInterruptedStage`, which puts the tree back to HEAD;
 * - a failure before the commit restores the tree from HEAD (the tree was
 *   clean when the stage started); a stage never undoes files after its
 *   commit landed;
 * - re-running a finished stage only re-runs its exit checks.
 *
 * Reports hold counts; `details` (ids and paths) is kept apart so a committed
 * report never carries them. A dry run changes nothing tracked (it may write
 * the state folder's own ignored files).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { auditBlobs } from '../attachments/audit.js';
import { openAttachment, resolveGitAttachmentPath } from '../attachments/content.js';
import { ATTACHMENT_KINDS } from '../attachments/rules.js';
import type { BlobStore } from '../blobs/types.js';
import { countAtRev } from '../backup/repo-facts.js';
import { verifyExport, importArchive } from '../backup/import.js';
import { LAYOUT_FILE, refreshRepoLayout, repoLayout } from '../canonical-store/layout.js';
import { parseFrontmatter, serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { ENTITY_DIRECTORIES, scanEntityFiles } from '../canonical-store/paths.js';
import { applyReshard, planReshard } from '../canonical-store/reshard.js';
import { git } from '../git/exec.js';
import { committablePaths, gitAdd, gitCommit } from '../git/commit.js';
import { newRequestId } from '../ids/index.js';
import { IndexDatabase, STATE_DIR_GITIGNORE, indexDatabasePath } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { archiveDecidedStagingFiles } from '../staging/archive.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { parseStagingFile } from '../staging/serialize.js';
import { withTransaction } from '../transaction/with-transaction.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { mapLimit } from '../util/map-limit.js';
import { repoStateDir, stateDir } from '../config/paths.js';

/** Kinds whose binaries go to the store and leave git (all but text). */
export const BINARY_KINDS = ATTACHMENT_KINDS.filter((k) => k !== 'text');
/** The folders the history rewrite removes (`--path … --invert-paths`). */
export const REWRITE_PATHS = BINARY_KINDS.map((k) => `attachments/${k}`);
/** Where unreferenced binaries found in git are kept (outside the folders the rewrite removes). */
export const UNREFERENCED_DIR = 'attachments/unreferenced';
const BINARY_PATH = new RegExp(`attachments/(?:${BINARY_KINDS.join('|')})/`);
const markerPath = (root: string): string => path.join(stateDir(root), 'migration', 'in-progress.json');

export class MigrationRefusedError extends Error {
  constructor(
    readonly stage: string,
    message: string,
    /** A stage report (with its own `details`) or raw details (ids, paths): never written to a committed report. */
    readonly details: unknown = undefined,
  ) {
    super(`stage ${stage}: ${message}`);
    this.name = 'MigrationRefusedError';
  }
}

export interface StageContext {
  dataRepoRoot: string;
  /** The store itself (not the app's cache/outbox wrapper): an upload must be in the store when it returns. */
  store: BlobStore;
  identity?: { name: string; email: string } | undefined;
  dryRun?: boolean | undefined;
  onProgress?: ((message: string) => void) | undefined;
  /** HEAD the fresh export was made of (B and D): re-checked inside the write lock. */
  expectedHead?: string | undefined;
}

interface Loaded {
  type: EntityType;
  id: string;
  relPath: string;
  raw: string;
  file: EntityFile;
}

const fmOf = (l: Loaded): Record<string, unknown> => l.file.frontmatter as unknown as Record<string, unknown>;
const isV1 = (fm: Record<string, unknown>): boolean => fm['storage'] === undefined;
const kindOf = (fm: Record<string, unknown>): string => (typeof fm['kind'] === 'string' ? fm['kind'] : '');
/** A record whose binary must be (or is) in the store: v1 or `storage: git` of a binary kind, or `storage: blob`. */
const wantsStore = (fm: Record<string, unknown>): boolean => fm['storage'] === 'blob' || kindOf(fm) !== 'text';
/** A record stage B converts: its binary is still in git (v1, or `storage: git` of a binary kind). */
const inGitBinary = (fm: Record<string, unknown>): boolean => (isV1(fm) || fm['storage'] === 'git') && kindOf(fm) !== 'text';
/** Paths compared between records and git: Unicode-normalised, and case-insensitive on macOS/Windows. */
const foldCase = process.platform === 'darwin' || process.platform === 'win32';
export const pathKey = (p: string): string => (foldCase ? p.normalize('NFC').toLowerCase() : p.normalize('NFC'));

async function loadType(root: string, type: EntityType): Promise<Loaded[]> {
  const scan = await scanEntityFiles(root, type);
  return mapLimit(scan.files, 32, async (f) => {
    const raw = await readFile(f.absPath, 'utf8');
    return { type, id: f.id, relPath: f.relPath, raw, file: parseFrontmatter(raw) };
  });
}

async function hashFile(abs: string): Promise<{ sha256: string; size: number }> {
  const h = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(abs) as AsyncIterable<Buffer>) {
    h.update(chunk);
    size += chunk.length;
  }
  return { sha256: h.digest('hex'), size };
}

async function hashStream(stream: NodeJS.ReadableStream): Promise<{ sha256: string; size: number }> {
  const h = createHash('sha256');
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    h.update(chunk);
    size += chunk.length;
  }
  return { sha256: h.digest('hex'), size };
}

async function trackedFiles(root: string, prefix: string): Promise<string[]> {
  return (await git(root, ['ls-files', '-z', '--', prefix])).split('\0').filter(Boolean);
}

/**
 * The state folder (index, locks, local reports) ignores itself, as the
 * server and a restore set it up; make sure it does before checking the tree.
 */
async function ensureStateDirIgnored(root: string): Promise<void> {
  // The repo's own ignored state folder (whether or not ANCESTRY_STATE_DIR moves the state elsewhere).
  // 28.2 review: with the state elsewhere and no folder here, there is nothing to ignore.
  const dir = repoStateDir(root);
  if (stateDir(root) !== dir && !(await stat(dir).then(() => true, () => false))) return;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
}

/** The tree must be clean (ignored files such as the index don't count). */
export async function assertCleanTree(root: string, stage: string): Promise<void> {
  await ensureStateDirIgnored(root);
  if (await readMarker(root)) {
    throw new MigrationRefusedError(stage, 'an earlier stage was interrupted while changing files; run `pnpm migrate:blobs undo-interrupted --repo <repo>` first');
  }
  const out = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const n = out.split('\0').filter(Boolean).length;
  if (n > 0) throw new MigrationRefusedError(stage, `the data repo has ${n} uncommitted change(s); commit or stash them first`);
}

/** Stages commit onto a branch: a detached HEAD would orphan their commits. */
async function assertOnBranch(root: string, stage: string): Promise<void> {
  try {
    await git(root, ['symbolic-ref', '-q', 'HEAD']);
  } catch {
    throw new MigrationRefusedError(stage, 'HEAD is detached; check out the live branch first');
  }
}

async function assertExpectedHead(ctx: StageContext, stage: string): Promise<void> {
  if (!ctx.expectedHead) return;
  const head = await git(ctx.dataRepoRoot, ['rev-parse', 'HEAD']);
  if (head !== ctx.expectedHead) throw new MigrationRefusedError(stage, 'HEAD moved since the export was checked; make a fresh export');
}

async function entryChecks(ctx: StageContext, stage: string): Promise<void> {
  await assertCleanTree(ctx.dataRepoRoot, stage);
  await assertOnBranch(ctx.dataRepoRoot, stage);
  await assertExpectedHead(ctx, stage);
}

// ── In-progress marker and interrupted stages ─────────────────────────────

interface Marker {
  stage: string;
  head: string;
  started: string;
}

async function readMarker(root: string): Promise<Marker | null> {
  try {
    return JSON.parse(await readFile(markerPath(root), 'utf8')) as Marker;
  } catch {
    return null;
  }
}

async function beginChanges(root: string, stage: string): Promise<void> {
  await mkdir(path.dirname(markerPath(root)), { recursive: true });
  const marker: Marker = { stage, head: await git(root, ['rev-parse', 'HEAD']), started: new Date().toISOString() };
  await writeFile(markerPath(root), `${JSON.stringify(marker)}\n`);
}

async function endChanges(root: string): Promise<void> {
  await rm(markerPath(root), { force: true });
}

/** Put the tree back to HEAD: tracked files restored, files a stage created removed. The tree was clean when the stage started. */
async function restoreToHead(root: string): Promise<void> {
  await git(root, ['reset', '-q', '--hard', 'HEAD']);
  await git(root, ['clean', '-fdq', '--', 'attachments', ...Object.values(ENTITY_DIRECTORIES), LAYOUT_FILE, 'staging']);
  refreshRepoLayout(root);
}

export interface UndoInterruptedResult {
  stage: string;
  /** `restored`: the tree is back at HEAD. `committed`: the stage's commit had landed; nothing was touched. */
  outcome: 'restored' | 'committed' | 'nothing_to_undo';
}

/**
 * Undo a stage that was interrupted (Ctrl-C, crash, out of memory) while it
 * changed files: only when its in-progress marker exists. If its commit had
 * already landed, nothing is touched (re-run the stage to re-check it).
 */
export async function undoInterruptedStage(root: string): Promise<UndoInterruptedResult> {
  return withRepoWriteLock(root, 'migrate-undo', async () => {
    const marker = await readMarker(root);
    if (!marker) return { stage: '', outcome: 'nothing_to_undo' };
    const head = await git(root, ['rev-parse', 'HEAD']);
    if (head !== marker.head) {
      await endChanges(root);
      return { stage: marker.stage, outcome: 'committed' };
    }
    await restoreToHead(root);
    await endChanges(root);
    return { stage: marker.stage, outcome: 'restored' };
  });
}

/** Rebuild the repo's own on-disk index after a stage (the server is stopped while a stage runs). */
async function rebuildOnDiskIndex(root: string): Promise<{ entities: number; errors: number; staging_rows: number }> {
  const idx = await IndexDatabase.open(indexDatabasePath(root));
  try {
    const built = await rebuildIndex(idx, root);
    const staging = await rebuildStaging(idx, root);
    return { entities: built.indexed, errors: built.errors.length, staging_rows: staging.count };
  } finally {
    idx.close();
  }
}

/** Index rebuild of the current tree into a throwaway index (a pre-flight). */
async function indexCheck(root: string): Promise<{ entities: number; errors: number; samples: string[] }> {
  const mem = await IndexDatabase.openInMemory();
  try {
    const built = await rebuildIndex(mem, root);
    return { entities: built.indexed, errors: built.errors.length, samples: built.errors.slice(0, 10).map((e) => e.file) };
  } finally {
    mem.close();
  }
}

/** After a commit, an error is reported as such: the commit stays, the stage can be re-run to re-check. */
function afterCommit(stage: string, err: unknown, report: { ms: number }, t0: number): MigrationRefusedError {
  if (err instanceof MigrationRefusedError) return err;
  report.ms = Date.now() - t0;
  return new MigrationRefusedError(stage, `the commit was made, but its exit checks could not complete (${(err as Error).message.split('\n')[0]}); re-run stage ${stage} to re-check`, report);
}

// ── Fresh export (spec §8: within 24 h before B and D) ───────────────────

export interface ExportCheck {
  age_hours: number;
  head: string;
  rehearsal_ok: boolean;
}

/**
 * The export at `exportDir` must be at most `maxAgeMs` old, made of this
 * repo's current HEAD, and restore cleanly: the import rehearsal is re-run
 * here into a scratch folder that is deleted afterwards. Returns the HEAD it
 * was made of, for the stage to re-check inside its lock.
 */
export async function checkFreshExport(
  root: string,
  exportDir: string,
  stage: string,
  opts: { maxAgeMs?: number; now?: () => number; onProgress?: (m: string) => void } = {},
): Promise<ExportCheck> {
  const maxAgeMs = opts.maxAgeMs ?? 24 * 60 * 60 * 1000;
  const manifest = await verifyExport(exportDir);
  const ageMs = (opts.now?.() ?? Date.now()) - Date.parse(manifest.created_at);
  if (!Number.isFinite(ageMs)) throw new MigrationRefusedError(stage, 'the export has no readable creation time; make a fresh export');
  if (ageMs < -5 * 60 * 1000) throw new MigrationRefusedError(stage, 'the export is dated in the future (check the clock); make a fresh export');
  if (ageMs > maxAgeMs) throw new MigrationRefusedError(stage, `the export is ${(ageMs / 3_600_000).toFixed(1)} h old; make a fresh one (pnpm backup:export) — at most 24 h before this stage`);
  const head = await git(root, ['rev-parse', 'HEAD']);
  const exported = 'sha' in manifest.head ? manifest.head.sha : manifest.head.detached;
  if (exported !== head) throw new MigrationRefusedError(stage, 'the export was not made from the repo as it is now (HEAD moved); make a fresh export');
  const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-migration-rehearsal-'));
  try {
    opts.onProgress?.('rehearsing the restore of the export…');
    let report;
    try {
      report = await importArchive({ exportDir, targetDir: path.join(scratch, 'restored'), skipBlobs: true, ...(opts.onProgress ? { onProgress: opts.onProgress } : {}) });
    } catch (err) {
      throw new MigrationRefusedError(stage, `the export's restore rehearsal failed: ${(err as Error).message.split('\n')[0]}`);
    }
    if (!report.ok) throw new MigrationRefusedError(stage, `the export's restore rehearsal failed: ${report.problems.join('; ')}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { age_hours: Number((ageMs / 3_600_000).toFixed(2)), head, rehearsal_ok: true };
}

// ── Stage A ───────────────────────────────────────────────────────────────

export interface StageAReport {
  stage: 'A';
  dry_run: boolean;
  records: number;
  records_to_check: number;
  text_records: number;
  mismatches: number;
  distinct_blobs: number;
  already_stored: number;
  uploaded: number;
  bytes_to_upload: number;
  unreferenced_files: number;
  exit: { ok: boolean; checked: number; missing: number; corrupt: number } | null;
  ms: number;
  details: { mismatches: Array<{ attachment_id: string; problem: string }>; unreferenced_files: string[]; missing: string[]; corrupt: string[] };
}

/**
 * Every record whose binary belongs in the store has it there with the right
 * size; with `rehash`, its bytes are read back and must hash to its sha256.
 * Returns the record ids that are missing and the sha256s that are corrupt.
 */
export async function verifyBlobsStored(
  ctx: StageContext,
  opts: { rehash?: boolean; onlyBlobRecords?: boolean } = {},
): Promise<{ ok: boolean; checked: number; missing: string[]; corrupt: string[] }> {
  const records = await loadType(ctx.dataRepoRoot, 'attachment');
  const want = new Map<string, { size: number; ids: string[] }>();
  for (const r of records) {
    const fm = fmOf(r);
    if (opts.onlyBlobRecords ? fm['storage'] !== 'blob' : !wantsStore(fm)) continue;
    const sha = String(fm['sha256'] ?? '');
    const entry = want.get(sha);
    if (entry) entry.ids.push(r.id);
    else want.set(sha, { size: Number(fm['size_bytes']), ids: [r.id] });
  }
  const missing: string[] = [];
  const corrupt: string[] = [];
  let done = 0;
  await mapLimit([...want.entries()], 4, async ([sha, w]) => {
    const st = await ctx.store.stat(sha).catch(() => null);
    if (!st || st.size !== w.size) {
      missing.push(...w.ids);
      return;
    }
    if (opts.rehash) {
      const got = await hashStream(await ctx.store.get(sha)).catch(() => null);
      if (!got || got.sha256 !== sha || got.size !== w.size) corrupt.push(sha);
      done++;
      if (done % 200 === 0) ctx.onProgress?.(`re-read ${done} of ${want.size} stored files`);
    }
  });
  return { ok: missing.length === 0 && corrupt.length === 0, checked: want.size, missing: missing.sort(), corrupt: corrupt.sort() };
}

function unreferencedBinaryFiles(tracked: string[], referenced: Set<string>): string[] {
  return tracked.filter((p) => BINARY_PATH.test(p) && !referenced.has(pathKey(p))).sort();
}

/** A put/has/delete round trip with a throwaway blob: the credentials can write, not only read. */
async function probeStore(store: BlobStore): Promise<void> {
  const bytes = randomBytes(64);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await store.put({ sha256: sha, size: bytes.length }, Readable.from([bytes]));
  if (!(await store.has(sha))) throw new Error('a probe blob was stored but is not found');
  await store.delete(sha);
}

export async function blobStageA(ctx: StageContext): Promise<StageAReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-a', async () => {
    await entryChecks(ctx, 'A');
    try {
      if (ctx.dryRun) await ctx.store.stat('0'.repeat(64));
      else await probeStore(ctx.store);
    } catch (err) {
      throw new MigrationRefusedError('A', `the blob store is not reachable or not writable: ${(err as Error).message.split('\n')[0]}`);
    }
    const records = await loadType(root, 'attachment');
    const targets = records.filter((r) => inGitBinary(fmOf(r)));
    const referenced = new Set(records.map((r) => fmOf(r)['local_path']).filter((p): p is string => typeof p === 'string').map(pathKey));
    const unreferenced = unreferencedBinaryFiles(await trackedFiles(root, 'attachments/'), referenced);
    // Blob records (made by the v1.5 app) must already be in the store: a
    // blob still queued in the app's outbox can't be uploaded from here.
    const queued = await verifyBlobsStored(ctx, { onlyBlobRecords: true });
    if (queued.missing.length > 0) {
      throw new MigrationRefusedError('A', `${queued.missing.length} blob record(s) have no blob in the store yet (uploads still queued?); start the app and let its uploads finish, then re-run`, { missing: queued.missing });
    }
    say(`checking ${targets.length} files against their records…`);
    const mismatches: StageAReport['details']['mismatches'] = [];
    const distinct = new Map<string, { size: number; abs: string; mime: string | undefined }>();
    await mapLimit(targets, 8, async (r) => {
      const fm = fmOf(r);
      try {
        const abs = await resolveGitAttachmentPath(root, String(fm['local_path']));
        const actual = await hashFile(abs);
        if (actual.sha256 !== fm['sha256']) mismatches.push({ attachment_id: r.id, problem: 'sha256 differs from the file' });
        else if (actual.size !== fm['size_bytes']) mismatches.push({ attachment_id: r.id, problem: 'size_bytes differs from the file' });
        else distinct.set(actual.sha256, { size: actual.size, abs, mime: typeof fm['mime'] === 'string' ? fm['mime'] : undefined });
      } catch (err) {
        mismatches.push({ attachment_id: r.id, problem: `file unreadable: ${(err as Error).message.split('\n')[0]}` });
      }
    });
    const report: StageAReport = {
      stage: 'A',
      dry_run: ctx.dryRun === true,
      records: records.length,
      records_to_check: targets.length,
      text_records: records.filter((r) => kindOf(fmOf(r)) === 'text').length,
      mismatches: mismatches.length,
      distinct_blobs: distinct.size,
      already_stored: 0,
      uploaded: 0,
      bytes_to_upload: 0,
      unreferenced_files: unreferenced.length,
      exit: null,
      ms: 0,
      details: { mismatches: mismatches.sort((a, b) => a.attachment_id.localeCompare(b.attachment_id)), unreferenced_files: unreferenced, missing: [], corrupt: [] },
    };
    if (mismatches.length > 0) {
      report.ms = Date.now() - t0;
      throw new MigrationRefusedError('A', `${mismatches.length} record(s) don't match their file; nothing was uploaded (fix them first)`, report);
    }
    const toUpload: Array<[string, { size: number; abs: string; mime: string | undefined }]> = [];
    await mapLimit([...distinct.entries()], 8, async (e) => {
      const st = await ctx.store.stat(e[0]);
      if (st && st.size === e[1].size) report.already_stored++;
      else if (st) throw new MigrationRefusedError('A', `a stored blob has the wrong size (${e[0].slice(0, 12)}…); investigate before uploading`);
      else toUpload.push(e);
    });
    report.bytes_to_upload = toUpload.reduce((s, [, v]) => s + v.size, 0);
    if (!ctx.dryRun) {
      let done = 0;
      await mapLimit(toUpload, 4, async ([sha, v]) => {
        await ctx.store.put({ sha256: sha, size: v.size }, createReadStream(v.abs), v.mime ? { contentType: v.mime } : {});
        report.uploaded++;
        done++;
        if (done % 100 === 0) say(`uploaded ${done} of ${toUpload.length}`);
      });
      say('re-reading every stored file to check its bytes…');
      const exit = await verifyBlobsStored(ctx, { rehash: true });
      report.exit = { ok: exit.ok, checked: exit.checked, missing: exit.missing.length, corrupt: exit.corrupt.length };
      report.details.missing = exit.missing;
      report.details.corrupt = exit.corrupt;
      if (!exit.ok) {
        report.ms = Date.now() - t0;
        throw new MigrationRefusedError('A', `${exit.missing.length} record(s) have no blob in the store and ${exit.corrupt.length} stored file(s) don't match their sha256; re-run stage A`, report);
      }
    }
    report.ms = Date.now() - t0;
    return report;
  });
}

// ── Stage B ───────────────────────────────────────────────────────────────

export interface StageBReport {
  stage: 'B';
  dry_run: boolean;
  already_done: boolean;
  records_to_blob: number;
  records_to_git: number;
  sources_image_path_removed: number;
  sources_entry_added: number;
  sources_linked_other_role: number;
  portraits_converted: number;
  portrait_entries_added: number;
  portrait_entries_promoted: number;
  portrait_entries_demoted: number;
  empty_legacy_dropped: number;
  binaries_removed: number;
  unreferenced_kept: number;
  commit_sha?: string;
  exit: { ok: boolean; index_errors: number; opened: number; open_failures: number; audit_problems: number; leftovers: number } | null;
  ms: number;
  details: { unresolved: string[]; leftovers: string[]; open_failures: string[]; audit: unknown; invalid: string[] };
}

type AttachmentRef = { attachment_id: string; role?: string; caption?: string } & Record<string, unknown>;
const refsOf = (fm: Record<string, unknown>): AttachmentRef[] =>
  Array.isArray(fm['attachments']) ? (fm['attachments'] as unknown[]).filter((a): a is AttachmentRef => !!a && typeof a === 'object' && typeof (a as AttachmentRef).attachment_id === 'string') : [];
const isEmptyValue = (v: unknown): boolean => v === null || v === '';

/** B's exit state: no v1 record, no legacy reference, no binary left in git, every record readable. */
export async function verifyStageB(ctx: StageContext, opts: { sampleImages?: number } = {}): Promise<{ ok: boolean; index_errors: number; opened: number; open_failures: string[]; audit_problems: number; audit: unknown; leftovers: string[] }> {
  const root = ctx.dataRepoRoot;
  const leftovers = await legacyLeftovers(root);
  const indexErrors = (await indexCheck(root)).errors;
  // Every non-image record, and an even sample of images, read in full and hashed
  // (stage A already re-read every stored file by sha256).
  const records = await loadType(root, 'attachment');
  const imgs = records.filter((r) => kindOf(fmOf(r)) === 'img');
  const n = opts.sampleImages ?? 200;
  const step = Math.max(1, Math.floor(imgs.length / Math.max(1, n)));
  const sample = [...records.filter((r) => kindOf(fmOf(r)) !== 'img'), ...imgs.filter((_, i) => i % step === 0).slice(0, n)];
  const failures: string[] = [];
  await mapLimit(sample, 4, async (r) => {
    try {
      const got = await hashStream(await openAttachment({ dataRepoRoot: root, blobStore: ctx.store }, fmOf(r)));
      if (got.sha256 !== fmOf(r)['sha256']) failures.push(r.id);
    } catch {
      failures.push(r.id);
    }
  });
  const audit = await auditBlobs({ dataRepoRoot: root, blobStore: ctx.store });
  const auditProblems = audit.missing_blobs.length + audit.size_mismatches.length + audit.invalid_records.length;
  return {
    ok: leftovers.length === 0 && indexErrors === 0 && failures.length === 0 && auditProblems === 0,
    index_errors: indexErrors,
    opened: sample.length,
    open_failures: failures.sort(),
    audit_problems: auditProblems,
    audit: { missing_blobs: audit.missing_blobs.length, size_mismatches: audit.size_mismatches.length, invalid_records: audit.invalid_records.length },
    leftovers,
  };
}

/** What B must have removed: records with a binary in git, local_path on blob records, legacy references, binaries in git. */
export async function legacyLeftovers(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const r of await loadType(root, 'attachment')) {
    const fm = fmOf(r);
    if (inGitBinary(fm)) out.push(`${r.relPath}: binary still referenced in git`);
    else if (isV1(fm)) out.push(`${r.relPath}: still a v1 record`);
    else if (fm['storage'] === 'blob' && fm['local_path'] !== undefined) out.push(`${r.relPath}: blob record with local_path`);
  }
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
    if (type === 'attachment') continue;
    for (const l of await loadType(root, type)) {
      const fm = fmOf(l);
      if (fm['image_local_path'] !== undefined) out.push(`${l.relPath}: image_local_path`);
      const portrait = fm['portrait_attachment_id'];
      if (portrait !== undefined && !(typeof portrait === 'string' && portrait.startsWith('AT-'))) out.push(`${l.relPath}: filename portrait`);
      if (BINARY_PATH.test(l.raw)) out.push(`${l.relPath}: mentions a binary attachment path`);
    }
  }
  for (const p of await trackedFiles(root, 'attachments/')) {
    if (BINARY_PATH.test(p)) out.push(`${p}: binary still in git`);
  }
  return out.sort();
}

/** Open proposals that would write a legacy reference back after B. */
async function legacyOpenProposals(root: string): Promise<string[]> {
  const out: string[] = [];
  let tracked: string[];
  try {
    tracked = (await git(root, ['ls-files', '-z', '--', 'staging/'])).split('\0').filter((p) => p.endsWith('.md'));
  } catch {
    return out;
  }
  await mapLimit(tracked, 32, async (rel) => {
    const raw = await readFile(path.join(root, rel), 'utf8').catch(() => '');
    if (!/^status: proposed$/m.test(raw)) return;
    if (/image_local_path|portrait_attachment_id/.test(raw) || BINARY_PATH.test(raw)) {
      try {
        if (parseStagingFile(raw).frontmatter.status === 'proposed') out.push(rel);
      } catch {
        out.push(rel);
      }
    }
  });
  return out.sort();
}

export async function blobStageB(ctx: StageContext & { validator: SchemaValidator }): Promise<StageBReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-b', async () => {
    await entryChecks(ctx, 'B');
    const report: StageBReport = {
      stage: 'B',
      dry_run: ctx.dryRun === true,
      already_done: false,
      records_to_blob: 0,
      records_to_git: 0,
      sources_image_path_removed: 0,
      sources_entry_added: 0,
      sources_linked_other_role: 0,
      portraits_converted: 0,
      portrait_entries_added: 0,
      portrait_entries_promoted: 0,
      portrait_entries_demoted: 0,
      empty_legacy_dropped: 0,
      binaries_removed: 0,
      unreferenced_kept: 0,
      exit: null,
      ms: 0,
      details: { unresolved: [], leftovers: [], open_failures: [], audit: null, invalid: [] },
    };
    const runExit = async (): Promise<StageBReport> => {
      say('checking the result (index, reading attachments back, blob audit, leftovers)…');
      const exit = await verifyStageB(ctx);
      report.exit = { ok: exit.ok, index_errors: exit.index_errors, opened: exit.opened, open_failures: exit.open_failures.length, audit_problems: exit.audit_problems, leftovers: exit.leftovers.length };
      report.details.leftovers = exit.leftovers;
      report.details.open_failures = exit.open_failures;
      report.details.audit = exit.audit;
      report.ms = Date.now() - t0;
      if (!exit.ok) throw new MigrationRefusedError('B', report.commit_sha || report.already_done ? 'the exit checks failed; see the report (revert the stage B commit to go back, then run index:rebuild)' : 'the exit checks failed', report);
      return report;
    };

    // Already done: only the exit checks run again.
    if ((await legacyLeftovers(root)).length === 0) {
      report.already_done = true;
      if (ctx.dryRun) {
        report.ms = Date.now() - t0;
        return report;
      }
      return runExit();
    }

    say('checking that stage A holds (every blob in the store)…');
    const a = await verifyBlobsStored(ctx);
    if (!a.ok) throw new MigrationRefusedError('B', `${a.missing.length} record(s) have no blob in the store; run stage A first`, { missing: a.missing });
    say('pre-flight: rebuilding the index of the current tree…');
    const pre = await indexCheck(root);
    if (pre.errors > 0) throw new MigrationRefusedError('B', `${pre.errors} entity file(s) fail to index already; fix them first (nothing was changed)`, { index_errors: pre.samples });
    const openLegacy = await legacyOpenProposals(root);
    if (openLegacy.length > 0) throw new MigrationRefusedError('B', `${openLegacy.length} open proposal(s) carry legacy file references; decide them first`, { proposals: openLegacy });

    const records = await loadType(root, 'attachment');
    const byPath = new Map<string, string>(); // pathKey(local_path) → record id
    for (const r of records) {
      const lp = fmOf(r)['local_path'];
      if (typeof lp === 'string') byPath.set(pathKey(lp), r.id);
    }
    const kindById = new Map(records.map((r) => [r.id, kindOf(fmOf(r))]));
    const writes: Array<{ type: EntityType; file: EntityFile }> = [];

    // Records → v2.
    const removeBinaries: string[] = [];
    for (const r of records) {
      const fm = fmOf(r);
      if (inGitBinary(fm)) {
        const next: Record<string, unknown> = { ...fm, schema_version: 2, storage: 'blob' };
        removeBinaries.push(String(fm['local_path']));
        delete next['local_path'];
        report.records_to_blob++;
        writes.push({ type: 'attachment', file: { frontmatter: next as unknown as EntityFile['frontmatter'], body: r.file.body } });
      } else if (isV1(fm)) {
        // A v1 text record: its file stays in git.
        writes.push({ type: 'attachment', file: { frontmatter: { ...fm, schema_version: 2, storage: 'git' } as unknown as EntityFile['frontmatter'], body: r.file.body } });
        report.records_to_git++;
      } else if (fm['storage'] === 'blob' && fm['local_path'] !== undefined) {
        report.details.unresolved.push(`${r.relPath}: blob record that still has a local_path`);
      }
    }

    // Legacy references.
    const changedRaw = new Map<string, string>();
    for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
      if (type === 'attachment') continue;
      for (const l of await loadType(root, type)) {
        const fm = { ...fmOf(l) };
        let changed = false;
        if (fm['attachments'] !== undefined && !Array.isArray(fm['attachments'])) {
          if ('image_local_path' in fm || 'portrait_attachment_id' in fm) report.details.unresolved.push(`${l.relPath}: attachments is not a list`);
          continue;
        }
        if ('image_local_path' in fm) {
          const image = fm['image_local_path'];
          if (isEmptyValue(image)) {
            report.empty_legacy_dropped++;
          } else {
            const id = typeof image === 'string' ? byPath.get(pathKey(image)) : undefined;
            if (!id) {
              report.details.unresolved.push(`${l.relPath}: image_local_path matches no attachment record`);
              continue;
            }
            const link = refsOf(fm).find((a) => a.attachment_id === id);
            if (!link) {
              fm['attachments'] = [...((fm['attachments'] as unknown[] | undefined) ?? []), { attachment_id: id, role: 'primary_scan' }];
              report.sources_entry_added++;
            } else if (link.role !== undefined && link.role !== 'primary_scan') {
              report.sources_linked_other_role++;
            }
            report.sources_image_path_removed++;
          }
          delete fm['image_local_path'];
          changed = true;
        }
        if ('portrait_attachment_id' in fm) {
          const portrait = fm['portrait_attachment_id'];
          if (isEmptyValue(portrait)) {
            delete fm['portrait_attachment_id'];
            report.empty_legacy_dropped++;
            changed = true;
          } else if (typeof portrait === 'string' && !portrait.startsWith('AT-')) {
            const id = byPath.get(pathKey(`attachments/img/${portrait}`)) ?? byPath.get(pathKey(portrait));
            if (!id || kindById.get(id) !== 'img') {
              report.details.unresolved.push(`${l.relPath}: filename portrait matches no image record`);
              continue;
            }
            let found = false;
            const nextRefs = ((fm['attachments'] as unknown[] | undefined) ?? []).map((a) => {
              if (!a || typeof a !== 'object') return a;
              const ref = a as AttachmentRef;
              if (ref.attachment_id === id) {
                found = true;
                if (ref.role !== 'portrait') report.portrait_entries_promoted++;
                return { ...ref, role: 'portrait' };
              }
              if (ref.role === 'portrait') {
                report.portrait_entries_demoted++;
                return { ...ref, role: 'other' };
              }
              return a;
            });
            if (!found) {
              nextRefs.push({ attachment_id: id, role: 'portrait' });
              report.portrait_entries_added++;
            }
            fm['attachments'] = nextRefs;
            delete fm['portrait_attachment_id'];
            report.portraits_converted++;
            changed = true;
          } else if (typeof portrait !== 'string') {
            report.details.unresolved.push(`${l.relPath}: portrait_attachment_id is not text`);
            continue;
          }
        }
        if (changed) {
          const file: EntityFile = { frontmatter: fm as unknown as EntityFile['frontmatter'], body: l.file.body };
          writes.push({ type, file });
          changedRaw.set(l.relPath, serializeFrontmatter(file));
        }
        const text = changedRaw.get(l.relPath) ?? l.raw;
        if (BINARY_PATH.test(text)) report.details.unresolved.push(`${l.relPath}: mentions a binary attachment path`);
      }
    }
    // Every rewritten file must pass its schema (the dry run checks this too).
    for (const w of writes) {
      const v = ctx.validator.validate(w.type, w.file.frontmatter);
      if (!v.ok) report.details.invalid.push(`${String(w.file.frontmatter.id)}: ${(v.errors ?? []).slice(0, 2).map((e) => `${e.path} ${e.message}`).join('; ')}`);
    }
    if (report.details.unresolved.length > 0 || report.details.invalid.length > 0) {
      report.ms = Date.now() - t0;
      throw new MigrationRefusedError('B', `${report.details.unresolved.length} legacy reference(s) can't be converted and ${report.details.invalid.length} rewritten file(s) fail validation; nothing was changed`, report);
    }

    // Files: uploaded binaries leave git; unreferenced binaries move aside (kept in git, outside the rewritten folders).
    const tracked = await trackedFiles(root, 'attachments/');
    const trackedByKey = new Map(tracked.map((p) => [pathKey(p), p]));
    const removals = [...new Set(removeBinaries.map((p) => trackedByKey.get(pathKey(p))).filter((p): p is string => p !== undefined))].sort();
    const unreferenced = unreferencedBinaryFiles(tracked, new Set(byPath.keys()));
    const moves = unreferenced.map((p) => [p, `${UNREFERENCED_DIR}/${p.slice('attachments/'.length)}`] as const);
    for (const [, to] of moves) {
      if (await stat(path.join(root, to)).then(() => true, () => false)) {
        throw new MigrationRefusedError('B', `${to} already exists; move it aside first (nothing was changed)`);
      }
    }
    report.binaries_removed = removals.length;
    report.unreferenced_kept = unreferenced.length;
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }

    say(`writing ${writes.length} records and removing ${removals.length} files from git…`);
    const headBefore = await git(root, ['rev-parse', 'HEAD']);
    await beginChanges(root, 'B');
    const mem = await IndexDatabase.openInMemory();
    try {
      // Entity files through the transaction (validated, small snapshot); the
      // binaries leave git through `git rm` (restorable from HEAD, never held in memory).
      const tx = await withTransaction(
        {
          dataRepoRoot: root,
          index: mem,
          validator: ctx.validator,
          meta: { operation: 'migrate', scope: 'blobs', summary: 'stage B', requestId: newRequestId(), provenance: { kind: 'human' } },
          skipGitCommit: true,
        },
        (t) => {
          for (const w of writes) t.writeEntity(w.type, w.file);
        },
      );
      if (!tx.ok) throw new MigrationRefusedError('B', `the rewrite failed validation or writing: ${(tx.errors ?? []).slice(0, 5).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
      if (removals.length > 0) await git(root, ['rm', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: removals.join('\0') });
      for (const [from, to] of moves) {
        await mkdir(path.dirname(path.join(root, to)), { recursive: true });
        await git(root, ['mv', '--', from, to]);
      }
      // `git rm` already staged the removals (they are no longer in git's
      // index, so committablePaths would drop them): commit them as they are.
      const added = await committablePaths(root, [...(tx.writtenPaths ?? []), ...moves.map(([, to]) => to)]);
      await gitAdd(root, added);
      // Likewise the sources of `git mv` (staged as removed).
      const paths = [...new Set([...added, ...removals, ...moves.map(([from]) => from)])];
      report.commit_sha = await gitCommit(
        root,
        {
          operation: 'migrate',
          scope: 'blobs',
          summary: `stage B — ${report.records_to_blob} records to blob storage, ${report.sources_image_path_removed + report.portraits_converted} legacy references`,
          requestId: newRequestId(),
          provenance: { kind: 'human' },
          trailers: [
            ['records_to_blob', String(report.records_to_blob)],
            ['records_to_git', String(report.records_to_git)],
            ['sources_image_path_removed', String(report.sources_image_path_removed)],
            ['portraits_converted', String(report.portraits_converted)],
            ['binaries_removed', String(report.binaries_removed)],
            ['unreferenced_kept', String(report.unreferenced_kept)],
          ],
        },
        ctx.identity,
        paths,
      );
    } catch (err) {
      const headNow = await git(root, ['rev-parse', 'HEAD']).catch(() => headBefore);
      if (headNow === headBefore) {
        await restoreToHead(root);
        await endChanges(root);
        throw err;
      }
      await endChanges(root);
      throw afterCommit('B', err, report, t0);
    } finally {
      mem.close();
    }
    await endChanges(root);
    try {
      await rebuildOnDiskIndex(root);
      return await runExit();
    } catch (err) {
      throw afterCommit('B', err, report, t0);
    }
  });
}

// ── Stage C ───────────────────────────────────────────────────────────────

/**
 * Entries of `git diff --name-status -M100% -z` that are not pure renames
 * (`R100`) or the layout marker (added, or modified when a flat marker was
 * tracked): stage C must have none.
 */
export function nonRenameEntries(statusZ: string): string[] {
  return parseNameStatus(statusZ).other;
}

/** Parse `git diff --name-status -M100% -z`: pure renames (from → to) and everything else. */
export function parseNameStatus(statusZ: string): { renames: Map<string, string>; other: string[] } {
  const fields = statusZ.split('\0').filter(Boolean);
  const renames = new Map<string, string>();
  const other: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const code = fields[i]!;
    if (code.startsWith('R') || code.startsWith('C')) {
      if (code === 'R100') renames.set(fields[i + 1]!, fields[i + 2]!);
      else other.push(`${code} ${fields[i + 1]}`);
      i += 2;
    } else {
      const p = fields[i + 1];
      if (!((code === 'A' || code === 'M') && p === LAYOUT_FILE)) other.push(`${code} ${p}`);
      i += 1;
    }
  }
  return { renames, other };
}

export interface StageCReport {
  stage: 'C';
  dry_run: boolean;
  already_done: boolean;
  moves: number;
  counts_before: Record<string, number>;
  counts_after?: Record<string, number>;
  commit_sha?: string;
  exit: { ok: boolean; renames_only: boolean; destinations_as_planned: boolean; counts_equal: boolean; index_entities: number; index_errors: number } | null;
  ms: number;
  details: { problems: Array<{ path: string; problem: string }>; non_renames: string[] };
}

export async function blobStageC(ctx: StageContext): Promise<StageCReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-c', async () => {
    await entryChecks(ctx, 'C');
    const before = (await countAtRev(root, 'HEAD')).entity_counts;
    const report: StageCReport = { stage: 'C', dry_run: ctx.dryRun === true, already_done: false, moves: 0, counts_before: before, exit: null, ms: 0, details: { problems: [], non_renames: [] } };
    const plan = await planReshard(root);
    report.details.problems = plan.problems;
    if (plan.problems.length > 0) throw new MigrationRefusedError('C', `${plan.problems.length} misplaced, duplicate or unbucketable entity file(s); fix them first`, report);

    if (refreshRepoLayout(root) === 'bucketed-v1') {
      if (plan.moves.length > 0) throw new MigrationRefusedError('C', `the repo is bucketed but ${plan.moves.length} entity file(s) are still flat`, report);
      // Already done: re-check what can be checked without the stage's own commit.
      report.already_done = true;
      const idx = await indexCheck(root);
      const expected = Object.values(before).reduce((s, n) => s + n, 0);
      report.exit = { ok: idx.errors === 0 && idx.entities === expected, renames_only: true, destinations_as_planned: true, counts_equal: true, index_entities: idx.entities, index_errors: idx.errors };
      report.ms = Date.now() - t0;
      if (!report.exit.ok) throw new MigrationRefusedError('C', 'the repo is bucketed but its index check fails', report);
      return report;
    }

    say('checking that stage B holds…');
    const b = await verifyStageB(ctx);
    if (!b.ok) throw new MigrationRefusedError('C', `stage B's exit checks don't hold (${b.leftovers.length} leftover(s), ${b.index_errors} index error(s), ${b.open_failures.length} unreadable attachment(s), ${b.audit_problems} audit problem(s)); run or fix stage B first`, { leftovers: b.leftovers, open_failures: b.open_failures });
    report.moves = plan.moves.length;
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }
    say(`moving ${plan.moves.length} entity files into their buckets…`);
    const paths = [...plan.moves.flat(), LAYOUT_FILE];
    const headBefore = await git(root, ['rev-parse', 'HEAD']);
    await beginChanges(root, 'C');
    try {
      await applyReshard(root, plan);
      await gitAdd(root, paths);
      report.commit_sha = await gitCommit(
        root,
        {
          operation: 'migrate',
          scope: 'layout',
          summary: `stage C — ${plan.moves.length} entity files moved into hash buckets`,
          requestId: newRequestId(),
          provenance: { kind: 'human' },
          trailers: [['moves', String(plan.moves.length)], ['entity_layout', 'bucketed-v1']],
        },
        ctx.identity,
        paths,
      );
    } catch (err) {
      const headNow = await git(root, ['rev-parse', 'HEAD']).catch(() => headBefore);
      if (headNow === headBefore) {
        await restoreToHead(root);
        await endChanges(root);
        throw err;
      }
      await endChanges(root);
      throw afterCommit('C', err, report, t0);
    }
    await endChanges(root);
    try {
      const parsed = parseNameStatus(await git(root, ['diff', '--name-status', '-M100%', '-z', 'HEAD~1', 'HEAD']));
      const planned = new Map(plan.moves);
      const asPlanned = parsed.renames.size === planned.size && [...parsed.renames].every(([from, to]) => planned.get(from) === to);
      const after = (await countAtRev(root, 'HEAD')).entity_counts;
      const countsEqual = JSON.stringify(Object.entries(before).sort()) === JSON.stringify(Object.entries(after).sort());
      const idx = await rebuildOnDiskIndex(root);
      const expected = Object.values(after).reduce((s, n) => s + n, 0);
      report.counts_after = after;
      report.details.non_renames = parsed.other;
      report.exit = {
        ok: parsed.other.length === 0 && asPlanned && countsEqual && idx.errors === 0 && idx.entities === expected && repoLayout(root) === 'bucketed-v1',
        renames_only: parsed.other.length === 0,
        destinations_as_planned: asPlanned,
        counts_equal: countsEqual,
        index_entities: idx.entities,
        index_errors: idx.errors,
      };
      report.ms = Date.now() - t0;
      if (!report.exit.ok) throw new MigrationRefusedError('C', 'the commit was made but its exit checks failed; see the report (revert the stage C commit to go back, then run index:rebuild)', report);
      return report;
    } catch (err) {
      throw afterCommit('C', err, report, t0);
    }
  });
}

// ── Stage D ───────────────────────────────────────────────────────────────

export interface StageDReport {
  stage: 'D';
  dry_run: boolean;
  already_done: boolean;
  archived: number;
  kept_open: number;
  unreadable_kept: number;
  rows_before: number;
  commit_sha?: string;
  exit: { ok: boolean; rows_identical: boolean; staging_count: number; open_rows: number } | null;
  ms: number;
}

/** Stage D's verdict: the same rows before and after, and only open proposals left in `staging/`. */
export function stageDExit(before: unknown[], after: unknown[], stagingCount: number): NonNullable<StageDReport['exit']> {
  const identical = JSON.stringify(after) === JSON.stringify(before);
  const openRows = (after as Array<{ status?: unknown }>).filter((r) => r.status === 'proposed').length;
  return { ok: identical && stagingCount === openRows, rows_identical: identical, staging_count: stagingCount, open_rows: openRows };
}

async function stagedRows(root: string): Promise<unknown[]> {
  const mem = await IndexDatabase.openInMemory();
  try {
    await rebuildStaging(mem, root);
    return mem.db.prepare('SELECT * FROM staged_writes ORDER BY request_id').all();
  } finally {
    mem.close();
  }
}

export async function blobStageD(ctx: StageContext): Promise<StageDReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  return withRepoWriteLock(root, 'migrate-d', async () => {
    await entryChecks(ctx, 'D');
    // C holds: bucketed, no flat files left, a clean index; B holds: no leftovers.
    if (refreshRepoLayout(root) !== 'bucketed-v1') throw new MigrationRefusedError('D', 'stage C has not run (the repo is not bucketed)');
    const plan = await planReshard(root);
    if (plan.moves.length > 0 || plan.problems.length > 0) throw new MigrationRefusedError('D', `stage C doesn't hold: ${plan.moves.length} flat and ${plan.problems.length} misplaced or duplicate entity file(s)`);
    const leftovers = await legacyLeftovers(root);
    if (leftovers.length > 0) throw new MigrationRefusedError('D', `stage B doesn't hold: ${leftovers.length} leftover(s)`, { leftovers });
    const idx = await indexCheck(root);
    if (idx.errors > 0) throw new MigrationRefusedError('D', `${idx.errors} entity file(s) fail to index; fix them first`, { index_errors: idx.samples });
    // Pre-flight: everything in staging/ must be a readable proposal at its own path.
    const dry = await archiveDecidedStagingFiles({ dataRepoRoot: root, dryRun: true });
    const stagingFiles = (await countAtRev(root, 'HEAD')).staging_count;
    if (dry.skipped.length > 0 || stagingFiles !== dry.archived + dry.kept_open) {
      throw new MigrationRefusedError('D', `staging/ holds ${dry.skipped.length} unreadable or misplaced file(s) and ${stagingFiles - dry.archived - dry.kept_open - dry.skipped.length} other file(s); fix them first (nothing was changed)`, { skipped: dry.skipped.map((s) => s.path) });
    }
    const before = await stagedRows(root);
    const report: StageDReport = {
      stage: 'D',
      dry_run: ctx.dryRun === true,
      already_done: dry.archived === 0,
      archived: dry.archived,
      kept_open: dry.kept_open,
      unreadable_kept: 0,
      rows_before: before.length,
      exit: null,
      ms: 0,
    };
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }
    if (dry.archived > 0) {
      const archived = await archiveDecidedStagingFiles({ dataRepoRoot: root, ...(ctx.identity ? { identity: ctx.identity } : {}) });
      report.archived = archived.archived;
      report.kept_open = archived.kept_open;
      report.unreadable_kept = archived.skipped.length;
      if (archived.commit_sha) report.commit_sha = archived.commit_sha;
    }
    try {
      const after = await stagedRows(root);
      const stagingCount = (await countAtRev(root, 'HEAD')).staging_count;
      await rebuildOnDiskIndex(root);
      report.exit = stageDExit(before, after, stagingCount);
      report.ms = Date.now() - t0;
      if (!report.exit.ok) throw new MigrationRefusedError('D', 'the archive commit was made but its exit checks failed; see the report (revert it to go back, then run index:rebuild)', report);
      return report;
    } catch (err) {
      throw afterCommit('D', err, report, t0);
    }
  });
}
