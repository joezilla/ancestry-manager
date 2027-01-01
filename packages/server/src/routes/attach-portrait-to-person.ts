import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import type { AttachPortraitToPersonPayload } from '../operations/attach-portrait-to-person.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 12.7 portrait-fix — POST /api/attach_portrait_to_person: staged by
 * default, direct from the web app (`direct_execute: true`).
 *
 * The SPA's PhotoUploadModal uses the direct path so the curator's own
 * portrait pick lands on the page at once, not in the review queue; the
 * direct answer is `{status: 'attached'}`. (GalleryUploadModal's legacy
 * filename portrait sends no `direct_execute` and is staged.)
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
      // Review 35.10 — typed, so a renamed payload field fails the build instead of writing "undefined".
      summary: (payload) => (payload as unknown as AttachPortraitToPersonPayload).portrait_attachment_id,
      answer: () => ({ status: 'attached' }),
    },
  });
}
