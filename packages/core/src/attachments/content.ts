import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BlobIntegrityError } from '../blobs/errors.js';
import { isSha256 } from '../blobs/keys.js';
import { verifyingStream } from '../blobs/streams.js';
import type { BlobRef, BlobStore } from '../blobs/types.js';
import { stateDir } from '../config/paths.js';

/**
 * Story 26.4 — the ONLY way to reach an Attachment's binary bytes (spec §4,
 * ADR-P1 c, e). Nothing else may build a path from `local_path` or read the
 * blob store for an attachment directly (a guard test enforces this).
 *
 * - schema_version 1, or `storage: 'git'`: the file at `local_path` in the
 *   data repo (containment- and symlink-checked).
 * - `storage: 'blob'`: the blob store, at the key derived from `sha256`.
 */

export type AttachmentLocation = { kind: 'git'; relPath: string } | { kind: 'blob'; ref: BlobRef };

export interface AttachmentContentContext {
  dataRepoRoot: string;
  blobStore?: BlobStore | undefined;
}

export type AttachmentContentErrorCode =
  /** The record is inconsistent (no local_path for git, no sha256/size for blob, unknown storage). */
  | 'invalid_record'
  /** A blob record, but no blob store is configured. */
  | 'no_store'
  /** git: no file at local_path. */
  | 'not_found'
  /** git: local_path escapes `attachments/` (traversal, symlink). */
  | 'unsafe_path'
  /** Larger than the caller's limit. */
  | 'too_large';

export class AttachmentContentError extends Error {
  constructor(
    readonly code: AttachmentContentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AttachmentContentError';
  }
}

const ATTACHMENTS_PREFIX = 'attachments/';
const TMP_DIR = 'tmp';
/** Story 26.4 — where blob uploads are spooled before they go to the store (inside the gitignored state folder). */
export const UPLOAD_TMP_DIR = 'upload-tmp';

/** Story 28.2 — the upload spool folder (in the state folder). */
export function uploadTmpDir(dataRepoRoot: string): string {
  return path.join(stateDir(dataRepoRoot), UPLOAD_TMP_DIR);
}

/**
 * Story 26.4 — remove temp files a crash left in the state folder's `tmp/`
 * (accessor copies) and `upload-tmp/` (upload spools), older than `maxAgeMs`.
 * Best effort; never throws.
 */
export async function sweepAttachmentTemp(dataRepoRoot: string, maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const rel of [TMP_DIR, UPLOAD_TMP_DIR]) {
    const dir = path.join(stateDir(dataRepoRoot), rel);
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const p = path.join(dir, name);
      const s = await stat(p).catch(() => null);
      if (s && s.mtimeMs <= cutoff) {
        await rm(p, { recursive: true, force: true }).catch(() => undefined);
        removed += 1;
      }
    }
  }
  return removed;
}

/** Where a record's binary lives. Throws AttachmentContentError('invalid_record') on an inconsistent record. */
export function attachmentContent(fm: Record<string, unknown>): AttachmentLocation {
  const storage = fm['storage'];
  const id = typeof fm['id'] === 'string' ? fm['id'] : 'attachment';
  if (storage === 'blob') {
    const sha256 = fm['sha256'];
    const size = fm['size_bytes'];
    if (typeof sha256 !== 'string' || !isSha256(sha256) || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new AttachmentContentError('invalid_record', `${id}: a blob record needs a valid sha256 and size_bytes`);
    }
    return { kind: 'blob', ref: { sha256, size } };
  }
  if (storage === undefined || storage === 'git') {
    const relPath = fm['local_path'];
    if (typeof relPath !== 'string' || relPath.length === 0) {
      throw new AttachmentContentError('invalid_record', `${id}: the record has no local_path`);
    }
    return { kind: 'git', relPath };
  }
  throw new AttachmentContentError('invalid_record', `${id}: unknown storage ${JSON.stringify(storage)}`);
}

