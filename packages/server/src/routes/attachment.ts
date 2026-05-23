import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ServerContext } from '../context.js';
import {
  isProblemDetails,
  notFoundProblem,
  problem,
  validationProblem,
  ERROR_TYPES,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';

/**
 * Story 3.1 — Binary attachment serve.
 *
 * `GET /api/attachment?path=<rel-path>`
 *
 * Serves raw bytes for Source images and PDFs from the data repo. Used by
 * `SourceView`'s `<img src>` and document viewers.
 *
 * Defense-in-depth (Story 3.1 AC8 + review patches P1/P2/P3/P4):
 *   1. `path` MUST start with the literal prefix `attachments/`. Narrows the
 *      surface so even a traversal-logic bug only exposes `attachments/`.
 *   2. Input normalization: reject any `..` segment AND backslashes (P2).
 *      Belt-and-braces — `path.resolve` collapses `..` but we'd rather fail
 *      loud + early than silently rewrite caller intent.
 *   3. Lexical containment: resolved path must be inside `attachments/`.
 *   4. Realpath containment (P1): resolve symlinks via `fs.realpath()` and
 *      re-check containment. Stops a planted symlink (e.g.,
 *      `attachments/leak → /etc/family.jpg`) from defeating step 3.
 *   5. Extension MUST match the allow-list (image/* + pdf). Unknown → 415.
 *
 * Response hardening (P3): `X-Content-Type-Options: nosniff` prevents
 * MIME-sniffing-as-XSS; `Content-Disposition: inline; filename="…"` names
 * the file for save-as without forcing a download.
 *
 * Conditional GET (P4): emit an ETag derived from `mtimeMs + size` so a
 * file overwrite invalidates the browser cache without waiting 5 minutes.
 *
 * NFR21: never logs the file body. Path-only logging is acceptable because
 * the request URL is already in the access log; the body bytes are not.
 */

interface AttachmentInput {
  path?: string;
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  // Images (Story 3.1)
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  // Documents (Story 13.x)
  '.pdf': 'application/pdf',
  // Audio (Story 14.2)
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  // Video (Story 14.2)
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  // Text / transcripts (Story 14.2)
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.srt': 'application/x-subrip',
};

const ATTACHMENTS_PREFIX = 'attachments/';

function unsupportedExtensionProblem(requestId: string, ext: string) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Unsupported attachment type',
    status: 415,
    detail: `attachment: extension '${ext}' is not in the supported allow-list (images: jpg, jpeg, png, gif, webp, heic; docs: pdf; audio: mp3, wav, m4a, ogg; video: mp4, webm, mov; text: txt, md, srt)`,
    requestId,
  });
}

export interface ResolvedAttachment {
  absolutePath: string;
  contentType: string;
  /** Basename for `Content-Disposition`. Never includes the full path. */
  basename: string;
  /** Strong ETag derived from `mtimeMs:size`. Wrapped in quotes per RFC 7232. */
  etag: string;
  /** Last-modified header value (RFC 1123 HTTP-date). */
  lastModified: string;
}

