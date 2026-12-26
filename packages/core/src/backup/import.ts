import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { git } from '../git/exec.js';
import { IndexDatabase, STATE_DIR_GITIGNORE } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { sha256File, verifyingStream, type BlobSink } from './blob-io.js';
import { BUNDLE_FILE, BackupError, MANIFEST_FILE, exportBlobPath, parseManifest, type ExportManifest } from './manifest.js';
import {
  CASE_INSENSITIVE_FS,
  assertFreeSpace,
  bundleHeads,
  countAtRev,
  enclosingWorkTree,
  ioError,
  isSymlink,
  localRefs,
  realpathDeep,
} from './repo-facts.js';
import { stateDir } from '../config/paths.js';

/**
 * Story 26.8 — restore a full export into a fresh folder and prove it.
 *
 *   1. Verify the export without touching the target: manifest, sha256 of
 *      the bundle and every blob, the manifest's refs against the bundle's
 *      own heads, and `git bundle verify` (header and prerequisites only).
 *   2. Restore: `git init` (same object format), fetch every branch, tag and
 *      HEAD from the bundle — index-pack verifies every object here, so a
 *      damaged pack fails as `bundle_invalid` and the target is removed —
 *      then check out HEAD.
 *   3. Prove: exact refs; entity, staging and file counts vs the manifest
 *      (consistency checks); a full index build with no errors; `git fsck
 *      --connectivity-only`. Any problem keeps the target for inspection
 *      and throws a `RestoreVerificationError` carrying the report.
 *   4. Only then write blobs to the blob store, each verified while it
 *      streams, so a failed restore never changes the store.
 *
 * Story 26.7 T10a — records name their files by sha256 and size only, so the
 * sink can be any blob store (the new system's R2 bucket, another bucket, a
 * local folder). `skipBlobs` restores git only (the blobs are still checked
 * in step 1). A data-only export reports how many files the records need that
 * it does not hold (`blobs.not_in_export`).
 */

export interface ImportOptions {
  exportDir: string;
  targetDir: string;
  blobSink?: BlobSink;
  /** Restore git only: the export's blobs are verified but not written anywhere. */
  skipBlobs?: boolean;
  /** Allow a target inside an existing git work tree (e.g. a home folder kept in git). */
  allowInsideWorkTree?: boolean;
  onProgress?: (message: string) => void;
}

export interface ImportReport {
  ok: boolean;
  target: string;
  /** Set when verification failed: the restored folder was kept for inspection. */
  target_kept?: boolean;
  problems: string[];
  refs_matched: number;
  head: string;
  counts: Record<string, { expected: number; found: number }>;
  staging: { expected: number; found: number };
  tracked_files: { expected: number; found: number };
  index: { entities: number; errors: number; staging_rows: number; staging_skipped: number; warnings?: Array<{ file: string; warning: string }> };
  blobs: {
    written: number;
    already_present: number;
    total: number;
    /** `full`, `data-only`, or `unknown` for exports made before Story 26.7 T10a. */
    mode: 'full' | 'data-only' | 'unknown';
    /** Blobs in the export that were verified but not written (`skipBlobs`). */
    skipped: number;
    /** Files the records need that a data-only export does not hold. */
    not_in_export: number;
  };
  fsck: 'ok' | 'failed' | 'not_run';
  remotes_to_readd: string[];
  timings_ms: { verify: number; restore: number; prove: number; blobs: number; total: number };
}

/** Thrown when the restored content does not match the manifest; the target is kept for inspection. */
export class RestoreVerificationError extends BackupError {
  constructor(
    readonly problems: string[],
    readonly report: ImportReport,
  ) {
    super('verification_failed', `restore verification failed (target kept for inspection at ${report.target}):\n  ${problems.join('\n  ')}`);
  }
}

/** Present in a target while an import is running or after it failed verification. */
export const IMPORT_MARKER = '.ancestry-import-in-progress';

