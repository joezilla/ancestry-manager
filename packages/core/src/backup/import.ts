import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { git } from '../git/exec.js';
import { IndexDatabase, indexDatabasePath } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { rebuild as rebuildStaging } from '../staging/rebuild.js';
import { sha256File, type BlobSink } from './blob-io.js';
import { BUNDLE_FILE, BackupError, MANIFEST_FILE, blobKey, parseManifest, type ExportManifest } from './manifest.js';
import { countAtRev, localRefs } from './repo-facts.js';

/**
 * Story 26.8 — restore a full export into a fresh folder and prove it:
 * every checksum is verified before anything is written; the restored repo
 * has exactly the exported refs; entity counts, a full index build and
 * `git fsck` confirm the content.
 */

export interface ImportOptions {
  exportDir: string;
  targetDir: string;
  blobSink?: BlobSink;
  onProgress?: (message: string) => void;
}

export interface ImportReport {
  target: string;
  refs_matched: number;
  head: string;
  counts: Record<string, { expected: number; found: number }>;
  staging: { expected: number; found: number };
  tracked_files: { expected: number; found: number };
  index: { entities: number; errors: number; staging_rows: number; staging_skipped: number };
  blobs: { written: number; already_present: number };
  fsck: 'ok';
  remotes_to_readd: string[];
  timings_ms: { verify: number; restore: number; blobs: number; index: number; total: number };
}

/** Thrown when the restored content does not match the manifest; the target is kept for inspection. */
export class RestoreVerificationError extends BackupError {
  constructor(
    readonly problems: string[],
    readonly report: Partial<ImportReport>,
  ) {
    super('verification_failed', `restore verification failed (target kept for inspection):\n  ${problems.join('\n  ')}`);
  }
}

/** Same content the server's settings code writes: the state folder is never committed. */
const STATE_GITIGNORE = '# Derived index and local app settings: never committed (SPEC.md §2).\n*\n';

async function dirState(p: string): Promise<'missing' | 'empty' | 'non-empty'> {
  try {
    const s = await stat(p);
    if (!s.isDirectory()) return 'non-empty';
    return (await readdir(p)).length === 0 ? 'empty' : 'non-empty';
  } catch {
    return 'missing';
  }
}

