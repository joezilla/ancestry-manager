import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pipeline } from 'node:stream/promises';
import { BlobIntegrityError } from '../blobs/errors.js';
import { git } from '../git/exec.js';
import { sha256File, verifyingStream, type BlobSource } from './blob-io.js';
import {
  BLOBS_DIR,
  BUNDLE_FILE,
  BackupError,
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  MANIFEST_FILE,
  exportBlobPath,
  type ExportManifest,
} from './manifest.js';
import {
  assertFreeSpace,
  blobRefsAtRev,
  bundleHeads,
  countAtRev,
  dirtyPaths,
  ioError,
  isInside,
  isSymlink,
  objectStoreBytes,
  realpathDeep,
} from './repo-facts.js';

/**
 * Story 26.8 — full export of a data repo: a git bundle of every local
 * branch and tag (plus HEAD), the blob-store blobs, and a manifest with
 * checksums and entity counts.
 *
 * Story 26.7 T10a — two modes:
 * - with a `blobSource` (**full**): every blob the source lists is copied and
 *   verified, and every blob an attachment record at HEAD needs must be among
 *   them (else `blobs_incomplete`), so the export restores into an empty blob
 *   store on a new system;
 * - without one (**data-only**): git only; the manifest records how many blobs
 *   the records need (`blobs_referenced`) so an import can say what is missing.
 *
 * Reads committed git state only, so it is safe while the server runs and
 * never changes the repo. Writes into an exclusively created
 * `<outDir>.partial`, fsyncs everything, and renames it once the manifest
 * (written last) is in place. An error removes the partial folder; a killed
 * process leaves it, and the next export refuses until it is removed.
 */

export interface ExportOptions {
  repoRoot: string;
  outDir: string;
  /** Export even with uncommitted changes (they are not included). */
  allowDirty?: boolean;
  /** Given: a full export (every listed blob is copied). Omitted: data-only. */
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
  // Story 28.4: the Docker image records its build version (git describe) here.
  const fromImage = process.env.ANCESTRY_APP_VERSION?.trim();
  if (fromImage) return fromImage;
  try {
    const require = createRequire(import.meta.url);
    return (require('../../package.json') as { version: string }).version;
  } catch {
    return 'unknown';
  }
}

