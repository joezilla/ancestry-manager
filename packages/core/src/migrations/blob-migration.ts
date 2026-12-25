/**
 * Story 26.7 — the one-time migration to the blob store and the new layout,
 * in four verified stages (docs/design/blob-storage-spec.md §8):
 *
 *   A  upload every non-text binary to the store, verified against its record
 *      (the repo is not changed);
 *   B  records v1 → v2 (`storage: blob`, or `storage: git` for text), legacy
 *      path references (Source `image_local_path`, filename portraits) turned
 *      into attachment entries, and the uploaded binaries removed from git —
 *      one commit;
 *   C  every entity file moved into its bucket, with the layout marker — one
 *      rename-only commit;
 *   D  decided proposals archived out of `staging/` (26.9) — one commit.
 *
 * Every stage checks the previous stage's exit state first; a failed check is
 * a refusal, never a skip. Every stage supports a dry run that changes
 * nothing. Reports hold counts; `details` (ids and paths, for the owner's
 * terminal or a local file) is kept apart from the counts so a committed
 * report never carries them.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
import { withTransaction } from '../transaction/with-transaction.js';
import { withRepoWriteLock } from '../transaction/repo-write-lock.js';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { mapLimit } from '../util/map-limit.js';

/** Kinds whose binaries go to the store and leave git (all but text). */
export const BINARY_KINDS = ATTACHMENT_KINDS.filter((k) => k !== 'text');
/** Where unreferenced binaries found in git are kept (outside the folders the history rewrite removes). */
export const UNREFERENCED_DIR = 'attachments/unreferenced';
const BINARY_PATH = new RegExp(`attachments/(?:${BINARY_KINDS.join('|')})/`);

export class MigrationRefusedError extends Error {
  constructor(
    readonly stage: string,
    message: string,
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

async function hashStream(stream: NodeJS.ReadableStream): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of stream as AsyncIterable<Buffer>) h.update(chunk);
  return h.digest('hex');
}

async function trackedFiles(root: string, prefix: string): Promise<string[]> {
  return (await git(root, ['ls-files', '-z', '--', prefix])).split('\0').filter(Boolean);
}

/**
 * The state folder (index, locks, local reports) ignores itself, as the
 * server and a restore set it up; make sure it does before checking the tree.
 */
async function ensureStateDirIgnored(root: string): Promise<void> {
  const dir = path.join(root, '.ancestry-manager-state');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
}