export async function executeAttachment(
  ctx: ServerContext,
  requestId: string,
  input: AttachmentInput,
): Promise<ResolvedAttachment | ReturnType<typeof validationProblem>> {
  if (typeof input.path !== 'string' || input.path.length === 0) {
    return validationProblem(requestId, 'attachment: path must be a non-empty string');
  }
  // P12 (load-bearing order): the checks below are sequenced so cheaper +
  // earlier-rejecting predicates fire first. NUL check MUST run before any
  // `path.resolve` so a NUL truncation never reaches the fs layer. The
  // `..`-segment + backslash check MUST run before the prefix check is
  // trusted, so a Windows-style separator can't smuggle a traversal token
  // past the simple `startsWith` test.
  const requested = input.path;

  // P2: reject NUL byte first (cheapest predicate, blocks fs-API path
  // truncation surprises on some kernels).
  if (requested.includes('\0')) {
    return validationProblem(requestId, 'attachment: path contains a NUL byte');
  }

  // P2: reject backslash (Windows-only separator) — input contract is
  // POSIX-style forward slashes. Treating `\` as path-equivalent would
  // bypass the prefix check on a non-Windows host that accepts either.
  if (requested.includes('\\')) {
    return validationProblem(
      requestId,
      'attachment: path contains a backslash — use POSIX forward slashes only',
    );
  }

  // P2: reject any segment that is literally `..` (would let traversal slip
  // past the prefix check even when containment-checking later catches it).
  if (requested.split('/').some((seg) => seg === '..')) {
    return validationProblem(
      requestId,
      'attachment: path contains a parent-directory segment (..)',
    );
  }

  if (!requested.startsWith(ATTACHMENTS_PREFIX)) {
    return validationProblem(
      requestId,
      `attachment: path must start with '${ATTACHMENTS_PREFIX}' (got ${JSON.stringify(requested.slice(0, 40))})`,
    );
  }

  const dataRoot = path.resolve(ctx.dataRepoRoot);
  const attachmentsRoot = path.resolve(dataRoot, 'attachments');
  const candidate = path.resolve(dataRoot, requested);
  const attachmentsRootWithSep = attachmentsRoot.endsWith(path.sep)
    ? attachmentsRoot
    : attachmentsRoot + path.sep;

  // Lexical containment check.
  if (!candidate.startsWith(attachmentsRootWithSep)) {
    return validationProblem(
      requestId,
      'attachment: resolved path escapes the attachments/ subtree (path traversal blocked)',
    );
  }

  const ext = path.extname(candidate).toLowerCase();
  const contentType = CONTENT_TYPE_BY_EXTENSION[ext];
  if (!contentType) {
    return unsupportedExtensionProblem(requestId, ext || '(none)');
  }

  // P1: realpath both candidate and the attachments root, then re-verify
  // containment. `realpath` follows symlinks all the way down. If the
  // candidate file's real location is outside the attachments subtree (i.e.,
  // a planted symlink), reject. `realpath` throws ENOENT for non-existent
  // paths — that becomes the standard 404 below.
  let realCandidate: string;
  let realAttachmentsRoot: string;
  try {
    realCandidate = await realpath(candidate);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return notFoundProblem(requestId, `attachment: no file at ${requested}`);
    }
    throw err;
  }
  try {
    realAttachmentsRoot = await realpath(attachmentsRoot);
  } catch {
    // The attachments dir itself may not exist on a fresh repo — defensively
    // fall back to the lexical attachments root. The candidate ENOENT would
    // have already caught that case above; this is a belt-and-braces guard.
    realAttachmentsRoot = attachmentsRoot;
  }
  const realAttachmentsRootWithSep = realAttachmentsRoot.endsWith(path.sep)
    ? realAttachmentsRoot
    : realAttachmentsRoot + path.sep;
  if (!realCandidate.startsWith(realAttachmentsRootWithSep)) {
    return validationProblem(
      requestId,
      'attachment: symlinked target escapes the attachments/ subtree (symlink-escape blocked)',
    );
  }

  let st: Awaited<ReturnType<typeof stat>>;
  try {
    st = await stat(realCandidate);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return notFoundProblem(requestId, `attachment: no file at ${requested}`);
    }
    throw err;
  }
  if (!st.isFile()) {
    return notFoundProblem(requestId, `attachment: ${requested} is not a regular file`);
  }

  // P4: ETag = "mtimeMs-size". Quoted strong validator per RFC 7232. Folder
  // moves or content rewrites change at least one of these.
  const etag = `"${Math.floor(st.mtimeMs)}-${st.size}"`;
  const lastModified = new Date(st.mtimeMs).toUTCString();

  return {
    absolutePath: realCandidate,
    contentType,
    basename: path.basename(realCandidate),
    etag,
    lastModified,
  };
}

export function registerAttachmentRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.get(
    '/api/attachment',
    async (request: FastifyRequest<{ Querystring: AttachmentInput }>, reply: FastifyReply) => {
      const result = await executeAttachment(ctx, request.requestId, request.query ?? {});
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }

      // P4: conditional GET. If the client sent a matching `If-None-Match`,
      // return 304 with no body (and no Content-Type — RFC 9110 §15.4.5
      // permits the bare 304). Range-aware clients revalidate cheaply.
      const ifNoneMatch = request.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string' && ifNoneMatch === result.etag) {
        reply.header('etag', result.etag);
        reply.header('cache-control', 'private, max-age=300, must-revalidate');
        reply.code(304);
        return reply.send();
      }

      reply.header('content-type', result.contentType);
      // P3: nosniff so a `.jpg` containing HTML bytes can't be rendered as
      // HTML and yield same-origin XSS.
      reply.header('x-content-type-options', 'nosniff');
      // P3: filename hint for save-as. `inline` so the SPA's <img>/<embed>
      // renders normally. Quoted to handle filenames with spaces.
      reply.header(
        'content-disposition',
        `inline; filename="${sanitizeForContentDisposition(result.basename)}"`,
      );
      // P4: conditional caching — short max-age + must-revalidate so a file
      // overwrite is reflected within max-age seconds on background revalidation,
      // and immediately on a hard reload. The ETag drives the actual freshness.
      reply.header('cache-control', 'private, max-age=300, must-revalidate');
      reply.header('etag', result.etag);
      reply.header('last-modified', result.lastModified);
      return reply.send(createReadStream(result.absolutePath));
    },
  );
}

/**
 * Strip characters that would break the quoted-string form of
 * Content-Disposition. The header grammar (RFC 6266) permits quoted strings
 * but not literal quotes, CR, or LF without escaping. Replacing rather than
 * encoding keeps the filename human-readable in the typical save dialog.
 */
function sanitizeForContentDisposition(name: string): string {
  return name.replace(/["\r\n]/g, '_');
}
