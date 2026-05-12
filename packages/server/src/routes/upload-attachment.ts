import { mkdir, realpath, stat, unlink } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { newRequestId } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { problem, validationProblem, ERROR_TYPES } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { UPLOAD_ATTACHMENT_MAX_BYTES } from '../app.js';
import { readExifSafe, type ExifPayload } from './exif.js';

/**
 * Story 6.1 — Inbox attachment upload.
 *
 * `POST /api/upload_attachment`  (multipart/form-data; one `file` field)
 *
 * Writes a single uploaded file under `attachments/img/<stored-filename>` and
 * returns the relative path. The Source-stub markdown is created in a separate
 * follow-up call to `create_source` (Story 1.8 op) keyed by `image_local_path`.
 *
 * NOT a staged write: binary bytes live outside the canonical-markdown +
 * staging pipeline. Mirrors the existing `/api/attachment` GET path-prefix
 * convention from Story 3.1.
 *
 * Defense-in-depth (mirrors Story 3.1 P1/P2):
 *   - filename sanitized to a strict POSIX-safe allowlist before storage
 *   - reject NUL byte, backslash, and `..` segments in any user-provided text
 *   - resolved write path must remain inside `attachments/img/` (lexical
 *     containment); realpath check after `mkdir -p` rejects symlink escapes
 *   - content-type allow-list (image/* + pdf) — anything else → 415
 *   - file-size cap enforced by `@fastify/multipart` (config in app.ts);
 *     stream truncation surfaces as `FST_REQ_FILE_TOO_LARGE` → 413
 */

/** Allowed MIME types for inbox upload. Tighter than `attachment.ts`'s GET twin. */
const UPLOAD_MIME_ALLOWLIST: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/tiff',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/tiff': '.tiff',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/pdf': '.pdf',
};

const ATTACHMENTS_IMG_RELATIVE = 'attachments/img';
const SANITIZED_BASENAME_MAX = 80;
const ULID_PREFIX_LENGTH = 12;

/**
 * Reduce a user-supplied filename to a POSIX-safe form. Replace anything
 * outside `[A-Za-z0-9._-]` with `_`. Strip leading dots so the result can't
 * become a dotfile. Cap base length at 80 chars. Lowercase the extension and
 * fall back to the MIME-derived extension if the user-supplied one isn't on
 * the allowlist. The original filename is captured nowhere — recovery is via
 * the user's drop folder.
 */
export function sanitizeUploadFilename(rawName: string, contentType: string): string {
  const fallback = MIME_TO_EXTENSION[contentType] ?? '';
  // Trim, drop directory separators (defensive — multipart names shouldn't
  // contain them, but a hostile client could try).
  const name = rawName
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? '';

  const lastDot = name.lastIndexOf('.');
  const base = lastDot > 0 ? name.slice(0, lastDot) : name;
  const supplied = lastDot > 0 ? name.slice(lastDot).toLowerCase() : '';
  const ext = MIME_TO_EXTENSION[contentType] === supplied ? supplied : fallback;

  const safeBase = base
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_') // collapse runs of underscores from the replace
    .replace(/^[._-]+|[._-]+$/g, '') // trim leading/trailing punctuation
    .slice(0, SANITIZED_BASENAME_MAX);
  // Empty / all-punctuation base after sanitization — fall back to 'upload'.
  // Guarantees the assembled filename is never the bare extension and not a
  // string of meaningless separator characters.
  const finalBase = safeBase.length > 0 ? safeBase : 'upload';

  return `${finalBase}${ext}`;
}

export interface UploadAttachmentResult {
  image_local_path: string;
  bytes_written: number;
  content_type: string;
  /**
   * Convenience: the suggested request-id the client should pass into the
   * subsequent `create_source` call. The client may use its own.
   */
  suggested_create_source_request_id: string;
  /**
   * Story 6.2 — EXIF metadata extracted from the uploaded file's header.
   * Omitted when the file format doesn't carry EXIF or when no allow-listed
   * tags were found. Best-effort: parse errors never fail the upload.
   * Forwarded verbatim by the client into the subsequent `create_source`
   * call (which validates the same shape at its own boundary).
   */
  exif?: ExifPayload;
}

function unsupportedMediaTypeProblem(requestId: string, ct: string) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Unsupported media type',
    status: 415,
    detail: `upload_attachment: content type '${ct}' is not in the allow-list (${[...UPLOAD_MIME_ALLOWLIST].join(', ')})`,
    requestId,
  });
}

function payloadTooLargeProblem(requestId: string) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Payload too large',
    status: 413,
    detail: `upload_attachment: file exceeds ${UPLOAD_ATTACHMENT_MAX_BYTES} bytes`,
    requestId,
  });
}

