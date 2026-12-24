import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pipeline } from 'node:stream/promises';
import { git } from '../git/exec.js';
import { hashingStream, sha256File, type BlobSource } from './blob-io.js';
import {
  BLOBS_DIR,
  BUNDLE_FILE,
  BackupError,
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  MANIFEST_FILE,
  blobKey,
  type ExportManifest,
} from './manifest.js';
import { assertFreeSpace, bundleHeads, countAtRev, dirtyPaths, objectStoreBytes } from './repo-facts.js';

/**
 * Story 26.8 — full export of a data repo: a git bundle of every local
 * branch and tag, the blob-store blobs (none until Epic 26 moves binaries
 * out of git), and a manifest with checksums and entity counts.
 *
 * Reads committed git state only, so it is safe while the server runs and
 * never changes the repo. Writes to `<outDir>.partial` and renames when the
 * manifest (written last) is in place; a failure leaves nothing behind.
 */

export interface ExportOptions {
  repoRoot: string;
  outDir: string;
  /** Export even with uncommitted changes (they are not included). */
  allowDirty?: boolean;
  blobSource?: BlobSource;
  onProgress?: (message: string) => void;
  /** Test injection. */
  now?: () => Date;
}

export interface ExportResult {
  outDir: string;
  manifest: ExportManifest;
  timings_ms: { bundle: number; blobs: number; checksums: number; total: number };
}

const DIRTY_LIST_MAX = 20;
const SPACE_FACTOR = 1.1;

export function appVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    return (require('../../package.json') as { version: string }).version;
  } catch {
    return 'unknown';
  }
}

async function isNonEmptyDir(p: string): Promise<boolean | null> {
  try {
    const s = await stat(p);
    if (!s.isDirectory()) return true;
    return (await readdir(p)).length > 0;
  } catch {
    return null; // does not exist
  }
}

export async function exportArchive(opts: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  const say = opts.onProgress ?? (() => undefined);
  const repo = path.resolve(opts.repoRoot);
  const outDir = path.resolve(opts.outDir);
  const partial = `${outDir}.partial`;

  const outState = await isNonEmptyDir(outDir);
  if (outState === true) throw new BackupError('out_exists', `${outDir} already exists and is not empty`);
  if ((await isNonEmptyDir(partial)) !== null) {
    throw new BackupError('out_exists', `${partial} exists (left over from an interrupted export?); remove it first`);
  }
  // Inside the repo, the export would itself make the tree dirty (and be huge).
  const rel = path.relative(repo, outDir);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new BackupError('usage', 'the export folder must be outside the data repo');
  }

  // Preconditions.
  try {
    await git(repo, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  } catch {
    throw new BackupError('no_commits', `${repo} has no commits (or is not a git repository); nothing to export`);
  }
  if ((await git(repo, ['rev-parse', '--is-shallow-repository'])) === 'true') {
    throw new BackupError('shallow', `${repo} is a shallow clone; its bundle would be incomplete`);
  }
  const dirty = await dirtyPaths(repo);
  if (dirty.length > 0 && !opts.allowDirty) {
    const shown = dirty.slice(0, DIRTY_LIST_MAX).map((p) => `  ${p}`).join('\n');
    const more = dirty.length > DIRTY_LIST_MAX ? `\n  … and ${dirty.length - DIRTY_LIST_MAX} more` : '';
    throw new BackupError(
      'dirty',
      `${dirty.length} uncommitted change(s); commit them or wait for the running batch to finish, ` +
        `or pass allowDirty (they will not be exported):\n${shown}${more}`,
    );
  }
  const blobs: Array<{ sha256: string; size: number }> = [];
  if (opts.blobSource) for await (const b of opts.blobSource.list()) blobs.push({ sha256: b.sha256, size: b.size });
  blobs.sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  const blobBytes = blobs.reduce((s, b) => s + b.size, 0);
  await assertFreeSpace(path.dirname(outDir), Math.ceil(SPACE_FACTOR * ((await objectStoreBytes(repo)) + blobBytes)));

  await mkdir(path.join(partial, BLOBS_DIR), { recursive: true });
  try {
    // 1. The bundle: local branches, tags and HEAD (not remote-tracking refs, not stash).
    say('writing the git bundle…');
    let t = performance.now();
    const bundlePath = path.join(partial, BUNDLE_FILE);
    await git(repo, ['bundle', 'create', '-q', bundlePath, '--branches', '--tags', 'HEAD']);
    const bundleMs = performance.now() - t;

    // What the bundle actually holds (race-free against concurrent commits).
    const heads = await bundleHeads(repo, bundlePath);
    if (!heads.head) throw new BackupError('bundle_invalid', 'the bundle has no HEAD');
    let head: ExportManifest['head'];
    let headRef = '';
    try {
      headRef = await git(repo, ['symbolic-ref', '-q', 'HEAD']);
    } catch {
      headRef = '';
    }
    // The bundle's own ref is authoritative (the branch may move after `bundle create`).
    const branchSha = headRef ? heads.refs[headRef] : undefined;
    if (headRef && branchSha !== undefined) head = { ref: headRef, sha: branchSha };
    else head = { detached: heads.head };
    const headSha = 'ref' in head ? head.sha : head.detached;

    // 2. Blobs, verified while copying.
    t = performance.now();
    if (opts.blobSource && blobs.length > 0) {
      say(`copying ${blobs.length} blobs…`);
      for (const b of blobs) {
        const dest = path.join(partial, blobKey(b.sha256));
        await mkdir(path.dirname(dest), { recursive: true });
        const hasher = hashingStream();
        await pipeline(await opts.blobSource.open(b.sha256), hasher, createWriteStream(dest, { flags: 'wx' }));
        const got = hasher.result();
        if (got.sha256 !== b.sha256 || got.size !== b.size) {
          throw new BackupError('checksum', `blob ${b.sha256} read back as ${got.sha256} (${got.size} bytes, expected ${b.size})`);
        }
      }
    }
    const blobsMs = performance.now() - t;

    // 3. Checksums and counts.
    say('computing checksums…');
    t = performance.now();
    const bundleSum = await sha256File(bundlePath);
    const counts = await countAtRev(repo, headSha);
    const remotes = (await git(repo, ['remote'])).split('\n').filter((r) => r.length > 0);
    const gitVersion = (await git(repo, ['--version'])).replace(/^git version\s*/, '');
    const checksumsMs = performance.now() - t;

    const manifest: ExportManifest = {
      format: EXPORT_FORMAT,
      format_version: EXPORT_FORMAT_VERSION,
      created_at: (opts.now ?? (() => new Date()))().toISOString(),
      app_version: appVersion(),
      git_version: gitVersion,
      head,
      refs: heads.refs,
      bundle: { file: BUNDLE_FILE, sha256: bundleSum.sha256, size: bundleSum.size },
      blobs,
      ...counts,
      remotes,
      ...(dirty.length > 0 ? { dirty_at_export: { count: dirty.length } } : {}),
    };
    // 4. Manifest last, then publish the folder.
    await writeFile(path.join(partial, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    if (outState === false) await rmdir(outDir); // an empty folder the caller made
    await rename(partial, outDir);
    return {
      outDir,
      manifest,
      timings_ms: { bundle: Math.round(bundleMs), blobs: Math.round(blobsMs), checksums: Math.round(checksumsMs), total: Math.round(performance.now() - t0) },
    };
  } catch (err) {
    await rm(partial, { recursive: true, force: true });
    throw err;
  }
}