/** Git settings for every restore command: no line-ending conversion, no user hooks. */
const RESTORE_CFG = ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null'];

async function dirState(p: string): Promise<'missing' | 'empty' | 'non-empty'> {
  let entries: string[];
  try {
    if (!(await lstat(p)).isDirectory()) return 'non-empty';
    entries = await readdir(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw ioError(`cannot inspect ${p}`, err);
  }
  return entries.length === 0 ? 'empty' : 'non-empty';
}

async function readOrExplain<T>(what: string, missingMessage: string, code: 'bad_manifest' | 'checksum', fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new BackupError(code, missingMessage);
    throw ioError(`cannot read ${what}`, err);
  }
}

/** Verify the whole export without touching any target. Returns the manifest. */
export async function verifyExport(exportDir: string): Promise<ExportManifest> {
  const raw = await readOrExplain(MANIFEST_FILE, `${exportDir} has no ${MANIFEST_FILE} (not an export, or an unfinished one)`, 'bad_manifest', () =>
    readFile(path.join(exportDir, MANIFEST_FILE), 'utf8'),
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BackupError('bad_manifest', `${MANIFEST_FILE} is not valid JSON`);
  }
  const manifest = parseManifest(parsed);

  const bundlePath = path.join(exportDir, BUNDLE_FILE);
  const bundleSum = await readOrExplain(BUNDLE_FILE, `${BUNDLE_FILE} is missing`, 'checksum', () => sha256File(bundlePath));
  if (bundleSum.size !== manifest.bundle.size || bundleSum.sha256 !== manifest.bundle.sha256) {
    throw new BackupError('checksum', `${BUNDLE_FILE} does not match the manifest (corrupted or replaced)`);
  }
  // `git bundle verify` needs a repository: a throwaway empty one of the same object format.
  const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-verify-'));
  let heads: { refs: Record<string, string>; head: string | null };
  try {
    await git(scratch, ['init', '-q', '--bare', `--object-format=${manifest.object_format ?? 'sha1'}`]);
    try {
      await git(scratch, ['bundle', 'verify', '-q', bundlePath]);
    } catch (err) {
      throw new BackupError('bundle_invalid', `${BUNDLE_FILE} failed git bundle verify: ${(err as Error).message}`);
    }
    heads = await bundleHeads(scratch, bundlePath);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  // The manifest must describe exactly what the bundle holds.
  const problems: string[] = [];
  for (const [name, sha] of Object.entries(manifest.refs)) {
    if (heads.refs[name] !== sha) problems.push(`${name}: manifest ${sha}, bundle ${heads.refs[name] ?? 'missing'}`);
  }
  for (const name of Object.keys(heads.refs)) if (!(name in manifest.refs)) problems.push(`bundle has unlisted ref ${name}`);
  const headSha = 'ref' in manifest.head ? manifest.head.sha : manifest.head.detached;
  if (heads.head !== headSha) problems.push(`HEAD: manifest ${headSha}, bundle ${heads.head ?? 'missing'}`);
  if (problems.length > 0) throw new BackupError('refs_mismatch', `the manifest does not match the bundle:\n  ${problems.join('\n  ')}`);

  if (CASE_INSENSITIVE_FS) {
    const seen = new Map<string, string>();
    for (const name of Object.keys(manifest.refs)) {
      const other = seen.get(name.toLowerCase());
      if (other) {
        throw new BackupError('usage', `refs ${other} and ${name} differ only in case and cannot both exist on this filesystem; restore on a case-sensitive one`);
      }
      seen.set(name.toLowerCase(), name);
    }
  }
  for (const b of manifest.blobs) {
    const got = await readOrExplain(`blob ${b.sha256}`, `blob ${b.sha256} is missing from the export`, 'checksum', () =>
      sha256File(path.join(exportDir, exportBlobPath(b.sha256))),
    );
    if (got.sha256 !== b.sha256 || got.size !== b.size) throw new BackupError('checksum', `blob ${b.sha256} does not match its checksum`);
  }
  return manifest;
}

export async function importArchive(opts: ImportOptions): Promise<ImportReport> {
  const t0 = performance.now();
  const say = opts.onProgress ?? (() => undefined);
  const exportDir = await realpathDeep(opts.exportDir);
  const target = await realpathDeep(opts.targetDir);

  // 1. Everything is checked before the target is touched.
  say('verifying the export…');
  const manifest = await verifyExport(exportDir);
  if (await isSymlink(path.resolve(opts.targetDir))) throw new BackupError('usage', `${opts.targetDir} is a symbolic link; give a real folder`);
  const before = await dirState(target);
  if (before === 'non-empty') {
    const leftover = await lstat(path.join(target, IMPORT_MARKER)).then(() => true, () => false);
    throw new BackupError(
      'target_not_empty',
      leftover ? `${target} holds an interrupted or failed import (${IMPORT_MARKER}); remove the folder and retry` : `${target} exists and is not empty`,
    );
  }
  if (!opts.allowInsideWorkTree) {
    const tree = await enclosingWorkTree(target);
    if (tree) throw new BackupError('usage', `${target} is inside the git repository ${tree}; restore to a folder outside any repository`);
  }
  if (manifest.blobs.length > 0 && !opts.blobSink && !opts.skipBlobs) {
    throw new BackupError(
      'no_blob_sink',
      `the export holds ${manifest.blobs.length} blob(s) but no blob store is configured to receive them; configure this system's blob store, or skip the blobs`,
    );
  }
  // History + checked-out files + index: about 2.3× the bundle (6.6 GiB for a 2.99 GB bundle in the 26.8 rehearsal).
  await assertFreeSpace(path.dirname(target), Math.ceil(2.3 * manifest.bundle.size));
  const verifyMs = performance.now() - t0;

  // 2. Claim the target exclusively, then restore.
  let createdRoot: string | undefined;
  try {
    if (before === 'missing') {
      createdRoot = (await mkdir(path.dirname(target), { recursive: true })) ?? undefined;
      await mkdir(target); // EEXIST: someone else got there first
      createdRoot ??= target;
    }
    await writeFile(path.join(target, IMPORT_MARKER), `${new Date().toISOString()}\n`, { flag: 'wx' });
  } catch (err) {
    if (createdRoot) await rm(createdRoot, { recursive: true, force: true }).catch(() => undefined);
    throw new BackupError('target_not_empty', `${target} could not be claimed for the restore (another import running?): ${(err as Error).message}`);
  }
  const cleanup = async (): Promise<void> => {
    if (createdRoot) await rm(createdRoot, { recursive: true, force: true });
    else for (const e of await readdir(target)) await rm(path.join(target, e), { recursive: true, force: true });
  };

  let t = performance.now();
  const bundlePath = path.join(exportDir, BUNDLE_FILE);
  const headSha = 'ref' in manifest.head ? manifest.head.sha : manifest.head.detached;
  const rgit = (args: string[]): Promise<string> => git(target, [...RESTORE_CFG, ...args]);
  try {
    say('restoring the repository…');
    await rgit(['init', '-q', `--object-format=${manifest.object_format ?? 'sha1'}`]);
    // Park HEAD on a name no exported branch uses, so the fetch can write every branch.
    let park = 'refs/heads/__ancestry_restore__';
    while (park in manifest.refs) park += '_';
    await rgit(['symbolic-ref', 'HEAD', park]);
    // Branches, tags and HEAD itself (a detached HEAD may be on no branch or tag).
    // `git bundle verify` checks only the header; index-pack verifies every object here.
    try {
      await rgit(['fetch', '-q', '--no-tags', bundlePath, 'refs/heads/*:refs/heads/*', 'refs/tags/*:refs/tags/*', 'HEAD']);
    } catch (err) {
      throw new BackupError('bundle_invalid', `${BUNDLE_FILE} could not be unpacked: ${(err as Error).message}`);
    }
    if ('ref' in manifest.head) await rgit(['symbolic-ref', 'HEAD', manifest.head.ref]);
    else await rgit(['update-ref', '--no-deref', 'HEAD', headSha]);
    // A brand-new repo with an empty index: populate the index and working tree from HEAD.
    await rgit(['read-tree', '-u', '--reset', 'HEAD']);
  } catch (err) {
    try {
      await cleanup();
    } catch (cleanupErr) {
      if (err instanceof Error && err.cause === undefined) err.cause = cleanupErr;
    }
    throw err;
  }
  const restoreMs = performance.now() - t;

  // 3. Prove the restore. From here on any problem keeps the target for inspection.
  t = performance.now();
  const problems: string[] = [];
  const report: ImportReport = {
    ok: false,
    target,
    problems,
    refs_matched: 0,
    head: 'ref' in manifest.head ? manifest.head.ref : `detached ${manifest.head.detached}`,
    counts: {},
    staging: { expected: manifest.staging_count, found: 0 },
    tracked_files: { expected: manifest.tracked_files, found: 0 },
    index: { entities: 0, errors: 0, staging_rows: 0, staging_skipped: 0 },
    blobs: {
      written: 0,
      already_present: 0,
      total: manifest.blobs.length,
      mode: manifest.blobs_mode ?? 'unknown',
      skipped: 0,
      not_in_export: manifest.blobs_mode === 'data-only' ? (manifest.blobs_referenced ?? 0) : 0,
    },
    fsck: 'not_run',
    remotes_to_readd: manifest.remotes,
    timings_ms: { verify: Math.round(verifyMs), restore: Math.round(restoreMs), prove: 0, blobs: 0, total: 0 },
  };
  const fail = (): never => {
    report.target_kept = true;
    report.timings_ms.prove = Math.round(performance.now() - t);
    report.timings_ms.total = Math.round(performance.now() - t0);
    throw new RestoreVerificationError(problems, report);
  };
  try {
    const restored = await localRefs(target);
    for (const [name, sha] of Object.entries(manifest.refs)) {
      if (restored[name] === sha) report.refs_matched += 1;
      else problems.push(`${name}: expected ${sha}, got ${restored[name] ?? 'missing'}`);
    }
    for (const name of Object.keys(restored)) if (!(name in manifest.refs)) problems.push(`unexpected ref ${name}`);
    const restoredHead = await git(target, ['rev-parse', 'HEAD']);
    if (restoredHead !== headSha) problems.push(`HEAD: expected ${headSha}, got ${restoredHead}`);

    // Story 28.2: the restore is verified with a scratch index in the restored repo's own
    // state folder, never in ANCESTRY_STATE_DIR (that may be a live server's).
    const restoreState = stateDir(target, {});
    await mkdir(restoreState, { recursive: true });
    await writeFile(path.join(restoreState, '.gitignore'), STATE_DIR_GITIGNORE);

    const found = await countAtRev(target, 'HEAD');
    for (const type of new Set([...Object.keys(manifest.entity_counts), ...Object.keys(found.entity_counts)])) {
      const expected = manifest.entity_counts[type] ?? 0;
      const got = found.entity_counts[type] ?? 0;
      report.counts[type] = { expected, found: got };
      if (expected !== got) problems.push(`${type}: ${got} files, expected ${expected}`);
    }
    report.staging.found = found.staging_count;
    report.tracked_files.found = found.tracked_files;
    if (found.staging_count !== manifest.staging_count) problems.push(`staging: ${found.staging_count} files, expected ${manifest.staging_count}`);
    if (found.tracked_files !== manifest.tracked_files) problems.push(`tracked files: ${found.tracked_files}, expected ${manifest.tracked_files}`);

    say('building the index…');
    const index = await IndexDatabase.open(path.join(restoreState, 'index.db'));
    try {
      const built = await rebuildIndex(index, target);
      const staging = await rebuildStaging(index, target);
      // Story 26.9: staging_rows counts open AND decided proposals (decided
      // ones are recovered from history); it is not compared with
      // staging_count (files at HEAD = open proposals). A staging deletion
      // in history that recorded no decision is shown, not a failure.
      const warnings = [
        ...built.warnings,
        ...(staging.historySkipped ?? []).map((s) => ({ file: s.path, warning: `staging history: ${s.message}` })),
        ...(staging.historyWarnings ?? []).map((s) => ({ file: s.path, warning: `staging history: ${s.message}` })),
      ];
      report.index = {
        entities: built.indexed,
        errors: built.errors.length,
        staging_rows: staging.count,
        staging_skipped: staging.skipped.length,
        // Story 26.6 review: duplicates / misplaced files — shown, not a failure.
        ...(warnings.length > 0 ? { warnings } : {}),
      };
      const expectedEntities = Object.values(manifest.entity_counts).reduce((s, n) => s + n, 0);
      if (built.errors.length > 0) {
        problems.push(`index: ${built.errors.length} file(s) failed to index, e.g. ${built.errors.slice(0, 3).map((e) => path.basename(e.file)).join(', ')}`);
      }
      if (built.indexed !== expectedEntities) problems.push(`index: ${built.indexed} entities indexed, expected ${expectedEntities}`);
      if (staging.skipped.length > 0) {
        problems.push(`staging: ${staging.skipped.length} file(s) could not be loaded, e.g. ${staging.skipped.slice(0, 3).map((s) => path.basename(s.path)).join(', ')}`);
      }
    } finally {
      index.close();
    }

    say('checking repository connectivity…');
    try {
      await git(target, ['fsck', '--connectivity-only', '--no-progress']);
      report.fsck = 'ok';
    } catch (err) {
      report.fsck = 'failed';
      problems.push(`git fsck failed: ${(err as Error).message.split('\n').slice(0, 4).join(' ')}`);
    }
  } catch (err) {
    problems.push(`verification step failed: ${(err as Error).message}`);
  }
  if (problems.length > 0) fail();
  report.timings_ms.prove = Math.round(performance.now() - t);

  // 4. Blobs, only after the restore is proven; each verified while it streams.
  t = performance.now();
  if (opts.skipBlobs) {
    report.blobs.skipped = manifest.blobs.length;
  } else if (opts.blobSink && manifest.blobs.length > 0) {
    say(`writing ${manifest.blobs.length} blobs to the blob store…`);
    for (const b of manifest.blobs) {
      try {
        if (await opts.blobSink.has(b.sha256)) {
          report.blobs.already_present += 1;
          continue;
        }
        const src = createReadStream(path.join(exportDir, exportBlobPath(b.sha256)));
        const checked = verifyingStream(b.sha256, b.size);
        src.on('error', (e) => checked.destroy(e));
        src.pipe(checked);
        try {
          await opts.blobSink.write(b.sha256, b.size, checked);
        } finally {
          src.destroy();
          checked.destroy();
        }
        report.blobs.written += 1;
      } catch (err) {
        problems.push(
          `blob ${b.sha256} could not be written (${report.blobs.written} written, ${report.blobs.already_present} already present before it): ${(err as Error).message}`,
        );
        report.timings_ms.blobs = Math.round(performance.now() - t);
        fail();
      }
    }
  }
  report.timings_ms.blobs = Math.round(performance.now() - t);

  if (report.blobs.not_in_export > 0) {
    say(`note: a data-only export — ${report.blobs.not_in_export} file(s) the records need are not in it; they must already be in this system's blob store`);
  }
  await unlink(path.join(target, IMPORT_MARKER));
  report.ok = true;
  report.timings_ms.total = Math.round(performance.now() - t0);
  return report;
}