/** The tree must be clean (ignored files such as the index don't count). */
export async function assertCleanTree(root: string, stage: string): Promise<void> {
  await ensureStateDirIgnored(root);
  const out = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const n = out.split('\0').filter(Boolean).length;
  if (n > 0) throw new MigrationRefusedError(stage, `the data repo has ${n} uncommitted change(s); commit or stash them first`);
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

// ── Fresh export (spec §8: within 24 h before B and D) ───────────────────

export interface ExportCheck {
  age_hours: number;
  head_matches: boolean;
  rehearsal_ok: boolean;
}

/**
 * The export at `exportDir` must be at most `maxAgeMs` old, made of this
 * repo's current HEAD, and restore cleanly: the import rehearsal is re-run
 * here into a scratch folder that is deleted afterwards.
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
  if (!Number.isFinite(ageMs) || ageMs > maxAgeMs || ageMs < -5 * 60 * 1000) {
    throw new MigrationRefusedError(stage, `the export is ${(ageMs / 3_600_000).toFixed(1)} h old; make a fresh one (pnpm backup:export) — at most 24 h before this stage`);
  }
  const head = await git(root, ['rev-parse', 'HEAD']);
  const exported = 'sha' in manifest.head ? manifest.head.sha : manifest.head.detached;
  if (exported !== head) throw new MigrationRefusedError(stage, 'the export was not made from the repo as it is now (HEAD moved); make a fresh export');
  const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-migration-rehearsal-'));
  try {
    opts.onProgress?.('rehearsing the restore of the export…');
    const report = await importArchive({ exportDir, targetDir: path.join(scratch, 'restored'), ...(opts.onProgress ? { onProgress: opts.onProgress } : {}) });
    if (!report.ok) throw new MigrationRefusedError(stage, `the export's restore rehearsal failed: ${report.problems.join('; ')}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { age_hours: Number((ageMs / 3_600_000).toFixed(2)), head_matches: true, rehearsal_ok: true };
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
  exit: { ok: boolean; checked: number; missing: number } | null;
  ms: number;
  details: { mismatches: Array<{ attachment_id: string; problem: string }>; unreferenced_files: string[]; missing: string[] };
}

/** Every non-text record (v1, or v2 `storage: blob`) has its blob in the store with the right size. */
export async function verifyBlobsStored(ctx: StageContext): Promise<{ ok: boolean; checked: number; missing: string[] }> {
  const records = await loadType(ctx.dataRepoRoot, 'attachment');
  const want = new Map<string, { size: number; ids: string[] }>();
  for (const r of records) {
    const fm = fmOf(r);
    if (kindOf(fm) === 'text' || fm['storage'] === 'git') continue;
    const sha = String(fm['sha256'] ?? '');
    const entry = want.get(sha);
    if (entry) entry.ids.push(r.id);
    else want.set(sha, { size: Number(fm['size_bytes']), ids: [r.id] });
  }
  const missing: string[] = [];
  await mapLimit([...want.entries()], 8, async ([sha, w]) => {
    const st = await ctx.store.stat(sha).catch(() => null);
    if (!st || st.size !== w.size) missing.push(...w.ids);
  });
  return { ok: missing.length === 0, checked: want.size, missing: missing.sort() };
}

function unreferencedBinaryFiles(tracked: string[], referenced: Set<string>): string[] {
  return tracked.filter((p) => BINARY_PATH.test(p) && !referenced.has(p)).sort();
}

export async function blobStageA(ctx: StageContext): Promise<StageAReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-a', async () => {
    await assertCleanTree(root, 'A');
    // The store answers (a stat of a key that can't exist).
    await ctx.store.stat('0'.repeat(64)).catch((err: Error) => {
      throw new MigrationRefusedError('A', `the blob store is not reachable: ${err.message.split('\n')[0]}`);
    });
    const records = await loadType(root, 'attachment');
    const v1 = records.filter((r) => isV1(fmOf(r)));
    const targets = v1.filter((r) => kindOf(fmOf(r)) !== 'text');
    const referenced = new Set(records.map((r) => fmOf(r)['local_path']).filter((p): p is string => typeof p === 'string'));
    const unreferenced = unreferencedBinaryFiles(await trackedFiles(root, 'attachments/'), referenced);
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
      text_records: v1.length - targets.length,
      mismatches: mismatches.length,
      distinct_blobs: distinct.size,
      already_stored: 0,
      uploaded: 0,
      bytes_to_upload: 0,
      unreferenced_files: unreferenced.length,
      exit: null,
      ms: 0,
      details: { mismatches: mismatches.sort((a, b) => a.attachment_id.localeCompare(b.attachment_id)), unreferenced_files: unreferenced, missing: [] },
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
      const exit = await verifyBlobsStored(ctx);
      report.exit = { ok: exit.ok, checked: exit.checked, missing: exit.missing.length };
      report.details.missing = exit.missing;
      if (!exit.ok) {
        report.ms = Date.now() - t0;
        throw new MigrationRefusedError('A', `${exit.missing.length} record(s) still have no blob in the store; re-run stage A`, report);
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
  records_to_blob: number;
  records_to_git: number;
  sources_image_path_removed: number;
  sources_entry_added: number;
  portraits_converted: number;
  portrait_entries_added: number;
  portrait_entries_promoted: number;
  portrait_entries_demoted: number;
  binaries_removed: number;
  unreferenced_kept: number;
  commit_sha?: string;
  exit: { ok: boolean; index_errors: number; opened: number; open_failures: number; audit_problems: number; leftovers: number } | null;
  ms: number;
  details: { unresolved: string[]; leftovers: string[]; open_failures: string[]; audit: unknown };
}

type AttachmentRef = { attachment_id: string; role?: string; caption?: string } & Record<string, unknown>;
const refsOf = (fm: Record<string, unknown>): AttachmentRef[] =>
  Array.isArray(fm['attachments']) ? (fm['attachments'] as unknown[]).filter((a): a is AttachmentRef => !!a && typeof a === 'object' && typeof (a as AttachmentRef).attachment_id === 'string') : [];

/** B's exit state: no v1 record, no legacy reference, no binary left in git, every record readable. */
export async function verifyStageB(ctx: StageContext, opts: { sampleImages?: number } = {}): Promise<{ ok: boolean; index_errors: number; opened: number; open_failures: string[]; audit_problems: number; audit: unknown; leftovers: string[] }> {
  const root = ctx.dataRepoRoot;
  const leftovers = await legacyLeftovers(root);
  const mem = await IndexDatabase.openInMemory();
  let indexErrors: number;
  try {
    indexErrors = (await rebuildIndex(mem, root)).errors.length;
  } finally {
    mem.close();
  }
  // Every doc and text record, and an even sample of images, read in full and hashed.
  const records = await loadType(root, 'attachment');
  const imgs = records.filter((r) => kindOf(fmOf(r)) === 'img');
  const n = opts.sampleImages ?? 200;
  const step = Math.max(1, Math.floor(imgs.length / Math.max(1, n)));
  const sample = [...records.filter((r) => kindOf(fmOf(r)) !== 'img'), ...imgs.filter((_, i) => i % step === 0).slice(0, n)];
  const failures: string[] = [];
  await mapLimit(sample, 4, async (r) => {
    try {
      const got = await hashStream(await openAttachment({ dataRepoRoot: root, blobStore: ctx.store }, fmOf(r)));
      if (got !== fmOf(r)['sha256']) failures.push(r.id);
    } catch {
      failures.push(r.id);
    }
  });
  const audit = await auditBlobs({ dataRepoRoot: root, blobStore: ctx.store });
  const auditProblems = audit.missing_blobs.length + audit.size_mismatches.length + audit.invalid_records.length;
  const ok = leftovers.length === 0 && indexErrors === 0 && failures.length === 0 && auditProblems === 0;
  return {
    ok,
    index_errors: indexErrors,
    opened: sample.length,
    open_failures: failures.sort(),
    audit_problems: auditProblems,
    audit: { missing_blobs: audit.missing_blobs.length, size_mismatches: audit.size_mismatches.length, invalid_records: audit.invalid_records.length },
    leftovers,
  };
}

/** What B must have removed: v1 records, local_path on blob records, legacy references, binaries in git. */
export async function legacyLeftovers(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const r of await loadType(root, 'attachment')) {
    const fm = fmOf(r);
    if (isV1(fm)) out.push(`${r.relPath}: still a v1 record`);
    else if (fm['storage'] === 'blob' && fm['local_path'] !== undefined) out.push(`${r.relPath}: blob record with local_path`);
  }
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
    if (type === 'attachment') continue;
    for (const l of await loadType(root, type)) {
      const fm = fmOf(l);
      if (fm['image_local_path'] !== undefined) out.push(`${l.relPath}: image_local_path`);
      const portrait = fm['portrait_attachment_id'];
      if (typeof portrait === 'string' && !portrait.startsWith('AT-')) out.push(`${l.relPath}: filename portrait`);
      if (BINARY_PATH.test(l.raw)) out.push(`${l.relPath}: mentions a binary attachment path`);
    }
  }
  for (const p of await trackedFiles(root, 'attachments/')) {
    if (BINARY_PATH.test(p)) out.push(`${p}: binary still in git`);
  }
  return out.sort();
}