/** Verify the whole export without touching the target. Returns the manifest. */
export async function verifyExport(exportDir: string): Promise<ExportManifest> {
  let raw: string;
  try {
    raw = await readFile(path.join(exportDir, MANIFEST_FILE), 'utf8');
  } catch {
    throw new BackupError('bad_manifest', `${exportDir} has no ${MANIFEST_FILE} (not an export, or an unfinished one)`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BackupError('bad_manifest', `${MANIFEST_FILE} is not valid JSON`);
  }
  const manifest = parseManifest(parsed);

  const bundlePath = path.join(exportDir, BUNDLE_FILE);
  let bundleSum: { sha256: string; size: number };
  try {
    bundleSum = await sha256File(bundlePath);
  } catch {
    throw new BackupError('checksum', `${BUNDLE_FILE} is missing`);
  }
  if (bundleSum.size !== manifest.bundle.size || bundleSum.sha256 !== manifest.bundle.sha256) {
    throw new BackupError('checksum', `${BUNDLE_FILE} does not match the manifest (corrupted or replaced)`);
  }
  // `git bundle verify` needs a repository; use a throwaway empty one.
  const scratch = await mkdtemp(path.join(tmpdir(), 'ancestry-verify-'));
  try {
    await git(scratch, ['init', '-q', '--bare']);
    await git(scratch, ['bundle', 'verify', '-q', bundlePath]);
  } catch (err) {
    throw new BackupError('bundle_invalid', `${BUNDLE_FILE} failed git bundle verify: ${(err as Error).message}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  for (const b of manifest.blobs) {
    let got: { sha256: string; size: number };
    try {
      got = await sha256File(path.join(exportDir, blobKey(b.sha256)));
    } catch {
      throw new BackupError('checksum', `blob ${b.sha256} is missing from the export`);
    }
    if (got.sha256 !== b.sha256 || got.size !== b.size) {
      throw new BackupError('checksum', `blob ${b.sha256} does not match its checksum`);
    }
  }
  return manifest;
}

export async function importArchive(opts: ImportOptions): Promise<ImportReport> {
  const t0 = performance.now();
  const say = opts.onProgress ?? (() => undefined);
  const exportDir = path.resolve(opts.exportDir);
  const target = path.resolve(opts.targetDir);

  // Everything is checked before the target is created.
  say('verifying the export…');
  const manifest = await verifyExport(exportDir);
  const before = await dirState(target);
  if (before === 'non-empty') throw new BackupError('target_not_empty', `${target} exists and is not empty`);
  if (manifest.blobs.length > 0 && !opts.blobSink) {
    throw new BackupError(
      'no_blob_sink',
      `the export holds ${manifest.blobs.length} blob(s) but no blob store is configured to receive them`,
    );
  }
  const verifyMs = performance.now() - t0;

  const cleanup = async (): Promise<void> => {
    if (before === 'missing') await rm(target, { recursive: true, force: true });
    else for (const e of await readdir(target).catch(() => [])) await rm(path.join(target, e), { recursive: true, force: true });
  };

  let t = performance.now();
  const bundlePath = path.join(exportDir, BUNDLE_FILE);
  const headSha = 'ref' in manifest.head ? manifest.head.sha : manifest.head.detached;
  let blobsWritten = 0;
  let blobsPresent = 0;
  let restoreMs = 0;
  let blobsMs = 0;
  try {
    say('restoring the repository…');
    await mkdir(target, { recursive: true });
    await git(target, ['init', '-q']);
    // Park HEAD on a name no exported branch uses, so the fetch can write every branch.
    await git(target, ['symbolic-ref', 'HEAD', 'refs/heads/__ancestry_restore__']);
    // `git bundle verify` checks only the header and prerequisites; the pack
    // itself is checked here (index-pack verifies every object). A broken
    // pack is reported as an invalid bundle, and the target is removed.
    try {
      await git(target, ['fetch', '-q', '--no-tags', bundlePath, 'refs/heads/*:refs/heads/*', 'refs/tags/*:refs/tags/*']);
    } catch (err) {
      throw new BackupError('bundle_invalid', `${BUNDLE_FILE} could not be unpacked: ${(err as Error).message.split('\n').slice(-2).join(' ')}`);
    }
    if ('ref' in manifest.head) await git(target, ['symbolic-ref', 'HEAD', manifest.head.ref]);
    else await git(target, ['update-ref', '--no-deref', 'HEAD', headSha]);
    // A brand-new repo with an empty index: populate the index and working tree from HEAD.
    await git(target, ['read-tree', '-u', '--reset', 'HEAD']);

    const restored = await localRefs(target);
    const problems: string[] = [];
    for (const [name, sha] of Object.entries(manifest.refs)) {
      if (restored[name] !== sha) problems.push(`${name}: expected ${sha}, got ${restored[name] ?? 'missing'}`);
    }
    for (const name of Object.keys(restored)) if (!(name in manifest.refs)) problems.push(`unexpected ref ${name}`);
    if (problems.length > 0) throw new BackupError('refs_mismatch', `restored refs differ from the manifest:\n  ${problems.join('\n  ')}`);
    restoreMs = performance.now() - t;

    t = performance.now();
    if (opts.blobSink) {
      for (const b of manifest.blobs) {
        if (await opts.blobSink.has(b.sha256)) {
          blobsPresent += 1;
          continue;
        }
        await opts.blobSink.write(b.sha256, b.size, createReadStream(path.join(exportDir, blobKey(b.sha256))));
        blobsWritten += 1;
      }
    }
    blobsMs = performance.now() - t;
  } catch (err) {
    await cleanup();
    throw err;
  }

  // Prove the restore. From here on a mismatch keeps the target for inspection.
  const stateDir = path.dirname(indexDatabasePath(target));
  await mkdir(stateDir, { recursive: true });
  await writeFile(path.join(stateDir, '.gitignore'), STATE_GITIGNORE);

  const problems: string[] = [];
  const found = await countAtRev(target, 'HEAD');
  const counts: ImportReport['counts'] = {};
  for (const type of new Set([...Object.keys(manifest.entity_counts), ...Object.keys(found.entity_counts)])) {
    const expected = manifest.entity_counts[type] ?? 0;
    const got = found.entity_counts[type] ?? 0;
    counts[type] = { expected, found: got };
    if (expected !== got) problems.push(`${type}: ${got} files, expected ${expected}`);
  }
  if (found.staging_count !== manifest.staging_count) problems.push(`staging: ${found.staging_count} files, expected ${manifest.staging_count}`);
  if (found.tracked_files !== manifest.tracked_files) problems.push(`tracked files: ${found.tracked_files}, expected ${manifest.tracked_files}`);

  say('building the index…');
  t = performance.now();
  const index = await IndexDatabase.open(indexDatabasePath(target));
  let built: { indexed: number; errors: Array<{ file: string; error: string }> };
  let staging: { count: number; skipped: unknown[] };
  try {
    built = await rebuildIndex(index, target);
    staging = await rebuildStaging(index, target);
  } finally {
    index.close();
  }
  const indexMs = performance.now() - t;
  const expectedEntities = Object.values(manifest.entity_counts).reduce((s, n) => s + n, 0);
  if (built.errors.length > 0) {
    problems.push(`index: ${built.errors.length} file(s) failed to index, e.g. ${built.errors.slice(0, 3).map((e) => path.basename(e.file)).join(', ')}`);
  }
  if (built.indexed !== expectedEntities) problems.push(`index: ${built.indexed} entities indexed, expected ${expectedEntities}`);

  say('checking repository connectivity…');
  try {
    await git(target, ['fsck', '--connectivity-only', '--no-progress']);
  } catch (err) {
    problems.push(`git fsck failed: ${(err as Error).message.split('\n')[0]}`);
  }

  const report: ImportReport = {
    target,
    refs_matched: Object.keys(manifest.refs).length,
    head: 'ref' in manifest.head ? manifest.head.ref : `detached ${manifest.head.detached}`,
    counts,
    staging: { expected: manifest.staging_count, found: found.staging_count },
    tracked_files: { expected: manifest.tracked_files, found: found.tracked_files },
    index: { entities: built.indexed, errors: built.errors.length, staging_rows: staging.count, staging_skipped: staging.skipped.length },
    blobs: { written: blobsWritten, already_present: blobsPresent },
    fsck: 'ok',
    remotes_to_readd: manifest.remotes,
    timings_ms: {
      verify: Math.round(verifyMs),
      restore: Math.round(restoreMs),
      blobs: Math.round(blobsMs),
      index: Math.round(indexMs),
      total: Math.round(performance.now() - t0),
    },
  };
  if (problems.length > 0) throw new RestoreVerificationError(problems, report);
  return report;
}
