import { createReadStream } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AttachmentContentError, BlobNotFoundError, KIND_RULES, isAttachmentKind, openAttachment, readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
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
      const start = performance.now();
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

      // Story 26.4 — a blob record: stream it from the store through the content accessor.
      if (record !== undefined && record['storage'] === 'blob') {
        return serveBlob(request, reply, ctx, id, record, entityMime, entityKind, start);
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

      // Conditional GET via ETag — copies the path-route behavior.
      const ifNoneMatch = request.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string' && ifNoneMatch === result.etag) {
        reply.header('etag', result.etag);
        reply.header('cache-control', 'private, max-age=300, must-revalidate');
        reply.code(304);
        return reply.send();
      }

      // MIME override: the entity's validated `mime` wins over the
      // extension-derived `result.contentType` when in the kind allowlist.
      // Defense-in-depth — `canonicalizeMime` enforces this at registration,
      // but any non-canonical write path (manual edit, migration, future
      // tool) could plant a bogus mime. Re-validate against KIND_RULES
      // before honoring the override; reject otherwise (stored-XSS guard:
      // `nosniff` does not stop the browser from honoring an explicitly
      // served `text/html`).
      let serveContentType: string;
      if (
        entityMime !== undefined &&
        entityKind !== undefined &&
        isAttachmentKind(entityKind) &&
        KIND_RULES[entityKind].mimes.includes(
          entityMime.split(';', 1)[0]!.trim().toLowerCase(),
        )
      ) {
        serveContentType = entityMime;
      } else {
        if (entityMime !== undefined) {
          request.log.warn(
            {
              attachment_id: id,
              entity_mime: entityMime,
              entity_kind: entityKind,
              request_id: request.requestId,
            },
            'serve_attachment: entity mime not in kind allowlist — falling back to extension-derived',
          );
        }
        serveContentType = result.contentType;
      }
      // Charset enforcement: `text/*` types must declare a charset, or the
      // browser defaults to a locale-derived encoding (Windows-1252 on most
      // desktops) → mojibake on non-ASCII UTF-8 transcripts. The canonical
      // store strips parameters via `canonicalizeMime`, so the entity field
      // never carries one. Re-append `; charset=utf-8` here.
      if (
        serveContentType.startsWith('text/') &&
        !/;\s*charset=/i.test(serveContentType)
      ) {
        serveContentType = `${serveContentType}; charset=utf-8`;
      }

      reply.header('content-type', serveContentType);
      reply.header('x-content-type-options', 'nosniff');
      reply.header(
        'content-disposition',
        `inline; filename="${sanitizeForContentDisposition(result.basename)}"`,
      );
      reply.header('cache-control', 'private, max-age=300, must-revalidate');
      reply.header('etag', result.etag);
      reply.header('last-modified', result.lastModified);

      const durationMs = Math.round(performance.now() - start);
      // Privacy floor: log id + mime + duration; never the path, filename,
      // or bytes.
      request.log.info(
        {
          msg: 'serve_attachment',
          request_id: request.requestId,
          attachment_id: id,
          mime: serveContentType,
          duration_ms: durationMs,
        },
        'serve_attachment',
      );

      return reply.send(createReadStream(result.absolutePath));
    },
  );
}

/** The record's MIME when it is in its kind's allowlist (stored-XSS guard), else a safe default. */
function allowedMime(mime: string | undefined, kind: string | undefined): string | undefined {
  if (mime === undefined || kind === undefined || !isAttachmentKind(kind)) return undefined;
  return KIND_RULES[kind].mimes.includes(mime.split(';', 1)[0]!.trim().toLowerCase()) ? mime : undefined;
}

/**
 * Story 26.4 — serve a `storage: blob` record from the blob store (spec §4).
 * ETag is the content hash (blobs are immutable). Range and the signed-URL
 * redirect come with Story 26.5.
 */
async function serveBlob(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply,
  ctx: ServerContext,
  id: string,
  record: Record<string, unknown>,
  entityMime: string | undefined,
  entityKind: string | undefined,
  start: number,
) {
  const sha256 = typeof record['sha256'] === 'string' ? record['sha256'] : '';
  const etag = `"${sha256}"`;
  const ifNoneMatch = request.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch === etag) {
    reply.header('etag', etag);
    reply.header('cache-control', 'private, max-age=300, must-revalidate');
    reply.code(304);
    return reply.send();
  }
  let stream;
  try {
    stream = await openAttachment({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore }, record);
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      sendProblem(reply, blobMissingProblem(request.requestId, id));
      return;
    }
    if (err instanceof AttachmentContentError) {
      request.log.error({ attachment_id: id, code: err.code, request_id: request.requestId }, 'serve_attachment: blob record cannot be read');
      sendProblem(
        reply,
        problem({ type: ERROR_TYPES.internal, title: 'Attachment unavailable', status: 500, detail: `serve_attachment: ${err.message}`, requestId: request.requestId }),
      );
      return;
    }
    throw err; // BlobUnavailableError → 503 blob_unavailable (error handler)
  }
  let contentType = allowedMime(entityMime, entityKind) ?? 'application/octet-stream';
  if (contentType.startsWith('text/') && !/;\s*charset=/i.test(contentType)) contentType = `${contentType}; charset=utf-8`;
  const filename = typeof record['original_filename'] === 'string' && record['original_filename'].length > 0 ? record['original_filename'] : id;
  reply.header('content-type', contentType);
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-disposition', `inline; filename="${sanitizeForContentDisposition(filename)}"`);
  reply.header('cache-control', 'private, max-age=300, must-revalidate');
  reply.header('etag', etag);
  if (typeof record['size_bytes'] === 'number') reply.header('content-length', String(record['size_bytes']));
  request.log.info(
    { msg: 'serve_attachment', request_id: request.requestId, attachment_id: id, mime: contentType, storage: 'blob', duration_ms: Math.round(performance.now() - start) },
    'serve_attachment',
  );
  return reply.send(stream);
}

function sanitizeForContentDisposition(name: string): string {
  return name.replace(/["\r\n]/g, '_');
}