/** 'missing' | 'empty' | 'non-empty' (a non-directory counts as non-empty). */
async function dirState(p: string): Promise<'missing' | 'empty' | 'non-empty'> {
  let s;
  try {
    s = await stat(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw ioError(`cannot inspect ${p}`, err);
  }
  if (!s.isDirectory()) return 'non-empty';
  return (await readdir(p)).length === 0 ? 'empty' : 'non-empty';
}

/** fsync a file or folder (folders: best effort — not every platform allows it). */
async function fsyncPath(p: string, isDir = false): Promise<void> {
  try {
    const fh = await open(p, 'r');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch (err) {
    if (!isDir) throw err;
  }
}

/** Check the repo is a usable, non-bare work tree given by its top level; returns its real path. */
async function resolveRepo(repoRoot: string): Promise<string> {
  const repo = await realpathDeep(repoRoot);
  try {
    await git(repo, ['rev-parse', '--git-dir']);
  } catch (err) {
    throw new BackupError('not_a_repo', `${repo} is not a usable git repository: ${(err as Error).message.split('\n').slice(-1)[0]}`);
  }
  if ((await git(repo, ['rev-parse', '--is-bare-repository'])) === 'true') {
    throw new BackupError('usage', `${repo} is a bare repository; export the data repo's working copy`);
  }
  const top = await realpathDeep(await git(repo, ['rev-parse', '--show-toplevel']));
  if (!isInside(top, repo) || !isInside(repo, top)) {
    throw new BackupError('usage', `${repo} is inside the repository ${top}; give the repository's top-level folder`);
  }
  try {
    await git(repo, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  } catch {
    const anyBranch = await git(repo, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/heads']);
    throw new BackupError(
      'no_commits',
      anyBranch
        ? `HEAD of ${repo} points at a branch with no commits; check out an existing branch first`
        : `${repo} has no commits; nothing to export`,
    );
  }
  if ((await git(repo, ['rev-parse', '--is-shallow-repository'])) === 'true') {
    throw new BackupError('shallow', `${repo} is a shallow clone; its bundle would be incomplete`);
  }
  return repo;
}

export async function exportArchive(opts: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  const say = opts.onProgress ?? (() => undefined);
  const repo = await resolveRepo(opts.repoRoot);
  const outDir = await realpathDeep(opts.outDir);
  const partial = `${outDir}.partial`;

  // Inside the repo, the export would make the tree dirty (and could be committed).
  if (isInside(outDir, repo) || isInside(partial, repo)) {
    throw new BackupError('usage', 'the export folder must be outside the data repo');
  }
  if (await isSymlink(path.resolve(opts.outDir))) {
    throw new BackupError('usage', `${opts.outDir} is a symbolic link; give a real folder`);
  }
  const outState = await dirState(outDir);
  if (outState === 'non-empty') throw new BackupError('out_exists', `${outDir} already exists and is not empty`);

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

  // Blobs: sorted, duplicates merged (same hash and size), conflicting sizes refused.
  const bySha = new Map<string, number>();
  if (opts.blobSource) {
    for await (const b of opts.blobSource.list()) {
      const seen = bySha.get(b.sha256);
      if (seen !== undefined && seen !== b.size) {
        throw new BackupError('checksum', `blob ${b.sha256} is listed twice with different sizes (${seen}, ${b.size})`);
      }
      bySha.set(b.sha256, b.size);
    }
  }
  const blobs = [...bySha].map(([sha256, size]) => ({ sha256, size })).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  const blobBytes = blobs.reduce((s, b) => s + b.size, 0);
  await assertFreeSpace(path.dirname(outDir), Math.ceil(SPACE_FACTOR * ((await objectStoreBytes(repo)) + blobBytes)));

  // Claim the partial folder exclusively: a second export to the same place fails here
  // instead of sharing (and later deleting) this one's files.
  await mkdir(path.dirname(partial), { recursive: true });
  try {
    await mkdir(partial);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new BackupError('out_exists', `${partial} exists (another export running, or one was interrupted); remove it if no export is running`);
    }
    throw ioError(`cannot create ${partial}`, err);
  }
  await mkdir(path.join(partial, BLOBS_DIR));

  // Once the export is complete, a failure to publish it must not delete it.
  let complete = false;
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
    let headRef = '';
    try {
      headRef = await git(repo, ['symbolic-ref', '-q', 'HEAD']);
    } catch {
      headRef = '';
    }
    // The bundle's own refs are authoritative (the branch may move after `bundle create`).
    const branchSha = headRef ? heads.refs[headRef] : undefined;
    const head: ExportManifest['head'] = headRef && branchSha !== undefined ? { ref: headRef, sha: branchSha } : { detached: heads.head };
    const headSha = 'ref' in head ? head.sha : head.detached;
    const objectFormat = (await git(repo, ['rev-parse', '--show-object-format'])) === 'sha256' ? 'sha256' : 'sha1';

    // What the records at the bundle's HEAD need; a full export must hold all of it.
    const referenced = await blobRefsAtRev(repo, headSha);
    if (opts.blobSource) {
      const missing = referenced.filter((r) => bySha.get(r.sha256) !== r.size);
      if (missing.length > 0) {
        const shown = missing.slice(0, 5).map((m) => `  ${m.sha256} (${m.size} bytes)`).join('\n');
        throw new BackupError(
          'blobs_incomplete',
          `${missing.length} of the ${referenced.length} blob(s) the attachment records need are not in the blob store (or have another size); ` +
            `the export would be incomplete. Check with blobs:audit, or re-run if the app uploaded files meanwhile:\n${shown}`,
        );
      }
    }

    // 2. Blobs, verified while copying (the stream fails before it ends on a mismatch).
    t = performance.now();
    if (opts.blobSource && blobs.length > 0) {
      say(`copying ${blobs.length} blobs (${(blobBytes / 1e9).toFixed(2)} GB), each checked against its sha256…`);
      let done = 0;
      for (const b of blobs) {
        const dest = path.join(partial, exportBlobPath(b.sha256));
        await mkdir(path.dirname(dest), { recursive: true });
        try {
          await pipeline(await opts.blobSource.open(b.sha256), verifyingStream(b.sha256, b.size), createWriteStream(dest, { flags: 'wx' }));
        } catch (err) {
          if (err instanceof BlobIntegrityError) throw new BackupError('checksum', err.message);
          throw err;
        }
        await fsyncPath(dest);
        done += 1;
        if (done % 100 === 0 && done < blobs.length) say(`  ${done} of ${blobs.length} blobs copied`);
      }
    }
    const blobsMs = performance.now() - t;

    // 3. Checksums and counts (at the bundle's HEAD).
    say('computing checksums…');
    t = performance.now();
    await fsyncPath(bundlePath);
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
      object_format: objectFormat,
      head,
      refs: heads.refs,
      bundle: { file: BUNDLE_FILE, sha256: bundleSum.sha256, size: bundleSum.size },
      blobs,
      blobs_mode: opts.blobSource ? 'full' : 'data-only',
      blobs_referenced: referenced.length,
      ...counts,
      remotes,
      ...(dirty.length > 0 ? { dirty_at_export: { count: dirty.length } } : {}),
    };
    // 4. Manifest last, everything on disk, then publish the folder.
    const manifestPath = path.join(partial, MANIFEST_FILE);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    await fsyncPath(manifestPath);
    await fsyncPath(path.join(partial, BLOBS_DIR), true);
    await fsyncPath(partial, true);
    complete = true;
    try {
      if (outState === 'empty') await rmdir(outDir); // an empty folder the caller made
      await rename(partial, outDir);
    } catch (err) {
      throw ioError(`the export is complete in ${partial} but could not be moved to ${outDir}`, err);
    }
    await fsyncPath(path.dirname(outDir), true);
    return {
      outDir,
      manifest,
      timings_ms: { bundle: Math.round(bundleMs), blobs: Math.round(blobsMs), checksums: Math.round(checksumsMs), total: Math.round(performance.now() - t0) },
    };
  } catch (err) {
    // This run created the partial folder, so it is ours to remove. A failing
    // cleanup must not hide the original error.
    try {
      if (!complete) await rm(partial, { recursive: true, force: true });
    } catch (cleanupErr) {
      if (err instanceof Error && err.cause === undefined) err.cause = cleanupErr;
    }
    throw err;
  }
}
