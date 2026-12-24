import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AttachmentContentError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, attachmentContent, readEntity } from '@ancestry-manager/core';
import {
  ATTACHMENT_CACHE_CONTROL,
  RangeNotSatisfiableError,
  allowedMime,
  canReadAttachment,
  etagMatches,
  isClientAbort,
  isMediaType,
  sendRanged,
  sendUnsatisfiable,
  servedType,
  verifyingHoldLast,
} from '../attachments/serving-policy.js';
import type { ServerContext } from '../context.js';
import {
  attachmentContentProblem,
  blobMissingProblem,
  isProblemDetails,
  notFoundProblem,
  validationProblem,
  ERROR_TYPES,
  problem,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { executeAttachment } from './attachment.js';

/**
 * Story 14.2 — `GET /api/serve_attachment/:id`
 *
 * ID-based binary serve route. Resolves an Attachment entity (AT-<ULID>),
 * delegates to the existing path-based serve (`executeAttachment`) for the
 * security-hardened byte stream (NUL/backslash/`..`-segment reject, prefix
 * + realpath traversal defense, ETag conditional GET, `X-Content-Type-
 * Options: nosniff`, `Content-Disposition: inline`), then OVERRIDES the
 * response `Content-Type` with the Attachment entity's stored `mime` field.
 *
 * Why the override matters: Story 3.1's path route derives MIME from file
 * extension. Story 13.3 added magic-byte sniffing at upload time, so the
 * Attachment entity already carries the validated MIME. Serving with the
 * sniffed MIME is more authoritative than extension-derived.
 *
 * Why not re-implement the security path: every byte of `executeAttachment`'s
 * traversal defense is load-bearing. Delegating preserves that surface
 * across both routes.
 */

const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;

interface AttachmentEntityFrontmatter {
  id?: unknown;
  kind?: unknown;
  mime?: unknown;
  local_path?: unknown;
}

export function registerServeAttachmentRoute(
  app: FastifyInstance,
  ctx: ServerContext,
): void {
  app.get(
    '/api/serve_attachment/:id',
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) => {
      const id = request.params.id;

      if (!ATTACHMENT_ID_PATTERN.test(id)) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'serve_attachment: id must match /^AT-[0-9A-HJKMNP-TV-Z]{26}$/',
          ),
        );
        return;
      }

      // Resolve the Attachment entity to read its validated `mime` +
      // canonical `local_path`.
      let entityMime: string | undefined;
      let entityKind: string | undefined;
      let localPath: string | undefined;
      let record: Record<string, unknown> | undefined;
      try {
        const entity = await readEntity(ctx.dataRepoRoot, 'attachment', id);
        record = entity.frontmatter as Record<string, unknown>;
        const fm = entity.frontmatter as AttachmentEntityFrontmatter;
        if (typeof fm.mime === 'string' && fm.mime.length > 0) entityMime = fm.mime;
        if (typeof fm.kind === 'string' && fm.kind.length > 0) entityKind = fm.kind;
        if (typeof fm.local_path === 'string' && fm.local_path.length > 0) {
          localPath = fm.local_path;
        }
      } catch (err) {
        const e = err as NodeJS.ErrnoException;
        if (e.code === 'ENOENT') {
          sendProblem(
            reply,
            notFoundProblem(
              request.requestId,
              `serve_attachment: no Attachment entity with id ${id}`,
            ),
          );
          return;
        }
        // Non-ENOENT readEntity error (parse failure, EACCES, etc.) — log
        // with attachment_id context before rethrowing so the 500 trail in
        // Fastify's error handler can be traced back to the entity file.
        request.log.error(
          { err, attachment_id: id, request_id: request.requestId },
          'serve_attachment: readEntity failed',
        );
        throw err;
      }

      // Story 26.5 — the read-permission hook (Epic 27): before any byte or signed URL.
      if (record === undefined || !canReadAttachment(ctx, record, request)) {
        sendProblem(reply, problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: `serve_attachment: you may not read ${id}`, requestId: request.requestId }));
        return;
      }

      // Story 26.4 — a blob record: from the blob store (26.5: redirect or ranged stream).
      if (record !== undefined && record['storage'] === 'blob') {
        return serveBlob(request, reply, ctx, id, record, entityMime, entityKind);
      }

      if (localPath === undefined) {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: 'Attachment entity missing local_path',
            status: 422,
            detail: `serve_attachment: Attachment ${id} has no local_path field`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      // Delegate to executeAttachment for the security-hardened resolve
      // (NUL/backslash/`..`-segment reject, prefix + realpath check,
      // extension allowlist, ETag, basename for Content-Disposition).
      const result = await executeAttachment(ctx, request.requestId, { path: localPath });
      if (isProblemDetails(result)) {
        sendProblem(reply, result);
        return;
      }

      // Story 26.5 — one serving policy: the entity's validated MIME wins over
      // the extension type when it is in the kind allowlist (stored-XSS guard:
      // `nosniff` does not stop a browser honouring an explicit `text/html`);
      // Range / 206 / 416, HEAD, exact Content-Length.
      if (entityMime !== undefined && allowedMime(entityMime, entityKind) === undefined) {
        request.log.warn(
          { attachment_id: id, entity_mime: entityMime, entity_kind: entityKind, request_id: request.requestId },
          'serve_attachment: entity mime not in kind allowlist — falling back to extension-derived',
        );
      }
      const absolutePath = result.absolutePath;
      return sendRanged(request, reply, {
        size: result.size,
        etag: result.etag,
        lastModified: result.lastModified,
        type: servedType({ mime: entityMime, kind: entityKind }, result.contentType),
        filename: result.basename,
        // Never past the stat'd size: a file that grew since must not overrun Content-Length.
        open: async (range) => createReadStream(absolutePath, range ? { start: range.start, end: range.end } : result.size > 0 ? { start: 0, end: result.size - 1 } : {}),
        log: { attachment_id: id, kind: entityKind, storage: 'git' },
      });
    },
  );
}

