import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 12.7 portrait-fix — POST /api/attach_portrait_to_person: staged by
 * default, direct from the web app (`direct_execute: true`).
 *
 * The SPA's PhotoUploadModal and GalleryUploadModal use the direct path so the
 * curator's own portrait pick lands on the page at once, not in the review
 * queue. The direct answer is `{status: 'attached'}`.
 *
 * Story 35.10 — one direct-write path: see `registerWriteRoute`.
 */
export function registerAttachPortraitToPersonRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'attach_portrait_to_person', {
    allowDirect: true,
    direct: {
      summary: (payload) => String(payload['portrait_attachment_id']),
      answer: () => ({ status: 'attached' }),
    },
  });
}
