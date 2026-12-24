import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AttachmentContentError, readAttachmentBuffer, readEntity } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  isProblemDetails,
  notFoundProblem,
  validationProblem,
  ERROR_TYPES,
  problem,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { executeAttachment } from './attachment.js';
import { PdfThumbnailCache, ThumbnailError } from '../attachments/render-pdf-thumbnail.js';

/**
 * `GET /api/attachment_thumbnail/:id`: a small PNG of page 1 of a PDF
 * Attachment, for the person Gallery's document tiles.
 *
 * The file is resolved through `executeAttachment`, so it gets the same
 * traversal defenses as the byte-serving routes. The PNG is rendered once
 * and saved under `.ancestry-manager-state/thumbs/` (see `PdfThumbnailCache`).
 *
 *   400 malformed id · 404 no such Attachment · 415 not a PDF (`kind: doc`)
 *   422 the PDF could not be drawn (the client shows its icon instead)
 */

const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const CACHE_CONTROL = 'private, max-age=86400';

export function registerAttachmentThumbnailRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  cache: PdfThumbnailCache = new PdfThumbnailCache(ctx.dataRepoRoot),
): void {
  app.get(
    '/api/attachment_thumbnail/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const start = performance.now();
      const id = request.params.id;

      if (!ATTACHMENT_ID_PATTERN.test(id)) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'attachment_thumbnail: id must match /^AT-[0-9A-HJKMNP-TV-Z]{26}$/',
          ),
        );
        return;
      }

      let kind: unknown;
      let localPath: unknown;
      let record: Record<string, unknown> = {};
      try {
        const entity = await readEntity(ctx.dataRepoRoot, 'attachment', id);
        record = entity.frontmatter as Record<string, unknown>;
        ({ kind, local_path: localPath } = entity.frontmatter as {
          kind?: unknown;
          local_path?: unknown;
        });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          sendProblem(
            reply,
            notFoundProblem(request.requestId, `attachment_thumbnail: no Attachment entity with id ${id}`),
          );
          return;
        }
        request.log.error(
          { err, attachment_id: id, request_id: request.requestId },
          'attachment_thumbnail: readEntity failed',
        );
        throw err;
      }

      if (kind !== 'doc') {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: 'Thumbnails are only made for PDFs',
            status: 415,
            detail: `attachment_thumbnail: Attachment ${id} is not a PDF`,
            requestId: request.requestId,
          }),
        );
        return;
      }
      // Story 26.4 — a blob record: render from its bytes via the content accessor;
      // the content hash is the cache version (blobs are immutable).
      const isBlob = record['storage'] === 'blob' && typeof record['sha256'] === 'string';
      if (!isBlob && (typeof localPath !== 'string' || localPath.length === 0)) {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: 'Attachment entity missing local_path',
            status: 422,
            detail: `attachment_thumbnail: Attachment ${id} has no local_path field`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      let source: { attachmentId: string; version: string; absolutePath?: string; read?: () => Promise<Buffer> };
      if (isBlob) {
        source = {
          attachmentId: id,
          version: String(record['sha256']),
          // Same 100 MiB cap and TOO_LARGE answer as the git path; store
          // outages and a missing store are not remembered as PDF failures.
          read: () =>
            readAttachmentBuffer({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore }, record, { maxBytes: 100 * 1024 * 1024 }).catch((err: unknown) => {
              if (err instanceof AttachmentContentError && err.code === 'too_large') throw new ThumbnailError('TOO_LARGE', err.message);
              throw err;
            }),
        };
      } else {
        const resolved = await executeAttachment(ctx, request.requestId, { path: String(localPath) });
        if (isProblemDetails(resolved)) {
          sendProblem(reply, resolved);
          return;
        }
        source = { attachmentId: id, absolutePath: resolved.absolutePath, version: resolved.etag };
      }
      const etag = `"${cache.key(source)}"`;
      if (request.headers['if-none-match'] === etag) {
        reply.header('etag', etag);
        reply.header('cache-control', CACHE_CONTROL);
        reply.code(304);
        return reply.send();
      }

      let png: Buffer;
      try {
        png = await cache.get(source);
      } catch (err) {
        if (!(err instanceof ThumbnailError)) throw err;
        request.log.warn(
          { attachment_id: id, code: err.code, request_id: request.requestId },
          'attachment_thumbnail: could not draw PDF',
        );
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: 'Could not draw a thumbnail for this PDF',
            status: 422,
            detail: `attachment_thumbnail: ${err.code}`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      reply.header('content-type', 'image/png');
      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', CACHE_CONTROL);
      reply.header('etag', etag);
      request.log.info(
        {
          msg: 'attachment_thumbnail',
          request_id: request.requestId,
          attachment_id: id,
          duration_ms: Math.round(performance.now() - start),
        },
        'attachment_thumbnail',
      );
      return reply.send(png);
    },
  );
}