export async function blobStageB(ctx: StageContext & { validator: SchemaValidator }): Promise<StageBReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-b', async () => {
    await assertCleanTree(root, 'B');
    say('checking that stage A holds (every blob in the store)…');
    const a = await verifyBlobsStored(ctx);
    if (!a.ok) throw new MigrationRefusedError('B', `${a.missing.length} record(s) have no blob in the store; run stage A first`, { missing: a.missing });

    const records = await loadType(root, 'attachment');
    const byPath = new Map<string, string>();
    for (const r of records) {
      const lp = fmOf(r)['local_path'];
      if (typeof lp === 'string') byPath.set(lp, r.id);
    }
    const kindById = new Map(records.map((r) => [r.id, kindOf(fmOf(r))]));
    const writes: Array<{ type: EntityType; file: EntityFile }> = [];
    const report: StageBReport = {
      stage: 'B',
      dry_run: ctx.dryRun === true,
      records_to_blob: 0,
      records_to_git: 0,
      sources_image_path_removed: 0,
      sources_entry_added: 0,
      portraits_converted: 0,
      portrait_entries_added: 0,
      portrait_entries_promoted: 0,
      portrait_entries_demoted: 0,
      binaries_removed: 0,
      unreferenced_kept: 0,
      exit: null,
      ms: 0,
      details: { unresolved: [], leftovers: [], open_failures: [], audit: null },
    };

    // Records v1 → v2.
    const removeBinaries: string[] = [];
    for (const r of records) {
      const fm = fmOf(r);
      if (!isV1(fm)) continue;
      const next: Record<string, unknown> = { ...fm, schema_version: 2 };
      if (kindOf(fm) === 'text') {
        next['storage'] = 'git';
        report.records_to_git++;
      } else {
        next['storage'] = 'blob';
        removeBinaries.push(String(fm['local_path']));
        delete next['local_path'];
        report.records_to_blob++;
      }
      writes.push({ type: 'attachment', file: { frontmatter: next as unknown as EntityFile['frontmatter'], body: r.file.body } });
    }

    // Legacy references.
    const changedRaw = new Map<string, string>(); // relPath → new text (for the leftover scan)
    for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
      if (type === 'attachment') continue;
      for (const l of await loadType(root, type)) {
        const fm = { ...fmOf(l) };
        let changed = false;
        const image = fm['image_local_path'];
        if (image !== undefined) {
          const id = typeof image === 'string' ? byPath.get(image) : undefined;
          if (!id) {
            report.details.unresolved.push(`${l.relPath}: image_local_path matches no attachment record`);
            continue;
          }
          const refs = refsOf(fm);
          if (!refs.some((a) => a.attachment_id === id)) {
            fm['attachments'] = [...(Array.isArray(fm['attachments']) ? (fm['attachments'] as unknown[]) : []), { attachment_id: id, role: 'primary_scan' }];
            report.sources_entry_added++;
          }
          delete fm['image_local_path'];
          report.sources_image_path_removed++;
          changed = true;
        }
        const portrait = fm['portrait_attachment_id'];
        if (typeof portrait === 'string' && !portrait.startsWith('AT-')) {
          const id = byPath.get(`attachments/img/${portrait}`) ?? byPath.get(portrait);
          if (!id || kindById.get(id) !== 'img') {
            report.details.unresolved.push(`${l.relPath}: filename portrait matches no image record`);
            continue;
          }
          const existing = Array.isArray(fm['attachments']) ? (fm['attachments'] as unknown[]) : [];
          let found = false;
          const nextRefs = existing.map((a) => {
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
    if (report.details.unresolved.length > 0) {
      report.ms = Date.now() - t0;
      throw new MigrationRefusedError('B', `${report.details.unresolved.length} legacy reference(s) can't be converted; nothing was changed`, report);
    }

    // Files: uploaded binaries leave git; unreferenced binaries move aside (kept in git, outside the rewritten folders).
    const tracked = await trackedFiles(root, 'attachments/');
    const trackedSet = new Set(tracked);
    const removals = [...new Set(removeBinaries)].filter((p) => trackedSet.has(p)).sort();
    const referenced = new Set(byPath.keys());
    const unreferenced = unreferencedBinaryFiles(tracked, referenced);
    const moves = unreferenced.map((p) => [p, `${UNREFERENCED_DIR}/${p.slice('attachments/'.length)}`] as const);
    report.binaries_removed = removals.length;
    report.unreferenced_kept = unreferenced.length;
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }

    say(`writing ${writes.length} records and removing ${removals.length} files from git…`);
    const mem = await IndexDatabase.openInMemory();
    let committed = false;
    let rollback: (() => Promise<void>) | undefined;
    try {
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
          for (const p of removals) t.deleteFile(p);
        },
      );
      if (!tx.ok) throw new MigrationRefusedError('B', `the rewrite failed validation or writing: ${(tx.errors ?? []).slice(0, 5).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
      rollback = tx.rollback;
      for (const [from, to] of moves) {
        await mkdir(path.dirname(path.join(root, to)), { recursive: true });
        await rename(path.join(root, from), path.join(root, to));
      }
      const paths = await committablePaths(root, [...(tx.writtenPaths ?? []), ...moves.flat()]);
      await gitAdd(root, paths);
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
      committed = true;
    } catch (err) {
      if (!committed) {
        for (const [from, to] of moves) await rename(path.join(root, to), path.join(root, from)).catch(() => undefined);
        await rollback?.().catch(() => undefined);
        await git(root, ['reset', '-q', '--', 'attachments/', ...Object.values(ENTITY_DIRECTORIES)]).catch(() => undefined);
      }
      throw err;
    } finally {
      mem.close();
    }

    say('rebuilding the index and checking the result…');
    await rebuildOnDiskIndex(root);
    const exit = await verifyStageB(ctx);
    report.exit = { ok: exit.ok, index_errors: exit.index_errors, opened: exit.opened, open_failures: exit.open_failures.length, audit_problems: exit.audit_problems, leftovers: exit.leftovers.length };
    report.details.leftovers = exit.leftovers;
    report.details.open_failures = exit.open_failures;
    report.details.audit = exit.audit;
    report.ms = Date.now() - t0;
    if (!exit.ok) throw new MigrationRefusedError('B', 'the commit was made but its exit checks failed; see the report (revert the stage B commit to go back)', report);
    return report;
  });
}

// ── Stage C ───────────────────────────────────────────────────────────────

/**
 * Entries of `git diff --name-status -M100% -z` that are not pure renames
 * (`R100`) or the added layout marker: stage C must have none.
 */
export function nonRenameEntries(statusZ: string): string[] {
  const fields = statusZ.split('\0').filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const code = fields[i]!;
    if (code.startsWith('R') || code.startsWith('C')) {
      if (code !== 'R100') out.push(`${code} ${fields[i + 1]}`);
      i += 2;
    } else {
      const p = fields[i + 1];
      if (!(code === 'A' && p === LAYOUT_FILE)) out.push(`${code} ${p}`);
      i += 1;
    }
  }
  return out;
}

export interface StageCReport {
  stage: 'C';
  dry_run: boolean;
  moves: number;
  counts_before: Record<string, number>;
  counts_after?: Record<string, number>;
  commit_sha?: string;
  exit: { ok: boolean; renames_only: boolean; counts_equal: boolean; index_entities: number; index_errors: number } | null;
  ms: number;
  details: { problems: Array<{ path: string; problem: string }>; non_renames: string[] };
}

export async function blobStageC(ctx: StageContext): Promise<StageCReport> {
  const t0 = Date.now();
  const root = ctx.dataRepoRoot;
  const say = ctx.onProgress ?? (() => undefined);
  return withRepoWriteLock(root, 'migrate-c', async () => {
    await assertCleanTree(root, 'C');
    const leftovers = await legacyLeftovers(root);
    if (leftovers.length > 0) throw new MigrationRefusedError('C', `stage B has not run (or not completely): ${leftovers.length} leftover(s)`, { leftovers });
    if (refreshRepoLayout(root) !== 'flat') throw new MigrationRefusedError('C', 'the repo is already bucketed');
    const plan = await planReshard(root);
    const before = (await countAtRev(root, 'HEAD')).entity_counts;
    const report: StageCReport = { stage: 'C', dry_run: ctx.dryRun === true, moves: plan.moves.length, counts_before: before, exit: null, ms: 0, details: { problems: plan.problems, non_renames: [] } };
    if (plan.problems.length > 0) throw new MigrationRefusedError('C', `${plan.problems.length} misplaced or duplicate entity file(s); fix them first`, report);
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }
    say(`moving ${plan.moves.length} entity files into their buckets…`);
    const paths = [...plan.moves.flat(), LAYOUT_FILE];
    let committed = false;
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
      committed = true;
    } finally {
      if (!committed) {
        for (const [from, to] of plan.moves) await rename(path.join(root, to), path.join(root, from)).catch(() => undefined);
        await rm(path.join(root, LAYOUT_FILE), { force: true });
        await git(root, ['reset', '-q', '--', ...Object.values(ENTITY_DIRECTORIES), LAYOUT_FILE]).catch(() => undefined);
        refreshRepoLayout(root);
      }
    }
    const nonRenames = nonRenameEntries(await git(root, ['diff', '--name-status', '-M100%', '-z', 'HEAD~1', 'HEAD']));
    const after = (await countAtRev(root, 'HEAD')).entity_counts;
    const countsEqual = JSON.stringify(Object.entries(before).sort()) === JSON.stringify(Object.entries(after).sort());
    const idx = await rebuildOnDiskIndex(root);
    const expected = Object.values(after).reduce((s, n) => s + n, 0);
    report.counts_after = after;
    report.details.non_renames = nonRenames;
    report.exit = { ok: nonRenames.length === 0 && countsEqual && idx.errors === 0 && idx.entities === expected && repoLayout(root) === 'bucketed-v1', renames_only: nonRenames.length === 0, counts_equal: countsEqual, index_entities: idx.entities, index_errors: idx.errors };
    report.ms = Date.now() - t0;
    if (!report.exit.ok) throw new MigrationRefusedError('C', 'the commit was made but its exit checks failed; see the report (revert the stage C commit to go back)', report);
    return report;
  });
}

// ── Stage D ───────────────────────────────────────────────────────────────

export interface StageDReport {
  stage: 'D';
  dry_run: boolean;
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
    await assertCleanTree(root, 'D');
    if (refreshRepoLayout(root) !== 'bucketed-v1') throw new MigrationRefusedError('D', 'stage C has not run (the repo is not bucketed)');
    const leftovers = await legacyLeftovers(root);
    if (leftovers.length > 0) throw new MigrationRefusedError('D', `stage B has not run (or not completely): ${leftovers.length} leftover(s)`, { leftovers });
    const before = await stagedRows(root);
    const archived = await archiveDecidedStagingFiles({ dataRepoRoot: root, ...(ctx.identity ? { identity: ctx.identity } : {}), dryRun: ctx.dryRun === true });
    const report: StageDReport = {
      stage: 'D',
      dry_run: ctx.dryRun === true,
      archived: archived.archived,
      kept_open: archived.kept_open,
      unreadable_kept: archived.skipped.length,
      rows_before: before.length,
      ...(archived.commit_sha ? { commit_sha: archived.commit_sha } : {}),
      exit: null,
      ms: 0,
    };
    if (ctx.dryRun) {
      report.ms = Date.now() - t0;
      return report;
    }
    const after = await stagedRows(root);
    const stagingCount = (await countAtRev(root, 'HEAD')).staging_count;
    await rebuildOnDiskIndex(root);
    report.exit = stageDExit(before, after, stagingCount);
    report.ms = Date.now() - t0;
    if (!report.exit.ok) throw new MigrationRefusedError('D', 'the archive commit was made but its exit checks failed; see the report', report);
    return report;
  });
}