/**
 * The real absolute path of a git attachment, checked to stay inside
 * `<repo>/attachments/` (no NUL, backslash or `..`; lexical and realpath
 * containment, so a planted symlink can't escape) and to be a regular file.
 */
export async function resolveGitAttachmentPath(dataRepoRoot: string, relPath: string): Promise<string> {
  if (relPath.includes('\0') || relPath.includes('\\') || relPath.split('/').some((s) => s === '..') || !relPath.startsWith(ATTACHMENTS_PREFIX)) {
    throw new AttachmentContentError('unsafe_path', `attachment path ${JSON.stringify(relPath.slice(0, 80))} is not a safe path under attachments/`);
  }
  const root = path.resolve(dataRepoRoot, 'attachments');
  const candidate = path.resolve(dataRepoRoot, relPath);
  if (!candidate.startsWith(root + path.sep)) throw new AttachmentContentError('unsafe_path', `attachment path escapes attachments/`);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new AttachmentContentError('not_found', `no file at ${relPath}`);
    throw err;
  }
  const realRoot = await realpath(root).catch(() => root);
  if (!real.startsWith(realRoot + path.sep)) throw new AttachmentContentError('unsafe_path', `attachment file escapes attachments/ through a symlink`);
  const s = await stat(real);
  if (!s.isFile()) throw new AttachmentContentError('not_found', `${relPath} is not a regular file`);
  return real;
}

function storeFor(ctx: AttachmentContentContext, fm: Record<string, unknown>): BlobStore {
  if (!ctx.blobStore) {
    throw new AttachmentContentError('no_store', `${typeof fm['id'] === 'string' ? fm['id'] : 'this attachment'} is in the blob store, but no blob store is configured`);
  }
  return ctx.blobStore;
}

/**
 * Open a record's binary (or a byte range, `end` inclusive).
 * Blob errors (BlobNotFoundError, BlobUnavailableError) propagate as they are.
 */
export async function openAttachment(ctx: AttachmentContentContext, fm: Record<string, unknown>, range?: { start: number; end?: number }): Promise<Readable> {
  const loc = attachmentContent(fm);
  if (loc.kind === 'blob') return storeFor(ctx, fm).get(loc.ref.sha256, range);
  const abs = await resolveGitAttachmentPath(ctx.dataRepoRoot, loc.relPath);
  return createReadStream(abs, range ? { start: range.start, ...(range.end !== undefined ? { end: range.end } : {}) } : {});
}

/**
 * The whole binary in memory, refused before reading when it is larger than
 * `maxBytes`. Blob bytes are verified (size and sha256): a damaged blob throws
 * BlobIntegrityError instead of reaching text extraction or thumbnails.
 */