/**
 * Story 26.4/26.5 — serve a `storage: blob` record (spec §5). ETag is the
 * content hash (blobs are immutable). S3-backed: 302 to a signed URL (unless
 * `ANCESTRY_BLOB_REDIRECT=off`, the blob is still only in the outbox, or the
 * store can't sign right now) with `Cache-Control: private, no-store`.
 * Otherwise streamed with Range; the whole-file stream is verified against
 * the sha256 (a damaged blob ends the response instead of sending bad bytes).
 */
async function serveBlob(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  ctx: ServerContext,
  id: string,
  record: Record<string, unknown>,
  entityMime: string | undefined,
  entityKind: string | undefined,
) {
  const store = ctx.blobStore;
  let ref;
  try {
    const loc = attachmentContent(record);
    if (loc.kind !== 'blob') throw new AttachmentContentError('invalid_record', `${id}: not a blob record`);
    if (!store) throw new AttachmentContentError('no_store', `${id} is in the blob store, but no blob store is configured`);
    ref = loc.ref;
  } catch (err) {
    if (err instanceof AttachmentContentError) {
      request.log.error({ attachment_id: id, code: err.code, request_id: request.requestId }, 'serve_attachment: blob record cannot be read');
      sendProblem(reply, attachmentContentProblem(request.requestId, { code: err.code, message: `serve_attachment: ${err.message}` }));
      return;
    }
    throw err;
  }
  const etag = `"${ref.sha256}"`;
  const type = servedType({ mime: entityMime, kind: entityKind });
  const filename = typeof record['original_filename'] === 'string' && record['original_filename'].length > 0 ? record['original_filename'] : id;
  const log = { attachment_id: id, kind: entityKind, storage: 'blob' };

  const started = performance.now();
  const logLine = (status: number) =>
    request.log.info({ msg: 'serve_attachment', request_id: request.requestId, ...log, size_bytes: ref.size, status, duration_ms: Math.round(performance.now() - started) }, 'serve_attachment');
  if (etagMatches(request.headers['if-none-match'], etag)) {
    reply.header('etag', etag);
    reply.header('cache-control', ATTACHMENT_CACHE_CONTROL);
    reply.header('x-content-type-options', 'nosniff');
    logLine(304);
    reply.code(304);
    return reply.send();
  }

  const s3Backed = store.driver === 's3' || (store.driver === 'cached' && ctx.blobCache?.remoteDriver === 's3');
  // Known outage with a local copy: stream it (presigning would still "work", towards an unreachable R2).
  const offlineWithLocalCopy = ctx.blobCache !== undefined && !ctx.blobCache.reachable() && ((await ctx.blobCache.localPath?.(ref.sha256)) ?? null) !== null;
  if (s3Backed && ctx.blobRedirect !== false && !offlineWithLocalCopy) {
    let url: string | null = null;
    try {
      // Players and pdf.js keep using the link while seeking: media links live longer (owner decision, 26.5 review).
      const expiresSeconds = isMediaType(type.contentType) ? (ctx.signedUrlMediaSeconds ?? 21_600) : (ctx.signedUrlSeconds ?? 900);
      url = await store.signedUrl(ref.sha256, { expiresSeconds, contentType: type.contentType, filename, disposition: type.disposition });
    } catch (err) {
      if (!(err instanceof BlobUnavailableError)) throw err;
      url = null; // can't sign now: serve a local copy if there is one (else 503 below)
    }
    if (url) {
      logLine(302);
      reply.code(302);
      reply.header('location', url);
      reply.header('cache-control', 'private, no-store');
      reply.header('x-content-type-options', 'nosniff');
      return reply.send();
    }
  }

  // A BlobUnavailableError here becomes 503 blob_unavailable (error handler).
  const stored = await store.stat(ref.sha256);
  if (!stored) {
    sendProblem(reply, blobMissingProblem(request.requestId, id));
    return;
  }
  const size = stored.size;
  try {
    return await sendRanged(request, reply, {
      size,
      etag,
      type,
      filename,
      open: async (range) => {
        if (range) {
          try {
            return await store.get(ref.sha256, range);
          } catch (err) {
            // The store's own range check (sizes disagree between stat and read): 416, never a 500.
            if (err instanceof RangeError) throw new RangeNotSatisfiableError(err.message);
            throw err;
          }
        }
        const source = await store.get(ref.sha256);
        const verified = verifyingHoldLast(ref.sha256, size);
        pipeline(source, verified, (err) => {
          if (!err || isClientAbort(err)) return; // a client leaving is logged by sendRanged as info
          if (err instanceof BlobIntegrityError) {
            request.log.error({ request_id: request.requestId, ...log, size_bytes: size, problem: 'blob_integrity', err: err.message }, 'serve_attachment: blob failed verification while streaming; response ended');
          } else {
            request.log.warn({ request_id: request.requestId, ...log, size_bytes: size, err: err.message }, 'serve_attachment: reading the blob failed while streaming; response ended');
          }
        });
        return verified;
      },
      log,
    });
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      sendProblem(reply, blobMissingProblem(request.requestId, id));
      return;
    }
    if (err instanceof RangeNotSatisfiableError) {
      logLine(416);
      return sendUnsatisfiable(reply, size);
    }
    throw err;
  }
}