export function registerUploadAttachmentRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/upload_attachment',
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      // `req.file()` is the @fastify/multipart accessor. Returns undefined
      // when the request isn't multipart — guarded below.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fileGetter = (request as any).file as undefined | ((opts?: unknown) => Promise<unknown>);
      if (typeof fileGetter !== 'function') {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: request body must be multipart/form-data',
          ),
        );
        return;
      }

      let part: unknown;
      try {
        part = await fileGetter.call(request);
      } catch (err) {
        const e = err as { code?: string; message?: string };
        if (e?.code === 'FST_REQ_FILE_TOO_LARGE') {
          sendProblem(reply, payloadTooLargeProblem(request.requestId));
          return;
        }
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            `upload_attachment: failed to read multipart payload (${e?.message ?? 'unknown error'})`,
          ),
        );
        return;
      }

      if (!part) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: no file field in multipart body (expected one `file` field)',
          ),
        );
        return;
      }

      const filePart = part as {
        filename?: string;
        mimetype?: string;
        file: NodeJS.ReadableStream & { truncated?: boolean; bytesRead?: number };
      };
      const rawFilename = typeof filePart.filename === 'string' ? filePart.filename : '';
      // Strip MIME parameters (charset, boundary, etc.) before allow-list
      // check. Browsers and some clients append `; charset=utf-8` or
      // `; name=foo` to image content-types — exact-match against the Set
      // would 415 a legitimate upload. P3 review patch.
      const rawMimetype = typeof filePart.mimetype === 'string' ? filePart.mimetype : '';
      const contentType = rawMimetype.split(';')[0]!.trim().toLowerCase();

      if (rawFilename.length === 0) {
        // Drain the stream so the socket isn't left half-consumed.
        filePart.file.resume();
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: file part is missing its filename',
          ),
        );
        return;
      }
      if (rawFilename.includes('\0')) {
        filePart.file.resume();
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: filename contains a NUL byte',
          ),
        );
        return;
      }
      if (!UPLOAD_MIME_ALLOWLIST.has(contentType)) {
        filePart.file.resume();
        sendProblem(reply, unsupportedMediaTypeProblem(request.requestId, contentType));
        return;
      }

      const safeFilename = sanitizeUploadFilename(rawFilename, contentType);
      // Disambiguation: short tail of a fresh ULID. Crockford-base32 alphabet
      // is already filename-safe.
      const disambig = newRequestId().slice(-ULID_PREFIX_LENGTH);
      const storedFilename = `${disambig}-${safeFilename}`;
      const relativePath = `${ATTACHMENTS_IMG_RELATIVE}/${storedFilename}`;

      const dataRoot = path.resolve(ctx.dataRepoRoot);
      const imgDir = path.resolve(dataRoot, ATTACHMENTS_IMG_RELATIVE);
      const targetAbs = path.resolve(dataRoot, relativePath);
      const imgDirWithSep = imgDir.endsWith(path.sep) ? imgDir : imgDir + path.sep;

      // Lexical containment — defense-in-depth even though we control the
      // assembled path. If a future refactor lets a `..` slip into the
      // sanitization helper, this still catches it.
      if (!targetAbs.startsWith(imgDirWithSep)) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: resolved write path escapes the attachments/img/ subtree',
          ),
        );
        return;
      }

      // `mkdir -p` for first-ever upload. attachments/img/ may not exist.
      await mkdir(imgDir, { recursive: true });

      // Symlink-escape check on the destination directory after mkdir.
      // Note we realpath the *directory*, not the target file — the file
      // doesn't exist yet. If the realpath of the dir is outside the data
      // repo (i.e., attachments/img/ is a symlink elsewhere), reject before
      // writing.
      let realImgDir: string;
      try {
        realImgDir = await realpath(imgDir);
      } catch {
        realImgDir = imgDir;
      }
      const realImgDirWithSep = realImgDir.endsWith(path.sep) ? realImgDir : realImgDir + path.sep;
      // Real path must still resolve inside the (real) data root.
      let realDataRoot: string;
      try {
        realDataRoot = await realpath(dataRoot);
      } catch {
        realDataRoot = dataRoot;
      }
      const realDataRootWithSep = realDataRoot.endsWith(path.sep)
        ? realDataRoot
        : realDataRoot + path.sep;
      if (!realImgDirWithSep.startsWith(realDataRootWithSep)) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: attachments/img/ symlink target escapes the data repo (rejected)',
          ),
        );
        return;
      }

      // Stream to disk. `pipeline()` propagates errors from either side and
      // closes the file handle whether the stream completes or errors.
      // P4 review patch: `flags: 'wx'` fails fast on the (astronomically
      // unlikely) ULID-prefix collision instead of silently overwriting an
      // existing attachment.
      try {
        await pipeline(filePart.file, createWriteStream(targetAbs, { flags: 'wx' }));
      } catch (err) {
        // Best-effort cleanup: the file may have been partially written.
        try {
          await unlink(targetAbs);
        } catch {
          // ignore — file may not exist if pipeline errored before opening it
        }
        const e = err as { code?: string; message?: string };
        if (e?.code === 'FST_REQ_FILE_TOO_LARGE') {
          sendProblem(reply, payloadTooLargeProblem(request.requestId));
          return;
        }
        // multipart enforces fileSize via stream-side truncation that emits
        // an error AFTER bytes flow — when we see `bytesRead === limit + 1`
        // OR the part exposes a `truncated` flag, treat as 413.
        if (filePart.file.truncated === true) {
          sendProblem(reply, payloadTooLargeProblem(request.requestId));
          return;
        }
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.internal,
            title: 'Upload write failed',
            status: 500,
            detail: `upload_attachment: write failed (${e?.message ?? 'unknown error'})`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      // Post-write check: did multipart truncate mid-stream? The flag is set
      // after the stream ends if the file exceeded `limits.fileSize`.
      if (filePart.file.truncated === true) {
        try {
          await unlink(targetAbs);
        } catch {
          // ignore
        }
        sendProblem(reply, payloadTooLargeProblem(request.requestId));
        return;
      }

      // Stat the written file to report the actual bytes-written.
      const st = await stat(targetAbs);
      // Story 6.2: extract EXIF (best-effort, never throws; null on miss).
      const exif = await readExifSafe(targetAbs, contentType, request.log);
      const result: UploadAttachmentResult = {
        image_local_path: relativePath,
        bytes_written: st.size,
        content_type: contentType,
        suggested_create_source_request_id: newRequestId(),
        ...(exif !== null ? { exif } : {}),
      };
      reply.code(200);
      reply.header('content-type', 'application/json; charset=utf-8');
      return reply.send(result);
    },
  );
}