export async function readAttachmentBuffer(ctx: AttachmentContentContext, fm: Record<string, unknown>, opts: { maxBytes: number }): Promise<Buffer> {
  const loc = attachmentContent(fm);
  let size: number;
  let source: Readable;
  if (loc.kind === 'blob') {
    size = loc.ref.size;
    if (size > opts.maxBytes) throw new AttachmentContentError('too_large', `attachment is ${size} bytes, over the ${opts.maxBytes}-byte limit`);
    source = await storeFor(ctx, fm).get(loc.ref.sha256);
  } else {
    const abs = await resolveGitAttachmentPath(ctx.dataRepoRoot, loc.relPath);
    size = (await stat(abs)).size;
    if (size > opts.maxBytes) throw new AttachmentContentError('too_large', `attachment is ${size} bytes, over the ${opts.maxBytes}-byte limit`);
    source = createReadStream(abs);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  const hash = loc.kind === 'blob' ? createHash('sha256') : undefined;
  try {
    for await (const c of source) {
      const buf = c as Buffer;
      total += buf.length;
      if (total > opts.maxBytes) throw new AttachmentContentError('too_large', `attachment grew past the ${opts.maxBytes}-byte limit while reading`);
      hash?.update(buf);
      chunks.push(buf);
    }
  } finally {
    source.destroy();
  }
  if (loc.kind === 'blob' && hash) {
    const actual = hash.digest('hex');
    if (total !== loc.ref.size || actual !== loc.ref.sha256) {
      throw new BlobIntegrityError(`blob ${loc.ref.sha256}: read back ${total} bytes hashing to ${actual}`);
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Run `fn` with a local file path for the binary, for tools that need one
 * (ffprobe, exifr). git: the real file. blob: a verified temporary copy under
 * `<repo>/.ancestry-manager-state/tmp/`, removed afterwards even when `fn` throws.
 */
export async function withAttachmentFile<T>(ctx: AttachmentContentContext, fm: Record<string, unknown>, fn: (filePath: string) => Promise<T>): Promise<T> {
  const loc = attachmentContent(fm);
  if (loc.kind === 'git') return fn(await resolveGitAttachmentPath(ctx.dataRepoRoot, loc.relPath));
  const store = storeFor(ctx, fm);
  const dir = path.join(stateDir(ctx.dataRepoRoot), TMP_DIR, `att-${randomBytes(6).toString('hex')}`);
  await mkdir(dir, { recursive: true });
  try {
    // Keep the extension so tools that look at it (ffprobe format guessing) behave as with the git file.
    const original = typeof fm['original_filename'] === 'string' ? fm['original_filename'] : '';
    const ext = /^\.[A-Za-z0-9]{1,10}$/.test(path.extname(original)) ? path.extname(original).toLowerCase() : '';
    const file = path.join(dir, `content${ext}`);
    await pipeline(await store.get(loc.ref.sha256), verifyingStream(loc.ref.sha256, loc.ref.size), createWriteStream(file, { flags: 'wx' }));
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Story 26.5 — where a tool can read an attachment's bytes without a copy. */
export type AttachmentSource = { kind: 'path'; path: string } | { kind: 'url'; url: string };

/**
 * Story 26.5 — run `fn` with a way to read the binary that avoids copying it
 * (deferred 26.4: ffprobe copied whole videos):
 * - git: the repo file;
 * - blob: a complete local copy if the store has one (`localPath`: the local
 *   driver's file, the cached store's outbox or cache copy); else a short-lived
 *   signed URL (S3) the tool reads with Range; else, as a last resort, the
 *   verified temporary copy of `withAttachmentFile`.
 * The URL is a bearer link: never log it.
 */
export async function withAttachmentSource<T>(
  ctx: AttachmentContentContext,
  fm: Record<string, unknown>,
  fn: (source: AttachmentSource) => Promise<T>,
  opts: { signedUrlSeconds?: number } = {},
): Promise<T> {
  const loc = attachmentContent(fm);
  if (loc.kind === 'git') return fn({ kind: 'path', path: await resolveGitAttachmentPath(ctx.dataRepoRoot, loc.relPath) });
  const store = storeFor(ctx, fm);
  const local = await store.localPath?.(loc.ref.sha256);
  if (local) {
    try {
      return await fn({ kind: 'path', path: local });
    } catch (err) {
      // Review fix: a cache or outbox copy can disappear while the tool reads it
      // (evicted, or promoted after upload). Then use a private verified copy.
      if (!(await exists(local))) return withAttachmentFile(ctx, fm, (p) => fn({ kind: 'path', path: p }));
      throw err;
    }
  }
  // At least two minutes: a probe must not outlive its link.
  const expiresSeconds = Math.max(120, opts.signedUrlSeconds ?? 900);
  const url = await store
    .signedUrl(loc.ref.sha256, { expiresSeconds, contentType: 'application/octet-stream', disposition: 'attachment' })
    .catch(() => null);
  if (url) return fn({ kind: 'url', url });
  return withAttachmentFile(ctx, fm, (p) => fn({ kind: 'path', path: p }));
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}
