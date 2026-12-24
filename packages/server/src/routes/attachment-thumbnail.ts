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
import { ThumbnailError } from '../attachments/render-pdf-thumbnail.js';
import { ThumbnailService, type ThumbnailRequest } from '../attachments/thumbnails.js';
import { canReadAttachment, etagMatches } from '../attachments/serving-policy.js';

/**
 * `GET /api/attachment_thumbnail/:id`: a small picture of an Attachment for
 * gallery and album tiles — page 1 of a PDF (PNG), or (Story 26.5) an image
 * scaled to 320 px (WebP).
 *
 * Story 26.5: with a blob store the thumbnail is a derived blob
 * (`derived/<sha256>/<variant>`), rendered once per content; without one it is
 * saved under `.ancestry-manager-state/thumbs/` as before. Git files are
 * resolved through `executeAttachment` (the byte routes' traversal defenses);
 * blob files through the content accessor.
 *
 *   400 malformed id · 404 no such Attachment · 415 not a PDF or image, or an
 *   image format the decoder can't read (`UNSUPPORTED`) · 422 the file could
 *   not be drawn (the client shows the full image or its icon instead)
 */

const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const CACHE_CONTROL = 'private, max-age=86400';

export function registerAttachmentThumbnailRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  thumbnails: ThumbnailService = new ThumbnailService({
    dataRepoRoot: ctx.dataRepoRoot,
    blobStore: () => ctx.blobStore,
    onStoreError: (err, sha256, variant) => ctx.logger.warn({ sha256, variant, err: (err as Error).message }, 'attachment_thumbnail: could not save the thumbnail in the blob store'),
  }),
): void {
  app.get(
    '/api/attachment_thumbnail/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const start = performance.now();
      const id = request.params.id;

      if (!ATTACHMENT_ID_PATTERN.test(id)) {
        sendProblem(reply, validationProblem(request.requestId, 'attachment_thumbnail: id must match /^AT-[0-9A-HJKMNP-TV-Z]{26}$/'));
        return;
      }

      let record: Record<string, unknown>;
      try {
        record = (await readEntity(ctx.dataRepoRoot, 'attachment', id)).frontmatter as Record<string, unknown>;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          sendProblem(reply, notFoundProblem(request.requestId, `attachment_thumbnail: no Attachment entity with id ${id}`));
          return;
        }
        request.log.error({ err, attachment_id: id, request_id: request.requestId }, 'attachment_thumbnail: readEntity failed');
        throw err;
      }
      // Story 26.5 — the read-permission hook (Epic 27).
      if (!canReadAttachment(ctx, record, request)) {
        sendProblem(reply, problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: `attachment_thumbnail: you may not read ${id}`, requestId: request.requestId }));
        return;
      }

      const kind = record['kind'];
      if (kind !== 'doc' && kind !== 'img') {
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: 'Thumbnails are only made for PDFs and images',
            status: 415,
            detail: `attachment_thumbnail: Attachment ${id} is not a PDF or an image`,
            requestId: request.requestId,
          }),
        );
        return;
      }
      const sha256 = typeof record['sha256'] === 'string' ? record['sha256'] : undefined;
      const localPath = record['local_path'];
      const isBlob = record['storage'] === 'blob';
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

      const maxBytes = kind === 'doc' ? 100 * 1024 * 1024 : 50 * 1024 * 1024;
      let req: ThumbnailRequest;
      if (isBlob) {
        req = {
          attachmentId: id,
          kind,
          sha256,
          version: String(sha256),
          // A too-large file is a TOO_LARGE thumbnail error; store outages and a
          // missing store are not remembered as file failures.
          read: () =>
            readAttachmentBuffer({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore }, record, { maxBytes }).catch((err: unknown) => {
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
        req = { attachmentId: id, kind, sha256, version: resolved.etag, absolutePath: resolved.absolutePath };
      }

      const etag = thumbnails.etag(req);
      if (etagMatches(request.headers['if-none-match'], etag)) {
        reply.header('etag', etag);
        reply.header('cache-control', CACHE_CONTROL);
        reply.header('x-content-type-options', 'nosniff');
        reply.code(304);
        return reply.send();
      }
      // Review fix: HEAD answers from the ETag; it never draws a thumbnail.
      if (request.method === 'HEAD') {
        reply.header('etag', etag);
        reply.header('cache-control', CACHE_CONTROL);
        reply.header('x-content-type-options', 'nosniff');
        reply.header('content-type', kind === 'doc' ? 'image/png' : 'image/webp');
        return reply.send();
      }

      let result;
      try {
        result = await thumbnails.get(req);
      } catch (err) {
        if (!(err instanceof ThumbnailError)) throw err;
        request.log.warn({ attachment_id: id, code: err.code, request_id: request.requestId }, 'attachment_thumbnail: could not draw the file');
        const unsupported = err.code === 'UNSUPPORTED';
        sendProblem(
          reply,
          problem({
            type: ERROR_TYPES.validation,
            title: unsupported ? 'No thumbnail for this image format' : `Could not draw a thumbnail for this ${kind === 'doc' ? 'PDF' : 'image'}`,
            status: unsupported ? 415 : 422,
            detail: `attachment_thumbnail: ${err.code}`,
            requestId: request.requestId,
          }),
        );
        return;
      }

      reply.header('content-type', result.contentType);
      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', CACHE_CONTROL);
      reply.header('etag', result.etag);
      request.log.info(
        { msg: 'attachment_thumbnail', request_id: request.requestId, attachment_id: id, kind, duration_ms: Math.round(performance.now() - start) },
        'attachment_thumbnail',
      );
      return reply.send(result.data);
    },
  );
}
